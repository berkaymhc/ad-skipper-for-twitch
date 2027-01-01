// node --test test/content.test.js
// content.js'i Node vm içinde, minimal sahte DOM / video / browser ile çalıştırır.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createClock } = require('./helpers/fake-clock.js');

const SRC = path.join(__dirname, '..', 'src', 'content.js');
const START = Date.parse('2026-12-13T10:00:00.000Z');

// ---------- Minimal sahte DOM ----------
class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.attrs = {};
    this.children = [];
    this.parentElement = null;
    this.listeners = {};
    this.style = {
      setProperty: (k, v) => (this.style[k] = v),
      removeProperty: (k) => {
        delete this.style[k];
      },
    };
    this._text = '';
    this.id = '';
    this.className = '';
    this.dataset = {};
    this.offsetParent = {}; // görünür
  }
  get textContent() {
    return this._text;
  }
  set textContent(v) {
    this._text = String(v);
    this.children = []; // gerçek DOM'daki gibi: metin atamak alt düğümleri temizler
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  getAttribute(k) {
    return k in this.attrs ? this.attrs[k] : null;
  }
  appendChild(c) {
    if (c.parentElement) c.parentElement.removeChild(c);
    c.parentElement = this;
    this.children.push(c);
    return c;
  }
  append(...cs) {
    for (const c of cs) this.appendChild(c);
  }
  removeChild(c) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentElement = null;
  }
  remove() {
    if (this.parentElement) this.parentElement.removeChild(this);
  }
  addEventListener(ev, fn) {
    (this.listeners[ev] = this.listeners[ev] || []).push(fn);
  }
  dispatch(ev) {
    for (const fn of this.listeners[ev] || []) fn({ target: this });
  }
  getBoundingClientRect() {
    return { width: 640, height: 360 };
  }
  matches(sel) {
    sel = sel.trim();
    let m;
    if ((m = /^\[([\w-]+)="([^"]*)"\]$/.exec(sel))) return this.attrs[m[1]] === m[2];
    if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    return this.tagName === sel.toUpperCase();
  }
  matchesAny(sel) {
    return sel.split(',').some((s) => this.matches(s));
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (el) => {
      for (const c of el.children) {
        if (c.matchesAny(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

class FakeVideo extends FakeEl {
  constructor(src) {
    super('video');
    this.currentTime = 0;
    this.paused = false;
    this.seeking = false;
    this.muted = false;
    this.error = null;
    this.src = src || '';
    this.currentSrc = src || '';
    this.ranges = []; // [[start, end], ...]
    const self = this;
    this.buffered = {
      get length() {
        return self.ranges.length;
      },
      start: (i) => self.ranges[i][0],
      end: (i) => self.ranges[i][1],
    };
  }
  pause() {
    this.paused = true;
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
}

function boot(options = {}) {
  const clock = createClock(START);
  const body = new FakeEl('body');
  const docListeners = {};
  const document = {
    body,
    getElementById: (id) => {
      const walk = (el) => {
        for (const c of el.children) {
          if (c.id === id) return c;
          const r = walk(c);
          if (r) return r;
        }
        return null;
      };
      return walk(body);
    },
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    createElement: (tag) => new FakeEl(tag),
    addEventListener: (ev, fn) => (docListeners[ev] = docListeners[ev] || []).push(fn),
  };
  const reports = [];
  const msgListeners = [];
  const storageListeners = [];
  const storageData = Object.assign({ enabled: true }, options.storage || {});
  const browser = {
    i18n: { getMessage: (k) => k },
    storage: {
      local: {
        get: async (d) => {
          const out = {};
          for (const k of Object.keys(d || {})) out[k] = k in storageData ? storageData[k] : d[k];
          return out;
        },
        set: async (obj) => {
          Object.assign(storageData, obj);
        },
      },
      onChanged: { addListener: (fn) => storageListeners.push(fn) },
    },
    runtime: {
      sendMessage: (m) => {
        if (m && m.type === 'contentLog') reports.push(m.msg);
        return Promise.resolve();
      },
      onMessage: { addListener: (fn) => msgListeners.push(fn) },
    },
  };
  const sandbox = {
    browser,
    document,
    location: { pathname: '/' },
    getComputedStyle: () => ({ position: 'relative' }),
    Date: clock.Date,
    setTimeout: clock.setTimeout,
    setInterval: clock.setInterval,
    clearTimeout: clock.clearTimeout,
    clearInterval: clock.clearInterval,
    URL,
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox, { filename: 'content.js' });

  // Oynatıcı + ana video
  const player = new FakeEl('div');
  player.setAttribute('data-a-target', 'video-player');
  const main = new FakeVideo('blob:https://www.twitch.tv/main');
  player.appendChild(main);
  body.appendChild(player);

  const h = {
    clock,
    document,
    player,
    main,
    reports,
    storage: storageData,
    send: (msg) => {
      for (const fn of msgListeners) fn(msg);
    },
    status: (state, extra) => h.send({ type: 'ttv-status', status: Object.assign({ state }, extra || {}) }),
    setEnabled: (v) => {
      for (const fn of storageListeners) fn({ enabled: { oldValue: !v, newValue: v } });
    },
    setShowBanner: (v) => {
      for (const fn of storageListeners) fn({ showBanner: { oldValue: !v, newValue: v } });
    },
    setDisabledChannels: (list) => {
      for (const fn of storageListeners) fn({ disabledChannels: { oldValue: [], newValue: list } });
    },
    banner: () => document.getElementById('ttv-kesintisiz-banner'),
    reportsMatching: (re) => reports.filter((r) => re.test(r)),
    curtain: () => document.getElementById('ttv-kesintisiz-curtain'),
    // Twitch'in "Reklam" etiketi
    showAdLabel() {
      const el = new FakeEl('div');
      el.setAttribute('data-a-target', 'video-ad-label');
      player.appendChild(el);
      return el;
    },
  };
  return h;
}

// ---------- watchVideo: waiting ↔ playing raporları ----------
test('watchVideo: waiting hemen ardından playing (2 sn altında) iki olay da raporlanır', async () => {
  const h = boot();
  await h.clock.advance(1000); // watchVideo video'ya dinleyici ekler
  h.status('backup', { quality: '720p' }); // reklam arası: raporlama açık
  h.reports.length = 0;

  h.main.currentTime = 5;
  h.main.dispatch('playing');
  await h.clock.advance(300);
  h.main.dispatch('waiting');
  await h.clock.advance(300);
  h.main.dispatch('playing');
  await h.clock.advance(300);
  h.main.dispatch('waiting');
  await h.clock.advance(300);
  h.main.dispatch('playing');

  assert.strictEqual(h.reportsMatching(/video "playing"/).length, 3, 'playing 3 kez raporlanmalı: ' + h.reports.join(' | '));
  assert.strictEqual(h.reportsMatching(/video "waiting"/).length, 2, 'waiting 2 kez raporlanmalı');
});

test('watchVideo: aynı olayın hızlı tekrarı yine 2 sn ile sınırlanır; stalled da playing ile sıfırlanır', async () => {
  const h = boot();
  await h.clock.advance(1000);
  h.status('backup', { quality: '720p' });
  h.reports.length = 0;

  h.main.dispatch('waiting');
  await h.clock.advance(200);
  h.main.dispatch('waiting'); // tekrar: sınırlanır
  assert.strictEqual(h.reportsMatching(/video "waiting"/).length, 1);

  h.main.dispatch('stalled');
  h.main.dispatch('playing');
  await h.clock.advance(200);
  h.main.dispatch('stalled'); // playing sayacı sıfırladığı için raporlanır
  assert.strictEqual(h.reportsMatching(/video "stalled"/).length, 2);
  assert.strictEqual(h.reportsMatching(/video "playing"/).length, 1);

  await h.clock.advance(2100);
  h.main.dispatch('waiting');
  assert.strictEqual(h.reportsMatching(/video "waiting"/).length, 2, '2 sn sonra yine raporlanır');
});

// ---------- Boşluk atlatıcı ----------
test('gap jumper: 2.5 sn tamponla takılan video ileri itilir (eskiden > 3 sn gerekiyordu)', async () => {
  const h = boot();
  h.main.currentTime = 10;
  h.main.ranges = [[5, 12.5]]; // oynatma noktasından sonra 2.5 sn tampon
  await h.clock.advance(3000); // 1.5 sn takılma + tarama aralığı
  assert.ok(Math.abs(h.main.currentTime - 10.4) < 1e-9, 'currentTime ' + h.main.currentTime);
  assert.ok(h.main.currentTime < 12.5 - 0.5 + 1e-9, 'tamponun sonunun ötesine atlanmamalı');
  assert.strictEqual(h.reportsMatching(/oynatma takıldı/).length, 1);
});

test('gap jumper: tampon 1.5 sn veya daha azsa dokunmaz; ilerleyen video da dokunulmaz', async () => {
  const h = boot();
  h.main.currentTime = 10;
  h.main.ranges = [[5, 11.4]]; // 1.4 sn: kurtarma yok
  await h.clock.advance(6000);
  assert.strictEqual(h.main.currentTime, 10);
  assert.strictEqual(h.reportsMatching(/oynatma takıldı/).length, 0);

  // video ilerliyorsa takılma yok
  const g = boot();
  g.main.ranges = [[0, 100]];
  for (let i = 0; i < 12; i++) {
    g.main.currentTime += 0.5;
    await g.clock.advance(500);
  }
  assert.strictEqual(g.reportsMatching(/oynatma takıldı/).length, 0);
});

test('gap jumper: oynatma noktasından sonra başlayan sonraki tampon aralığına atlar', async () => {
  const h = boot();
  h.main.currentTime = 10;
  h.main.ranges = [[5, 10.2], [14, 20]];
  await h.clock.advance(3000);
  assert.ok(Math.abs(h.main.currentTime - 14.1) < 1e-9, 'currentTime ' + h.main.currentTime);
});

test('gap jumper: yüksek PTS adasında mahsur kalınca aktif büyüyen canlı aralığa atlar', async () => {
  const h = boot();
  h.main.currentTime = 7292.95;
  h.main.ranges = [[0, 20], [7290, 7292.95]];
  await h.clock.advance(1000); // t=500'de gapLastT, t=1000'de gapStuckSince ve anlık görüntü alınır
  h.main.ranges = [[0, 26], [7290, 7292.95]]; // canlı aralık büyüyor
  await h.clock.advance(4500); // toplam >= 4000 ms takılma
  assert.ok(Math.abs(h.main.currentTime - 24.0) < 1e-9, 'currentTime ' + h.main.currentTime);
  assert.strictEqual(h.reportsMatching(/oynatma takıldı/).length, 1);
});

test('gap jumper: normal buf=0 takılmasında büyümeyen eski aralığa geri atlamaz', async () => {
  const h = boot();
  h.main.currentTime = 10.0;
  h.main.ranges = [[0, 4], [8, 10.0]];
  await h.clock.advance(5000);
  assert.strictEqual(h.main.currentTime, 10.0);
  assert.strictEqual(h.reportsMatching(/oynatma takıldı/).length, 0);
});

// ---------- Perde ----------
test('perde: Twitch reklam etiketi göründükçe açık kalır, etiket kaybolunca kalkar ve ses geri gelir', async () => {
  const h = boot();
  h.status('hide', { endsAt: 0 });
  assert.ok(h.curtain(), 'hide durumunda perde açılmalı');
  await h.clock.advance(500);
  assert.strictEqual(h.main.muted, true, 'perde sırasında video susturulur');

  const label = h.showAdLabel();
  h.status('idle', { endedAfter: 5 }); // arka plan "bitti" dedi, ama tamponda reklam oynuyor
  assert.ok(h.curtain(), 'etiket görünürken perde kalkmamalı');
  assert.ok(h.reportsMatching(/perde tutuldu/).length >= 1);
  await h.clock.advance(3000);
  assert.ok(h.curtain(), 'etiket sürerken perde açık kalmalı');
  assert.strictEqual(h.main.muted, true);

  label.remove(); // reklam etiketi kayboldu
  await h.clock.advance(600);
  assert.strictEqual(h.curtain(), null, 'etiket kaybolunca perde kalkmalı');
  assert.strictEqual(h.main.muted, false, 'ses geri açılmalı');
  assert.ok(h.reportsMatching(/tampondaki reklam bitti/).length >= 1);
});

test('perde: reklam etiketi yokken idle durumu perdeyi hemen kaldırır', async () => {
  const h = boot();
  h.status('hide', { endsAt: 0 });
  assert.ok(h.curtain());
  h.status('idle');
  assert.strictEqual(h.curtain(), null);
});

// ---------- Akış dışı reklam (twitch-maf-ad) ----------
test('twitch-maf-ad: Twitch dışı videoyu susturup gizler, Twitch blob: videosuna dokunmaz', async () => {
  const h = boot();
  const adVideo = new FakeVideo('https://ads.example-cdn.com/spot.mp4');
  const blobVideo = new FakeVideo('blob:https://www.twitch.tv/pip');
  const twitchHttp = new FakeVideo('https://video-weaver.fra05.hls.ttvnw.net/x.mp4');
  h.document.body.append(adVideo, blobVideo, twitchHttp);

  h.send({ type: 'ttv-overlay-ad' });
  await h.clock.advance(1000);

  assert.strictEqual(adVideo.muted, true, 'reklam videosu susturulmalı');
  assert.strictEqual(adVideo.paused, true);
  assert.strictEqual(adVideo.style.visibility, 'hidden');
  for (const v of [blobVideo, twitchHttp, h.main]) {
    assert.strictEqual(v.muted, false, 'Twitch videosuna dokunulmamalı');
    assert.strictEqual(v.paused, false);
    assert.strictEqual(v.style.visibility, undefined);
  }
  assert.ok(h.reportsMatching(/Akış dışı reklam videosu susturuldu/).length >= 1);
});

// ---------- enabled=false: içerik betiği müdahale etmemeli ----------
test('enabled=false: akış dışı reklam videosuna dokunmaz, perde açmaz, boşluk atlatıcı çalışmaz', async () => {
  const h = boot({ storage: { enabled: false } });
  await h.clock.advance(1000); // storage.get çözüldü, pageEnabled=false
  const adVideo = new FakeVideo('https://ads.example-cdn.com/spot.mp4');
  h.document.body.append(adVideo);
  h.main.currentTime = 10;
  h.main.ranges = [[5, 12.5]];
  h.send({ type: 'ttv-overlay-ad' });
  h.status('hide', { endsAt: 0 });
  await h.clock.advance(4000);

  assert.strictEqual(adVideo.muted, false, 'kapalıyken overlay videosu susturulmamalı');
  assert.strictEqual(adVideo.paused, false);
  assert.strictEqual(adVideo.style.visibility, undefined);
  assert.strictEqual(h.curtain(), null, 'kapalıyken perde açılmamalı');
  assert.strictEqual(h.main.muted, false);
  assert.strictEqual(h.main.currentTime, 10, 'kapalıyken boşluk atlatıcı dokunmamalı');
  assert.strictEqual(h.reportsMatching(/susturuldu|takıldı|perde açıldı/).length, 0);
});

test('kapatılınca açık perde kapanır, gizlenen overlay videosu geri gelir; açılınca yeniden çalışır', async () => {
  const h = boot();
  await h.clock.advance(1000);
  const adVideo = new FakeVideo('https://ads.example-cdn.com/spot.mp4');
  h.document.body.append(adVideo);
  h.send({ type: 'ttv-overlay-ad' });
  h.status('hide', { endsAt: 0 });
  await h.clock.advance(1000);
  assert.strictEqual(adVideo.muted, true);
  assert.strictEqual(adVideo.style.visibility, 'hidden');
  assert.strictEqual(adVideo.paused, true);
  assert.ok(h.curtain(), 'etkinlik açıkken perde görünmeli');

  h.setEnabled(false);
  await h.clock.advance(1000);
  assert.strictEqual(h.curtain(), null, 'kapatılınca perde kapanmalı');
  assert.strictEqual(adVideo.muted, false, 'overlay videosunun sesi geri gelmeli');
  assert.strictEqual(adVideo.style.visibility, undefined, 'overlay videosu tekrar görünmeli');
  assert.strictEqual(adVideo.paused, false, 'overlay videosu oynamaya devam etmeli');

  h.setEnabled(true);
  h.main.currentTime = 20;
  h.main.ranges = [[15, 22.5]];
  h.status('hide', { endsAt: 0 });
  await h.clock.advance(3000);
  assert.ok(h.curtain(), 'yeniden açılınca reklam durumunda perde açılmalı');
  assert.strictEqual(h.main.currentTime, 20.4, 'boşluk atlatıcı yeniden çalışmalı');
  assert.strictEqual(adVideo.muted, true, 'yeniden açılınca overlay videosu yine susturulmalı');
});

// ---------- showBanner=false ve beyaz liste (whitelisted) ----------
test('showBanner=false: hide → backup geçişinde perde kalkar, durum etiketi gösterilmez; idle+endedAfter etiket göstermez', async () => {
  const h = boot({ storage: { showBanner: false } });
  await h.clock.advance(1000);
  h.status('hide', { channel: 'foo', endsAt: 0 });
  assert.ok(h.curtain(), 'showBanner=false iken perde yine açılmalı');
  await h.clock.advance(500);
  assert.strictEqual(h.main.muted, true);

  h.status('backup', { channel: 'foo', quality: '720p60', source: 'site/ps4' });
  assert.strictEqual(h.curtain(), null, 'backup gelince perde kalkmalı');
  assert.strictEqual(h.main.muted, false, 'ses geri gelmeli');
  const b1 = h.banner();
  assert.ok(!b1 || b1.style.opacity === '0', 'showBanner=false iken backup etiketi gösterilmemeli');

  h.status('idle', { channel: 'foo', endedAfter: 12 });
  const b2 = h.banner();
  assert.ok(!b2 || b2.style.opacity === '0', 'showBanner=false iken idle+endedAfter etiketi gösterilmemeli');

  // Yeniden açıldığında backup etiketi tekrar görünür.
  h.setShowBanner(true);
  h.status('backup', { channel: 'foo', quality: '720p60', source: 'site/ps4' });
  assert.strictEqual(h.banner().style.opacity, '1');
});

test('whitelisted kanalda perde açılmaz, overlay videosuna dokunulmaz, boşluk atlatıcı çalışmaz', async () => {
  const h = boot({ storage: { disabledChannels: ['trustedch'] } });
  await h.clock.advance(1000);
  const adVideo = new FakeVideo('https://ads.example-cdn.com/spot.mp4');
  h.document.body.append(adVideo);
  h.main.currentTime = 10;
  h.main.ranges = [[5, 12.5]];

  h.status('whitelisted', { channel: 'trustedch' });
  h.send({ type: 'ttv-overlay-ad' });
  h.status('hide', { channel: 'trustedch', endsAt: 0 });
  await h.clock.advance(4000);

  assert.strictEqual(adVideo.muted, false, 'beyaz listede overlay videosuna dokunulmamalı');
  assert.strictEqual(adVideo.paused, false);
  assert.strictEqual(h.curtain(), null, 'beyaz listede perde açılmamalı');
  assert.strictEqual(h.main.muted, false);
  assert.strictEqual(h.main.currentTime, 10, 'beyaz listede boşluk atlatıcı çalışmamalı');
});

// ---------- Reklam sonrası puan isteği ve kilometre taşları ----------
test('puan isteği: 5. perdesiz atlatmadan sonra bannerda bir kez çıkar, rateNudgeSeen kaydedilir', async () => {
  const h = boot();
  await h.clock.advance(1000);
  for (let i = 1; i <= 4; i++) {
    h.status('idle', { endedAfter: 30, adId: i, endedAt: h.clock.now(), clean: true, adBreaks: i, cleanAdBreaks: i, adSeconds: i * 30 });
    await h.clock.advance(50);
  }
  const el = h.banner();
  assert.ok(el);
  assert.strictEqual(h.storage.rateNudgeSeen, undefined, '4 atlatmada henüz istek yok');
  assert.strictEqual(el.children.length, 0);

  h.status('idle', { endedAfter: 30, adId: 5, endedAt: h.clock.now(), clean: true, adBreaks: 5, cleanAdBreaks: 5, adSeconds: 150 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateNudgeSeen, true, 'gösterildi işaretlenmeli');
  assert.strictEqual(h.storage.rateBannerShows, 1, 'ilk gösterim sayılmalı');
  assert.strictEqual(el.style.pointerEvents, 'auto');
  const txt = el.querySelector('span');
  const link = el.querySelector('a');
  const close = el.querySelector('button');
  assert.strictEqual(txt.textContent, 'bannerEnded');
  assert.strictEqual(link.tagName, 'A');
  assert.strictEqual(link.href, 'https://addons.mozilla.org/addon/ad-skipper-for-twitch/reviews/');
  assert.strictEqual(link.textContent, 'rateCta');
  assert.strictEqual(close.textContent, '×');

  // 15 sn süre dolunca görünmez olmalı ve tıklamaları engellememeli.
  await h.clock.advance(15000);
  assert.strictEqual(el.style.opacity, '0');
  assert.strictEqual(el.style.pointerEvents, 'none');

  // Sonraki temiz atlatmada (6.) tekrar gelmez; normal "bitti" etiketi çıkar.
  h.status('idle', { endedAfter: 30, adId: 6, endedAt: h.clock.now(), clean: true, adBreaks: 6, cleanAdBreaks: 6, adSeconds: 180 });
  await h.clock.advance(50);
  assert.strictEqual(el.children.length, 0);
  assert.strictEqual(el.textContent, 'bannerEnded');
});

test('puan isteği: perde çıkan (clean=false) reklam bitişinde gösterilmez', async () => {
  const h = boot();
  await h.clock.advance(1000);
  h.status('idle', { endedAfter: 30, adId: 11, endedAt: h.clock.now(), clean: false, adBreaks: 7, cleanAdBreaks: 5, adSeconds: 200 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateNudgeSeen, undefined);
  assert.strictEqual(h.banner().children.length, 0);
  assert.strictEqual(h.banner().textContent, 'bannerEnded');
});

test('kilometre taşı: 10. reklam arasından sonra kutlama etiketi gösterilir, aynı bitiş tekrarı tetiklemez', async () => {
  const h = boot();
  await h.clock.advance(1000);
  const st = { endedAfter: 30, adId: 21, endedAt: h.clock.now(), clean: false, adBreaks: 10, cleanAdBreaks: 2, adSeconds: 295 };
  h.status('idle', st);
  await h.clock.advance(50);
  assert.strictEqual(h.banner().textContent, 'bannerMilestone');
  assert.strictEqual(h.banner().style.borderLeft, '4px solid #f5a623');

  h.status('idle', st);
  await h.clock.advance(50);
  assert.strictEqual(h.banner().textContent, 'bannerEnded', 'aynı reklam bitişi kutlamayı tekrar tetiklememeli');
});

test('eski reklam bitişi (15 sn+) puan isteğini veya kutlamayı tetiklemez', async () => {
  const h = boot();
  await h.clock.advance(1000);
  h.status('idle', { endedAfter: 30, adId: 31, endedAt: h.clock.now() - 20000, clean: true, adBreaks: 10, cleanAdBreaks: 5, adSeconds: 300 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateNudgeSeen, undefined);
  assert.strictEqual(h.banner().textContent, 'bannerEnded');
});

test('puan bannerı: süre dolunca rateActionDone yazılmaz, tıklanınca/kapatılınca yazılır', async () => {
  const h = boot();
  await h.clock.advance(1000);
  h.status('idle', { endedAfter: 30, adId: 41, endedAt: h.clock.now(), clean: true, adBreaks: 5, cleanAdBreaks: 5, adSeconds: 150 });
  await h.clock.advance(15500);
  assert.strictEqual(h.storage.rateNudgeSeen, true);
  assert.strictEqual(h.storage.rateBannerShows, 1);
  assert.strictEqual(h.storage.rateActionDone, undefined, 'süre dolunca rateActionDone set edilmemeli');

  // Yeni bir örnekte bağlantıya tıklanınca rateActionDone = true
  const h2 = boot();
  await h2.clock.advance(1000);
  h2.status('idle', { endedAfter: 30, adId: 42, endedAt: h2.clock.now(), clean: true, adBreaks: 5, cleanAdBreaks: 5, adSeconds: 150 });
  await h2.clock.advance(50);
  const link = h2.banner().querySelector('a');
  for (const fn of link.listeners.click || []) fn({ target: link, stopPropagation() {} });
  await h2.clock.advance(10);
  assert.strictEqual(h2.storage.rateActionDone, true, 'linke tıklayınca rateActionDone set edilmeli');

  // Tıklanmışsa 25. perdesiz atlatmada tekrar gösterilmez
  h2.status('idle', { endedAfter: 30, adId: 44, endedAt: h2.clock.now(), clean: true, adBreaks: 25, cleanAdBreaks: 25, adSeconds: 750 });
  await h2.clock.advance(50);
  assert.strictEqual(h2.storage.rateBannerShows, 1, 'rateActionDone sonrası 25. atlatmada tekrar gösterilmemeli');

  // Başka bir örnekte × kapatma düğmesine tıklanınca rateActionDone = true
  const h3 = boot();
  await h3.clock.advance(1000);
  h3.status('idle', { endedAfter: 30, adId: 43, endedAt: h3.clock.now(), clean: true, adBreaks: 5, cleanAdBreaks: 5, adSeconds: 150 });
  await h3.clock.advance(50);
  const close = h3.banner().querySelector('button');
  for (const fn of close.listeners.click || []) fn({ target: close, stopPropagation() {} });
  await h3.clock.advance(10);
  assert.strictEqual(h3.storage.rateActionDone, true, 'kapatma düğmesine tıklayınca rateActionDone set edilmeli');
});

test('puan bannerı: tıklanmadıysa 5, 25 ve 75. perdesiz atlatmada toplam en fazla 3 kez çıkar', async () => {
  const h = boot();
  await h.clock.advance(1000);

  // 5. perdesiz atlatma -> 1. gösterim
  h.status('idle', { endedAfter: 30, adId: 101, endedAt: h.clock.now(), clean: true, adBreaks: 5, cleanAdBreaks: 5, adSeconds: 150 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateBannerShows, 1);
  assert.ok(h.banner().querySelector('a'));

  // 24. perdesiz atlatma -> gösterilmez
  h.status('idle', { endedAfter: 30, adId: 102, endedAt: h.clock.now(), clean: true, adBreaks: 24, cleanAdBreaks: 24, adSeconds: 720 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateBannerShows, 1);
  assert.strictEqual(h.banner().querySelector('a'), null);

  // 25. perdesiz atlatma -> 2. gösterim
  h.status('idle', { endedAfter: 30, adId: 103, endedAt: h.clock.now(), clean: true, adBreaks: 25, cleanAdBreaks: 25, adSeconds: 750 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateBannerShows, 2);
  assert.ok(h.banner().querySelector('a'));

  // 75. perdesiz atlatma -> 3. ve son gösterim
  h.status('idle', { endedAfter: 30, adId: 104, endedAt: h.clock.now(), clean: true, adBreaks: 75, cleanAdBreaks: 75, adSeconds: 2250 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateBannerShows, 3);
  assert.ok(h.banner().querySelector('a'));

  // 100. perdesiz atlatma -> artık hiç çıkmaz
  h.status('idle', { endedAfter: 30, adId: 105, endedAt: h.clock.now(), clean: true, adBreaks: 101, cleanAdBreaks: 101, adSeconds: 3030 });
  await h.clock.advance(50);
  assert.strictEqual(h.storage.rateBannerShows, 3);
  assert.strictEqual(h.banner().querySelector('a'), null);
});
