// node --test test/background.test.js
// background.js'i Node vm içinde, sahte browser / fetch / zamanlayıcılarla çalıştırır.
// Üretim kodunda test kancası yok: kanal durumunu incelemek için yalnızca test, kaynağın
// son satırından önce küçük bir okuma satırı enjekte eder (dosya diske yazılmaz).
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createClock } = require('./helpers/fake-clock.js');

const SRC = path.join(__dirname, '..', 'src');
const MANIFEST_SCRIPTS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')).background.scripts.map((s) => path.basename(s));
const START = Date.parse('2026-12-13T10:00:00.000Z');

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="chunked",NAME="1080p60 (source)",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",VIDEO="chunked",FRAME-RATE=60.000
https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/AAA.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="720p60",NAME="720p60",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="720p60",FRAME-RATE=60.000
https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/BBB.m3u8
`;
const MAIN_URL = 'https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/AAA.m3u8';

function mediaText(seq, liveFlags, t0, tag, extra) {
  const segs = liveFlags
    .map((live, k) => {
      const pdt = new Date(t0 + k * 2000).toISOString();
      const uri = 'https://x.hls.ttvnw.net/v1/segment/' + (live ? tag + '-L' : tag + '-AD') + (seq + k) + '.ts';
      return '#EXT-X-PROGRAM-DATE-TIME:' + pdt + '\n#EXTINF:2.000,' + (live ? 'live' : 'Amazon|123') + '\n' + uri;
    })
    .join('\n');
  return '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:' + seq + '\n' + (extra || '') + segs + '\n';
}

function abortError() {
  const e = new Error('The operation was aborted.');
  e.name = 'AbortError';
  return e;
}

// ---------- Sahte ağ ----------
function createNet(clock) {
  const net = {
    log: [], // { kind: 'gql'|'usher'|'media', tag, channel, url }
    rules: [], // (info, opts) => undefined | yanıt | söz (özel davranış)
    delay: null, // (info) => ms
    inflight: 0,
    maxInflight: 0,
    counter: 0,
  };
  const reply = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  net.reply = reply;
  net.fetch = async (url, opts) => {
    let info;
    if (url.startsWith('https://gql.twitch.tv')) {
      const vars = JSON.parse(opts.body).variables;
      info = { kind: 'gql', tag: vars.playerType + '.' + vars.platform, channel: vars.login, url };
    } else if (url.startsWith('https://usher.ttvnw.net')) {
      const u = new URL(url);
      const tok = JSON.parse(u.searchParams.get('token'));
      info = { kind: 'usher', tag: tok.player_type + '.' + tok.platform, channel: decodeURIComponent(/hls\/([^/.]+)\.m3u8/.exec(u.pathname)[1]), url };
    } else {
      const m = /playlist\/([a-z0-9_.-]+?)-(AAA|BBB)\.m3u8/i.exec(url);
      info = { kind: 'media', tag: m ? m[1] : '?', channel: '', url };
    }
    net.log.push(info);
    net.inflight++;
    net.maxInflight = Math.max(net.maxInflight, net.inflight);
    try {
      const ms = net.delay ? net.delay(info) : 0;
      if (ms) await new Promise((r) => clock.setTimeout(r, ms));
      for (const rule of net.rules) {
        const r = rule(info, opts);
        if (r !== undefined) return await r;
      }
      if (info.kind === 'gql') {
        const value = JSON.stringify({ player_type: info.tag.split('.')[0], platform: info.tag.split('.')[1], show_ads: false, n: ++net.counter });
        return reply({ data: { streamPlaybackAccessToken: { value, signature: 'sig' + net.counter } } });
      }
      if (info.kind === 'usher') {
        return reply(MASTER.replace(/playlist\/(\w+)\.m3u8/g, 'playlist/' + info.tag + '-$1.m3u8'));
      }
      const seq = Math.floor(clock.now() / 2000);
      return reply(mediaText(seq, Array(6).fill(true), seq * 2000 - 12000, info.tag));
    } finally {
      net.inflight--;
    }
  };
  return net;
}

// ---------- background.js'i yükle ----------
async function boot(storage) {
  const clock = createClock(START);
  const net = createNet(clock);
  const filters = new Map();
  const listeners = { before: [], message: [], tabRemoved: [] };
  const sent = [];
  let reqSeq = 0;
  const noopEvent = { addListener() {} };
  const browser = {
    storage: {
      local: { get: async (d) => Object.assign({}, d, storage || {}), set: async () => {} },
      onChanged: noopEvent,
    },
    runtime: {
      onMessage: { addListener: (fn) => listeners.message.push(fn) },
      getManifest: () => ({ version: 'test' }),
    },
    tabs: {
      sendMessage: (tabId, msg) => {
        sent.push({ tabId, msg });
        return Promise.resolve();
      },
      onRemoved: { addListener: (fn) => listeners.tabRemoved.push(fn) },
    },
    webRequest: {
      onBeforeRequest: { addListener: (fn, filter) => listeners.before.push({ fn, filter }) },
      onCompleted: noopEvent,
      onErrorOccurred: noopEvent,
      onBeforeSendHeaders: noopEvent,
      onSendHeaders: noopEvent,
      filterResponseData: (id) => {
        const f = { output: null, write(bytes) { f.output = new TextDecoder().decode(bytes); }, close() {}, error: '' };
        filters.set(id, f);
        return f;
      },
    },
  };
  const sandbox = {
    browser,
    fetch: net.fetch,
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    setInterval: clock.setInterval,
    clearTimeout: clock.clearTimeout,
    clearInterval: clock.clearInterval,
    console: { log() {}, warn() {}, error() {} },
    TextDecoder,
    TextEncoder,
    URL,
    URLSearchParams,
    AbortController,
    crypto: globalThis.crypto,
    atob: globalThis.atob,
    navigator: { userAgent: 'test' },
  };
  vm.createContext(sandbox);
  // Yükleme sırası manifest.json ile birebir aynı olmalı (splice.js / score.js background.js'ten önce).
  for (const f of MANIFEST_SCRIPTS) {
    let code = fs.readFileSync(path.join(SRC, f), 'utf8');
    if (f === 'background.js') {
      const marker = "  log('info', 'Eklenti başladı v'";
      assert.ok(code.includes(marker), 'enjeksiyon işareti bulunamadı');
      code = code.replace(marker, '  globalThis.__TTV_TEST__ = { channels, candKey, anyInAd, mediaInfo, tabStatus, tabBuffer, lastOverlayNotice };\n' + marker);
    }
    vm.runInContext(code, sandbox, { filename: f });
  }
  assert.strictEqual(listeners.before.length >= 2, true);
  assert.ok(listeners.before[0].filter.urls[0].includes('usher.ttvnw.net/api/channel/hls'));
  const masterListener = listeners.before[0].fn;
  const mediaListener = listeners.before[1].fn;
  const gqlEntry = listeners.before.find((l) => l.filter.urls.includes('https://gql.twitch.tv/gql*'));
  assert.ok(gqlEntry, 'GQL dinleyicisi kayıtlı olmalı');
  await clock.flush(); // storage.get(...).then(...) tamamlansın

  const h = {
    clock,
    net,
    sent,
    twitch: sandbox.TTV_TWITCH,
    internals: sandbox.__TTV_TEST__,
    removeTab: (tabId) => {
      for (const fn of listeners.tabRemoved) fn(tabId);
    },
    channel: (name) => h.internals.channels.get(name || 'foo'),
    // Sayfanın GQL isteği (PlaybackAccessToken): dinleyiciyi doğrudan çağırır.
    gql(body, details) {
      return gqlEntry.fn(Object.assign({ requestId: 'g' + ++reqSeq, tabId: 1, method: 'POST', requestBody: { raw: [{ bytes: new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)) }] } }, details));
    },
    // Master isteğini başlatır: { result, finish }. result: engelleyici dinleyicinin döndürdüğü söz/değer
    // (kapı); finish(): yanıt gövdesini filtreden geçirir (gerçekte kapı açıldıktan sonra gelir).
    masterRequest(details, body) {
      const requestId = 'r' + ++reqSeq;
      const result = masterListener(Object.assign({ requestId, tabId: 1, method: 'GET' }, details));
      const flt = filters.get(requestId);
      return {
        result,
        finish() {
          flt.ondata({ data: new TextEncoder().encode(body) });
          return Promise.resolve(flt.onstop()).then(() => flt.output);
        },
      };
    },
    // Yanıt filtresinden geçen bir istek: gövde verilir, yazılan çıktı döner.
    async intercept(kind, details, body) {
      const requestId = 'r' + ++reqSeq;
      const fn = kind === 'master' ? masterListener : mediaListener;
      fn(Object.assign({ requestId, tabId: 1, method: 'GET' }, details));
      const f = filters.get(requestId);
      assert.ok(f, 'istek yakalanmadı');
      f.ondata({ data: new TextEncoder().encode(body) });
      await f.onstop();
      return f.output;
    },
    // onstop'un bitmesini beklemeden başlatır; sahte zamanı sürmek için kullanılır.
    startIntercept(kind, details, body) {
      const requestId = 'r' + ++reqSeq;
      const fn = kind === 'master' ? masterListener : mediaListener;
      fn(Object.assign({ requestId, tabId: 1, method: 'GET' }, details));
      const f = filters.get(requestId);
      f.ondata({ data: new TextEncoder().encode(body) });
      return Promise.resolve(f.onstop()).then(() => f.output);
    },
    message(msg, sender) {
      for (const fn of listeners.message) {
        const r = fn(msg, sender || {});
        if (r !== undefined) return r;
      }
      return undefined;
    },
    async openChannel(name) {
      name = name || 'foo';
      const token = encodeURIComponent(JSON.stringify({ player_type: 'site', show_ads: true }));
      const url = 'https://usher.ttvnw.net/api/channel/hls/' + name + '.m3u8?token=' + token + '&sig=abc&allow_source=true';
      await h.intercept('master', { url }, MASTER);
    },
    cleanPage() {
      const seq = Math.floor(clock.now() / 2000);
      return mediaText(seq, [true, true, true, true], seq * 2000 - 8000, 'page');
    },
    adPage() {
      const seq = Math.floor(clock.now() / 2000);
      return mediaText(seq, [false, false, false, false], seq * 2000 - 8000, 'page',
        '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",START-DATE="2026-12-13T10:00:00.000Z",DURATION=15.0\n');
    },
    pollClean: () => h.intercept('media', { url: MAIN_URL }, h.cleanPage()),
    pollAd: () => h.intercept('media', { url: MAIN_URL }, h.adPage()),
    // Kanal açılır, 3 sn geçer, temiz playlist gelir → hazır oturumlar açılır.
    async startWarm(name) {
      await h.openChannel(name);
      await clock.advance(3000);
      await h.pollClean();
      await clock.flush();
    },
    statuses: () => sent.filter((m) => m.msg && m.msg.type === 'ttv-status').map((m) => m.msg.status),
    async logs() {
      const r = await h.message({ type: 'getLogs' });
      return r.logs.map((l) => l.msg + (l.data !== undefined ? ' ' + JSON.stringify(l.data) : ''));
    },
    count: (pred) => net.log.filter(pred).length,
  };
  return h;
}

const WARM = { ps4: 'site/ps4#hazır', popout: 'popout/web#hazır', xbox: 'site/xbox#hazır' };
const settings = { prewarmGate: false, debug: true };
const mediaSeq = (t) => parseInt(/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(t)[1], 10);

// ---------- Hazır oturum canlı tutma ----------
test('hazır oturum: tek geçici AbortError atılmaz, ikincisi art arda gelince önbellekten atılır', async () => {
  const h = await boot(settings);
  await h.startWarm();
  const ch = h.channel();
  for (const k of Object.values(WARM)) {
    assert.ok(ch.backupMasters.has(k) && ch.tokens.has(k), k + ' açılmış olmalı');
  }
  const gql0 = h.count((i) => i.kind === 'gql' && i.channel === 'foo');
  assert.strictEqual(gql0, 3);

  h.net.rules.push((info) => (info.kind === 'media' && info.tag === 'popout.web' ? Promise.reject(abortError()) : undefined));
  await h.clock.advance(10000); // 1. tik: ilk geçici hata
  assert.ok(ch.backupMasters.has(WARM.popout), 'ilk AbortError oturumu atmamalı');
  assert.ok(ch.tokens.has(WARM.popout));
  assert.strictEqual(ch.warmFails.get(WARM.popout), 1);
  assert.strictEqual(h.count((i) => i.kind === 'gql' && i.channel === 'foo'), gql0, 'jeton yeniden alınmamalı');
  assert.ok((await h.logs()).some((l) => l.includes('hata [1/2]')), 'sayaç durumda görünmeli');

  await h.clock.advance(10000); // 2. tik: art arda ikinci hata
  assert.ok(!ch.backupMasters.has(WARM.popout), 'ikinci art arda hata oturumu atmalı');
  assert.ok(!ch.tokens.has(WARM.popout));
  assert.ok(!ch.warmFails.has(WARM.popout));
  // diğer hazır oturumlar etkilenmedi
  assert.ok(ch.backupMasters.has(WARM.ps4) && ch.backupMasters.has(WARM.xbox));

  h.net.rules.length = 0; // ağ düzeldi
  await h.clock.advance(10000); // 3. tik: yeniden açılır
  assert.ok(ch.backupMasters.has(WARM.popout) && ch.tokens.has(WARM.popout));
  assert.strictEqual(h.count((i) => i.kind === 'gql' && i.channel === 'foo'), gql0 + 1);
});

test('hazır oturum: başarılı tik hata sayacını sıfırlar (art arda sayılır)', async () => {
  const h = await boot(settings);
  await h.startWarm();
  const ch = h.channel();
  const rule = (info) => (info.kind === 'media' && info.tag === 'site.xbox' ? Promise.reject(abortError()) : undefined);
  h.net.rules.push(rule);
  await h.clock.advance(10000);
  assert.strictEqual(ch.warmFails.get(WARM.xbox), 1);
  h.net.rules.length = 0;
  await h.clock.advance(10000); // başarılı
  assert.ok(!ch.warmFails.has(WARM.xbox));
  h.net.rules.push(rule);
  await h.clock.advance(10000); // yeniden tek hata: hâlâ atılmamalı
  assert.ok(ch.backupMasters.has(WARM.xbox));
  assert.strictEqual(ch.warmFails.get(WARM.xbox), 1);
});

for (const code of [403, 404]) {
  test('hazır oturum: HTTP ' + code + ' hemen önbellekten atar', async () => {
    const h = await boot(settings);
    await h.startWarm();
    const ch = h.channel();
    h.net.rules.push((info) => (info.kind === 'media' && info.tag === 'site.ps4' ? h.net.reply('', code) : undefined));
    await h.clock.advance(10000); // tek tik
    assert.ok(!ch.backupMasters.has(WARM.ps4), 'HTTP ' + code + ' sonrası oturum atılmalı');
    assert.ok(!ch.tokens.has(WARM.ps4));
    assert.ok(ch.backupMasters.has(WARM.popout), 'diğer oturumlar korunmalı');
  });
}

test('hazır oturum: HTTP 500 kalıcı sayılmaz (tek hata tolere edilir)', async () => {
  const h = await boot(settings);
  await h.startWarm();
  const ch = h.channel();
  h.net.rules.push((info) => (info.kind === 'media' && info.tag === 'site.ps4' ? h.net.reply('', 500) : undefined));
  await h.clock.advance(10000);
  assert.ok(ch.backupMasters.has(WARM.ps4));
  assert.strictEqual(ch.warmFails.get(WARM.ps4), 1);
});

// ---------- getCleanBackup: kazananı bir kez yeniden dene ----------
test('getCleanBackup: kazanan geçici AbortError verirse bir kez yeniden denenir', async () => {
  const h = await boot(settings);
  await h.startWarm();
  const ch = h.channel();
  const out1 = await h.pollAd();
  assert.ok(ch.winner, 'ilk reklam yoklamasında kazanan belirlenmeli');
  assert.ok(out1.includes(',live') && !out1.includes('Amazon|'));
  const winnerKey = h.internals.candKey(ch.winner);
  const tag = ch.winner.playerType + '.' + ch.winner.platform;

  let aborted = 0;
  h.net.rules.push((info) => {
    if (info.kind === 'media' && info.tag === tag && aborted < 1) {
      aborted++;
      return Promise.reject(abortError());
    }
    return undefined;
  });
  const before = h.count((i) => i.kind === 'media' && i.tag === tag);
  await h.clock.advance(2000);
  const out2 = await h.pollAd();
  const attempts = h.count((i) => i.kind === 'media' && i.tag === tag) - before;
  assert.strictEqual(attempts, 2, 'kazanan bir kez yeniden denenmeli: ' + attempts);
  assert.ok(ch.winner && h.internals.candKey(ch.winner) === winnerKey, 'kazanan düşürülmemeli');
  assert.ok(out2.includes(tag + '-L'), 'çıktı yeniden denenen kazanandan gelmeli');
  const logs = await h.logs();
  assert.ok(!logs.some((l) => l.includes('Önceki yedek akış hatası')), 'kalıcı hata logu olmamalı');
});

test('getCleanBackup: kazanan iki kez AbortError verirse düşer ve hazır oturumlara geçilir', async () => {
  const h = await boot(settings);
  await h.startWarm();
  const ch = h.channel();
  await h.pollAd();
  const oldKey = h.internals.candKey(ch.winner);
  const tag = ch.winner.playerType + '.' + ch.winner.platform;
  h.net.rules.push((info) => (info.kind === 'media' && info.tag === tag ? Promise.reject(abortError()) : undefined));
  await h.clock.advance(2000);
  const out = await h.pollAd();
  assert.ok(ch.winner, 'başka bir hazır oturum kazanan olmalı');
  assert.notStrictEqual(h.internals.candKey(ch.winner), oldKey);
  assert.ok(out.includes(',live') && !out.includes('Amazon|'));
  assert.ok((await h.logs()).some((l) => l.includes('Önceki yedek akış hatası')));
});

// ---------- İmleç ön ısıtması ----------
test('prewarm: reklam atlatılırken imleç ön ısıtması atlanır, boştayken çalışır', async () => {
  // boşta: çalışır
  const idle = await boot(Object.assign({ prewarmHover: true }, settings));
  idle.message({ type: 'prewarm', channel: 'bar', why: 'imleç' });
  await idle.clock.flush();
  assert.ok(idle.count((i) => i.kind === 'gql' && i.channel === 'bar') > 0, 'boştayken imleç ön ısıtması çalışmalı');

  // reklam sırasında: atlanır
  const h = await boot(Object.assign({ prewarmHover: true }, settings));
  await h.openChannel('foo');
  await h.pollAd();
  assert.strictEqual(h.internals.anyInAd(), true);
  h.message({ type: 'prewarm', channel: 'baz', why: 'imleç' });
  await h.clock.flush();
  assert.strictEqual(h.count((i) => i.channel === 'baz'), 0, 'reklam sırasında ağ isteği yapılmamalı');
  assert.ok((await h.logs()).some((l) => l.includes('İmleç ön ısıtması atlandı')));

  // açılış kapısı (why: kapı) reklamdan etkilenmez
  h.message({ type: 'prewarm', channel: 'gate', why: 'kapı' });
  await h.clock.flush();
  assert.ok(h.count((i) => i.kind === 'gql' && i.channel === 'gate') > 0, 'kapı ön ısıtması çalışmalı');

  // reklam bitince imleç ön ısıtması yeniden çalışır
  await h.pollClean();
  await h.pollClean();
  assert.strictEqual(h.internals.anyInAd(), false);
  h.message({ type: 'prewarm', channel: 'qux', why: 'imleç' });
  await h.clock.flush();
  assert.ok(h.count((i) => i.kind === 'gql' && i.channel === 'qux') > 0);
});

// ---------- diagnose ----------
test('diagnose: eşzamanlılık ≤ 2, sıra korunur, canlı kanalın jeton/yedek önbelleği değişmez', async () => {
  const h = await boot(settings);
  await h.openChannel('foo');
  await h.pollAd(); // preroll: probeAll canlı kanalın tokens/backupMasters'ını doldurur
  const ch = h.channel();
  assert.ok(ch.tokens.size > 0 && ch.backupMasters.size > 0);
  assert.ok(ch.tokens.has('site/ps4') && ch.backupMasters.has('site/ps4'), 'diagnose adaylarıyla aynı anahtarlar çakışmalı');
  const tokens0 = Array.from(ch.tokens.entries());
  const masters0 = Array.from(ch.backupMasters.entries());
  const winner0 = ch.winner;

  h.net.maxInflight = 0;
  // site/web en yavaş: sonuç sırası tamamlanma sırasından bağımsız olmalı
  h.net.delay = (info) => (info.tag === 'site.web' ? 300 : 50);
  const res = await h.clock.settle(h.message({ type: 'diagnose', tabId: 1 }));
  assert.strictEqual(res.error, undefined);
  assert.strictEqual(res.channel, 'foo');
  assert.deepStrictEqual(
    Array.from(res.results, (r) => r.key), // vm bağlamının dizisi → ana bağlam dizisi
    ['site/web', 'site/ps4', 'popout/web', 'site/xbox', 'site/tv', 'site/android', 'frontpage/web', 'channel_home_live/web', 'mobile_web/web']
  );
  assert.ok(res.results.every((r) => r.ok), 'tüm adaylar temiz sınanmalı');
  assert.strictEqual(h.net.maxInflight, 2, 'tam olarak 2 eşzamanlı istek (ne seri ne 8)');

  // canlı kanal: aynı anahtarlar, aynı nesneler
  assert.strictEqual(ch.tokens.size, tokens0.length);
  assert.strictEqual(ch.backupMasters.size, masters0.length);
  for (const [k, v] of tokens0) assert.strictEqual(ch.tokens.get(k), v, 'jeton ' + k + ' yerinde kalmalı');
  for (const [k, v] of masters0) assert.strictEqual(ch.backupMasters.get(k), v, 'yedek master ' + k + ' yerinde kalmalı');
  assert.strictEqual(ch.winner, winner0);
});

// ---------- handleMediaPlaylist ----------
test('handleMediaPlaylist: idle → backup → idle, ancak adEndCleanPolls (2) temiz yoklamadan sonra', async () => {
  const h = await boot(settings);
  await h.openChannel('foo');
  const ch = h.channel();
  assert.strictEqual(h.statuses().at(-1).state, 'idle');

  const out = await h.pollAd();
  assert.ok(out.includes(',live') && !out.includes('Amazon|'), 'reklam yedekle değiştirilmeli');
  assert.strictEqual(h.statuses().at(-1).state, 'backup');
  assert.strictEqual(ch.inAd, true);

  await h.pollClean(); // 1. temiz: henüz bitmedi
  assert.strictEqual(ch.inAd, true);
  assert.strictEqual(h.statuses().at(-1).state, 'backup');

  await h.pollClean(); // 2. temiz: bitti
  assert.strictEqual(ch.inAd, false);
  const last = h.statuses().at(-1);
  assert.strictEqual(last.state, 'idle');
  assert.strictEqual(typeof last.endedAfter, 'number');
  assert.ok((await h.logs()).some((l) => l.startsWith('Reklam bitti')));
});

test('handleMediaPlaylist: yedek aramasında zaman aşımı olursa 12 sn içinde lastBackup tekrar verilir', async () => {
  const h = await boot(settings);
  await h.openChannel('foo');
  const out1 = await h.pollAd();
  assert.ok(out1.includes(',live'));
  const ch = h.channel();

  h.net.rules.push((info) => (info.kind === 'media' ? new Promise(() => {}) : undefined)); // yedek yanıt vermiyor
  await h.clock.advance(1000);
  const adText = h.adPage();
  const p2 = h.startIntercept('media', { url: MAIN_URL }, adText);
  await h.clock.advance(4600); // preroll bütçesi (4500 ms) dolar
  const out2 = await p2;
  assert.strictEqual(out2, out1, '12 sn içinde önceki yedek playlist tekrar verilmeli');
  assert.strictEqual(h.statuses().at(-1).state, 'backup');

  // 12 sn geçince tekrar verilmez: reklam olduğu gibi geçer ve perde (hide) istenir
  await h.clock.advance(8000);
  const adText3 = h.adPage();
  const p3 = h.startIntercept('media', { url: MAIN_URL }, adText3);
  await h.clock.advance(4600);
  const out3 = await p3;
  // backup → hide: ham reklam metni değil, zaman çizelgesinden geçen (monoton) çıktı; reklam segmentleri
  // olduğu gibi kalır (perde örter), DISCONTINUITY eklenir, sıra numarası geri gitmez.
  assert.ok(out3 && out3.includes('Amazon|') && out3.includes('#EXT-X-DISCONTINUITY'), 'çizelgeden geçmeli');
  assert.ok(mediaSeq(out3) >= mediaSeq(out1), 'MEDIA-SEQUENCE geri gitmemeli');
  assert.strictEqual(h.statuses().at(-1).state, 'hide');
  assert.strictEqual(ch.inAd, true);
});

test('TTV_TWITCH.fetchText: yanıt başlıkları gelse bile gövde okuması takılırsa zaman aşımıyla kesilir', async () => {
  const h = await boot(settings);
  h.net.rules.push(() => ({
    ok: true,
    status: 200,
    text: () => new Promise(() => {}), // gövde hiç gelmiyor
  }));
  const p = h.twitch.fetchText('https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/hang.m3u8');
  let err = null;
  const done = p.catch((e) => { err = e; });
  await h.clock.advance(7100); // cfg.fetchTimeoutMs = 7000
  await done;
  assert.ok(err, 'AbortError ile reddedilmeli');
  assert.strictEqual(err.name, 'AbortError');
});

test('getCleanBackup: tüm adaylar reklamlıysa sayfanın temiz ikincil (PbP) akışı perde yerine kullanılır', async () => {
  const h = await boot(settings);
  await h.openChannel('foo');
  // Tüm yedek adaylar reklamlı gelsin
  h.net.rules.push((info) => {
    if (info.kind === 'media' && !info.url.includes('pbp-clean')) {
      return h.net.reply(mediaText(10, [false, false, false], h.clock.now(), info.tag));
    }
    if (info.url.includes('pbp-clean')) {
      return h.net.reply(mediaText(500, [true, true, true, true, true], h.clock.now() - 8000, 'pbp'));
    }
    return undefined;
  });
  // Sayfa ikincil (picture-by-picture) oynatıcıyı açıyor
  const pbpTok = encodeURIComponent(JSON.stringify({ player_type: 'picture-by-picture', show_ads: false }));
  const pbpMaster = `#EXTM3U\n#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="360p30",NAME="360p",AUTOSELECT=YES,DEFAULT=YES\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="360p30",FRAME-RATE=30.000\nhttps://video-weaver.fra05.hls.ttvnw.net/v1/playlist/pbp-clean.m3u8\n`;
  await h.intercept('master', { url: 'https://usher.ttvnw.net/api/channel/hls/foo.m3u8?token=' + pbpTok + '&sig=s' }, pbpMaster);

  const out = await h.pollAd();
  assert.ok(out && out.includes(',live') && !out.includes('Amazon|'), 'perde yerine temiz PbP akışı verilmeli');
  assert.strictEqual(h.statuses().at(-1).state, 'backup');
  assert.strictEqual(h.statuses().at(-1).source, 'pbp-live/page');
});

// ---------- Zaman çizelgesi (TTV_SPLICE) entegrasyonu ----------
const usherUrl = (name, flags) =>
  'https://usher.ttvnw.net/api/channel/hls/' + (name || 'foo') + '.m3u8?token=' +
  encodeURIComponent(JSON.stringify(Object.assign({ player_type: 'site', show_ads: true }, flags))) + '&sig=abc&allow_source=true';
const adBackups = (h) => h.net.rules.push((info) => (info.kind === 'media' ? h.net.reply(h.adPage()) : undefined));

test('BG1: backup → hide → backup: MEDIA-SEQUENCE geri gitmez, DISCONTINUITY eklenir, ham null dönmez', async () => {
  const h = await boot(settings);
  await h.openChannel('foo');
  const outs = [];
  outs.push(await h.pollAd()); // yedek
  assert.strictEqual(h.statuses().at(-1).state, 'backup');
  assert.ok(outs[0].includes('-L') && !outs[0].includes('Amazon|'));

  adBackups(h); // tüm yedekler reklamlı: backup → hide
  for (let i = 0; i < 2; i++) {
    await h.clock.advance(2000);
    const adText = h.adPage();
    const out = await h.intercept('media', { url: MAIN_URL }, adText);
    outs.push(out);
    assert.strictEqual(h.statuses().at(-1).state, 'hide');
    assert.notStrictEqual(out, adText, 'ham reklam metni değil, çizelgeden geçen metin dönmeli');
    assert.ok(out.includes('Amazon|'), 'hide: reklam segmentleri olduğu gibi geçer (perde örter)');
  }
  assert.ok(outs[1].includes('#EXT-X-DISCONTINUITY'), 'backup → hide geçişinde DISCONTINUITY şart');

  h.net.rules.length = 0; // yedek geri geldi: hide → backup
  await h.clock.advance(2000);
  outs.push(await h.pollAd());
  assert.strictEqual(h.statuses().at(-1).state, 'backup');
  assert.ok(outs[3].includes('#EXT-X-DISCONTINUITY') && outs[3].includes('-L') && !outs[3].includes('Amazon|'));

  const seqs = outs.map(mediaSeq);
  for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] >= seqs[i - 1], 'MEDIA-SEQUENCE geriledi: ' + seqs.join(' → '));
  assert.ok(!(await h.logs()).some((l) => l.includes('SIRA-GERİLEMESİ')), 'kendi kendine kontrol hata vermemeli');
});

test('BG2: backup → idle: temiz yoklamalar da monoton yeniden yazılır, DISCONTINUITY içerir', async () => {
  const h = await boot(settings);
  await h.openChannel('foo');
  // Reklam öncesi: kimlik modu, olduğu gibi iletilir.
  const body = h.cleanPage();
  assert.strictEqual(await h.intercept('media', { url: MAIN_URL }, body), body, 'temiz akış değiştirilmemeli');
  const info = h.internals.mediaInfo.get(MAIN_URL);
  assert.strictEqual(info.session.tl.epoch.kind, 'native');
  assert.strictEqual(info.session.nativeContainer, 'ts');

  await h.clock.advance(2000);
  const outBackup = await h.pollAd();
  assert.strictEqual(info.session.tl.epoch.kind, 'backup');
  const outs = [outBackup];
  for (let i = 0; i < 3; i++) {
    await h.clock.advance(2000);
    const page = h.cleanPage();
    const out = await h.intercept('media', { url: MAIN_URL }, page);
    assert.notStrictEqual(out, page, 'yedekten sonra ana akış da çizelgeden geçmeli (null/olduğu gibi değil)');
    assert.ok(out.includes('page-L') && !out.includes('Amazon|'));
    assert.ok(out.includes('#EXT-X-DISCONTINUITY'), 'kaynak değişiminde DISCONTINUITY (yoklama ' + i + ')');
    outs.push(out);
  }
  assert.strictEqual(h.channel().inAd, false, 'iki temiz yoklamadan sonra reklam bitmiş olmalı');
  assert.strictEqual(h.statuses().at(-1).state, 'idle');
  const seqs = outs.map(mediaSeq);
  for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] >= seqs[i - 1], 'MEDIA-SEQUENCE geriledi: ' + seqs.join(' → '));
});

test('BG3: aynı kanalda iki sekme bağımsız zaman çizelgesi kullanır', async () => {
  const h = await boot(settings);
  const URL2 = 'https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/CCC.m3u8';
  await h.openChannel('foo'); // sekme 1 → MAIN_URL
  const m2 = h.masterRequest({ url: usherUrl('foo'), tabId: 2 }, MASTER.replace(MAIN_URL, URL2));
  await m2.finish();
  const i1 = h.internals.mediaInfo.get(MAIN_URL);
  const i2 = h.internals.mediaInfo.get(URL2);
  assert.ok(i1 && i2 && i1 !== i2);
  assert.strictEqual(i1.session.tabId, 1);
  assert.strictEqual(i2.session.tabId, 2);
  assert.notStrictEqual(i1.session, i2.session);
  assert.notStrictEqual(i1.session.tl, i2.session.tl);
  assert.notStrictEqual(i1.vo, i2.vo);

  // Sekme 1 yedeğe, sonra örtüye geçer: çizelgesi kaynak değiştirir.
  await h.pollAd();
  adBackups(h);
  await h.clock.advance(2000);
  await h.pollAd();
  assert.ok(i1.session.tl.disc.size > 0 && i1.session.tl.epoch.id >= 2);

  // Sekme 2'nin çizelgesi etkilenmez: kimlik modunda, temiz akış olduğu gibi geçer.
  const body = h.cleanPage();
  assert.strictEqual(await h.intercept('media', { url: URL2, tabId: 2 }, body), body);
  assert.strictEqual(i2.session.tl.disc.size, 0);
  assert.strictEqual(i2.session.tl.epoch.id, 1);
  assert.strictEqual(i2.session.tl.epoch.identity, true);
  assert.strictEqual(i2.vo.lastText, null);
});

// ---------- Açılış kapısı (prewarmGate) + erken GQL ön ısıtması ----------
const gate = { prewarmGate: true, debug: true };
const gqlBody = (login, extra) => ({
  operationName: 'PlaybackAccessToken',
  variables: Object.assign({ isLive: true, login, isVod: false, vodID: '', playerType: 'site', platform: 'web' }, extra),
});

test('G1: açılış kapısı ilk temiz adayda (~100 ms) açılır; yavaş adaylar arka planda sürer', async () => {
  const h = await boot(gate);
  h.net.delay = (i) => (i.tag === 'site.ps4' ? 30 : 1000); // ps4: gql+usher+medya ≈ 90 ms; diğerleri ≈ 3 sn
  const t0 = h.clock.now();
  const m = h.masterRequest({ url: usherUrl('foo') }, MASTER);
  let released = null;
  Promise.resolve(m.result).then(() => { released = h.clock.now() - t0; });
  await h.clock.advance(200);
  assert.ok(released !== null, 'kapı ilk temiz adayda açılmalı');
  assert.ok(released >= 80 && released <= 150, 'kapı ≈ 90 ms sürmeli: ' + released);
  assert.strictEqual(h.count((i) => i.kind === 'media' && i.tag === 'popout.web'), 0, 'yavaş aday henüz bitmedi');
  const ch = h.channel();
  assert.ok(ch.warmTimer && ch.warmFirst && ch.warmDone);

  await m.finish();
  await h.clock.advance(4000); // yavaş adaylar arka planda biter
  assert.ok(ch.backupMasters.has(WARM.ps4) && ch.backupMasters.has(WARM.popout) && ch.backupMasters.has(WARM.xbox));
  const logs = await h.logs();
  assert.ok(logs.some((l) => /^Açılış kapısı: foo \d+ ms/.test(l) && l.includes('temiz oturum hazır')));
  assert.ok(logs.some((l) => l.startsWith('Ön ısıtma (kapı): foo')));
  assert.ok(logs.some((l) => l.startsWith('Önceden ısıtılmış oturumlar korunuyor')), 'hazır oturumlar ana oturumdan sonra korunmalı');
});

test('G2: abone/Turbo jetonu kapıyı atlar (0 ms), hazır oturumlar kapatılır', async () => {
  for (const flags of [{ hide_ads: true }, { turbo: true }, { show_ads: false }, { server_ads: false }]) {
    const h = await boot(gate);
    h.net.delay = () => 1000;
    const m = h.masterRequest({ url: usherUrl('foo', flags) }, MASTER);
    assert.strictEqual(m.result, undefined, 'kapı yok: ' + JSON.stringify(flags));
    await h.clock.flush();
    assert.strictEqual(h.net.log.length, 0, 'ön ısıtma isteği yapılmamalı: ' + JSON.stringify(flags));
    await m.finish();
    assert.ok(!h.channel().warmTimer);

    // Sayfanın jeton isteği ön ısıtmayı başlatmıştı; abone jetonu gelince kapatılır.
    const h2 = await boot(gate);
    h2.gql(gqlBody('foo'));
    await h2.clock.flush();
    assert.ok(h2.channel().warmTimer, 'GQL isteği ön ısıtmayı başlatmalı');
    const m2 = h2.masterRequest({ url: usherUrl('foo', flags) }, MASTER);
    assert.strictEqual(m2.result, undefined);
    assert.ok(!h2.channel().warmTimer, 'abone jetonunda hazır oturumlar kapanmalı: ' + JSON.stringify(flags));
  }
});

test('G4: GQL jeton isteği ön ısıtmayı başlatır; master gelince yalnızca kalan süre beklenir', async () => {
  const h = await boot(gate);
  h.net.delay = (i) => (i.tag === 'site.ps4' ? 200 : 5000); // ps4 ilk temiz ≈ 600 ms
  const tg = h.clock.now();
  h.gql(gqlBody('foo'));
  await h.clock.advance(300); // sayfa: jeton → master arası
  assert.strictEqual(h.count((i) => i.kind === 'gql' && i.channel === 'foo'), 3, 'üç hazır aday jeton istemeli');
  const t0 = h.clock.now();
  const m = h.masterRequest({ url: usherUrl('foo') }, MASTER);
  let released = null;
  Promise.resolve(m.result).then(() => { released = h.clock.now() - t0; });
  await h.clock.advance(1000);
  assert.ok(released !== null);
  assert.ok(released >= 250 && released <= 400, 'toplam ≈ 600 ms; master 300 ms sonra geldi, kalan ≈ 300 ms: ' + released);
  assert.strictEqual(h.count((i) => i.kind === 'gql' && i.channel === 'foo'), 3, 'ikinci bir ön ısıtma başlamamalı');
  assert.ok(h.clock.now() - tg >= 1000);
  assert.ok((await h.logs()).some((l) => /^Açılış kapısı: foo/.test(l)));
});

test('G5: bütçe = clamp(1.5 × EWMA(ilk temiz)); ilk temiz hızlıysa sonraki kapı kısalır, hepsi yavaşsa süre dolar', async () => {
  const h = await boot(gate);
  // İlk kanal: ps4 90 ms'de temiz → EWMA = 0.3·90 + 0.7·1200 = 867 → bütçe ≈ 1300 ms
  h.net.delay = (i) => (i.channel === 'foo' || i.tag === 'site.ps4' ? 30 : 1000);
  const m1 = h.masterRequest({ url: usherUrl('foo') }, MASTER);
  await h.clock.advance(200);
  await m1.finish();

  // İkinci kanal: hiçbir aday temiz gelmeden (10 sn gecikme) kapı bütçede kapanır.
  h.net.delay = () => 10000;
  const t0 = h.clock.now();
  const m2 = h.masterRequest({ url: usherUrl('bar') }, MASTER);
  let released = null;
  Promise.resolve(m2.result).then(() => { released = h.clock.now() - t0; });
  await h.clock.advance(3000);
  assert.ok(released !== null && released >= 1250 && released <= 1400, 'bütçe ≈ 1300 ms olmalı: ' + released);
  assert.ok((await h.logs()).some((l) => /^Açılış kapısı: bar \d+ ms bekletildi \(süre doldu\), bütçe 13\d\d ms/.test(l)));
});

test('G6: sayfanın canlı PlaybackAccessToken isteği ön ısıtmayı (jeton) başlatır; diğer istekler başlatmaz', async () => {
  const h = await boot(gate);
  const gqlCount = (name) => h.count((i) => i.kind === 'gql' && i.channel === name);
  h.gql(gqlBody('Foo')); // büyük/küçük harf fark etmez
  await h.clock.advance(100);
  assert.strictEqual(gqlCount('foo'), 3);
  assert.ok((await h.logs()).some((l) => l.startsWith('Ön ısıtma (jeton): foo')));

  // Toplu istek: PlaybackAccessToken işlemi de varsa
  h.gql([{ operationName: 'FollowButton', variables: {} }, gqlBody('bar')]);
  await h.clock.advance(100);
  assert.strictEqual(gqlCount('bar'), 3);

  // Başlatmaması gerekenler
  h.gql(gqlBody('vodonly', { isLive: false, isVod: true, vodID: '123' }));
  h.gql(gqlBody('xx yy'));
  h.gql(gqlBody('tabless'), { tabId: -1 });
  h.gql(gqlBody('getreq'), { method: 'GET' });
  h.gql({ operationName: 'ChannelShell', variables: { login: 'shell' } });
  h.gql('{bozuk json PlaybackAccessToken');
  await h.clock.advance(100);
  for (const n of ['vodonly', 'tabless', 'getreq', 'shell']) assert.strictEqual(gqlCount(n), 0, n + ' ön ısıtılmamalı');

  // Kapı kapalıyken GQL isteği ön ısıtmaz
  const off = await boot(Object.assign({}, gate, { prewarmGate: false }));
  off.gql(gqlBody('foo'));
  await off.clock.advance(100);
  assert.strictEqual(off.count((i) => i.kind === 'gql'), 0);
});

test('showBanner=false iken backup durumu yine sekmeye gönderilir (perde takılı kalmasın)', async () => {
  const h = await boot({ showBanner: false, prewarmGate: false });
  await h.openChannel('foo');
  const seq = 100;
  const adBody = mediaText(seq, [false, false, false, false], h.clock.now() - 8000, 'orig');
  await h.intercept('media', { url: MAIN_URL }, adBody);
  const backupMsgs = h.sent.filter((s) => s.tabId === 1 && s.msg && s.msg.type === 'ttv-status' && s.msg.status.state === 'backup');
  assert.ok(backupMsgs.length >= 1, 'showBanner=false iken backup durumu gönderilmeli');
});

test('disabledChannels: beyaz listedeki kanalda master/media playliste dokunulmaz ve whitelisted bildirilir', async () => {
  const h = await boot({ disabledChannels: ['trusted'], prewarmGate: false });
  const m = h.masterRequest({ url: usherUrl('trusted') }, MASTER);
  assert.strictEqual(m.result, undefined, 'beyaz listede kapı/takas yapılmamalı');
  assert.strictEqual(h.channel('trusted'), undefined, 'beyaz listede kanal durumu oluşturulmamalı');
  const wl = h.sent.filter((s) => s.tabId === 1 && s.msg && s.msg.type === 'ttv-status' && s.msg.status.state === 'whitelisted' && s.msg.status.channel === 'trusted');
  assert.strictEqual(wl.length, 1, 'whitelisted durumu sekmeye bildirilmeli');
  assert.strictEqual(h.net.log.length, 0, 'beyaz listede ağ isteği atılmamalı');
});

test('tabs.onRemoved: tabStatus, tabBuffer ve lastOverlayNotice temizlenir', async () => {
  const h = await boot({ prewarmGate: false });
  await h.openChannel('foo');
  h.message({ type: 'buffer', ahead: 4.2 }, { tab: { id: 1 } });
  h.internals.lastOverlayNotice.set(1, h.clock.now());
  assert.ok(h.internals.tabStatus.has(1));
  assert.ok(h.internals.tabBuffer.has(1));
  assert.ok(h.internals.lastOverlayNotice.has(1));

  h.removeTab(1);
  assert.strictEqual(h.internals.tabStatus.has(1), false);
  assert.strictEqual(h.internals.tabBuffer.has(1), false);
  assert.strictEqual(h.internals.lastOverlayNotice.has(1), false);
});
