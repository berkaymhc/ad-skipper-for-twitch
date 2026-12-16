// node --test test/
const test = require('node:test');
const assert = require('node:assert');
const baseCfg = require('../src/config.js');
const M = require('../src/m3u8.js');
const S = require('../src/splice.js');
const { stripAds } = require('./helpers/strip-ads.js');

const cfg = Object.assign({}, baseCfg, { maxLeadSegments: 4, maxWaitLagMs: 4000 });
const T0 = Date.parse('2026-12-13T10:00:00.000Z');
const LIVE_DELTA = 100000;
const DISC = '#EXT-X-DISCONTINUITY';
const iso = (ms) => new Date(ms).toISOString();
const tOf = (s) => T0 + s * 2000; // zaman indeksi s'nin PDT'si

// ---------------------------------------------------------------- üreteçler
// Ana akış (native): h = en yeni sıra numarası. o: { win, variant, fmp4, ads(fn), prefetch, nativeDisc, live }
const isNDisc = (s) => s > 0 && s % 37 === 0;
function nativeText(h, o = {}) {
  const win = o.win || 6;
  const first = h - win + 1;
  const variant = o.variant || 'src';
  const ext = o.fmp4 ? 'm4s' : 'ts';
  const ads = o.ads || null;
  const lines = ['#EXTM3U', `#EXT-X-VERSION:${o.fmp4 ? 6 : 3}`, '#EXT-X-TARGETDURATION:6', `#EXT-X-MEDIA-SEQUENCE:${first}`];
  if (o.nativeDisc) {
    const dsn = Math.floor((first - 1) / 37);
    if (dsn > 0) lines.push(`#EXT-X-DISCONTINUITY-SEQUENCE:${dsn}`);
  }
  if (o.live !== false) lines.push(`#EXT-X-TWITCH-LIVE-SEQUENCE:${first + LIVE_DELTA}`);
  lines.push(`#EXT-X-TWITCH-ELAPSED-SECS:${(first - 3600) * 2 + 4000}.000`);
  for (let s = first; s <= h; s++) {
    const ad = !!(ads && ads(s));
    if (s === first) {
      lines.push(`#EXT-X-DATERANGE:ID="playlist-session-1",CLASS="twitch-session",START-DATE="${iso(T0)}",END-ON-NEXT=YES,X-TV-TWITCH-SESSIONID="1"`);
    }
    if (ad && (s === first || !ads(s - 1))) {
      lines.push(`#EXT-X-DATERANGE:ID="stitched-ad-${s}",CLASS="twitch-stitched-ad",START-DATE="${iso(tOf(s))}",DURATION=30.000,X-TV-TWITCH-AD-ROLL-TYPE="MIDROLL"`);
    }
    if (o.nativeDisc && isNDisc(s)) lines.push(DISC);
    if (o.fmp4 && s === first) lines.push('#EXT-X-MAP:URI="https://n/init.mp4"');
    lines.push(`#EXT-X-PROGRAM-DATE-TIME:${iso(tOf(s))}`);
    lines.push(`#EXTINF:2.000,${ad ? 'Amazon|1' : 'live'}`);
    lines.push(ad ? `https://c/ad/${s}.${ext}` : `https://n/${variant}/${s}.${ext}`);
  }
  const pf = o.prefetch === undefined ? 2 : o.prefetch;
  for (let i = 1; i <= pf; i++) lines.push(`#EXT-X-TWITCH-PREFETCH:https://n/${variant}/${h + i}.${ext}`);
  return lines.join('\n') + '\n';
}

// Yedek akış: b = en yeni yedek sıra numarası; zaman indeksi s = b - bOff.
function backupText(b, o = {}) {
  const win = o.win || 8;
  const first = b - win + 1;
  const bOff = o.bOff === undefined ? 50000 : o.bOff;
  const variant = o.variant || 'src';
  const ext = o.fmp4 ? 'm4s' : 'ts';
  const id = o.id || 'x';
  const lines = ['#EXTM3U', `#EXT-X-VERSION:${o.fmp4 ? 6 : 3}`, `#EXT-X-TARGETDURATION:${o.td || 6}`, `#EXT-X-MEDIA-SEQUENCE:${first}`];
  if (o.dsn) lines.push(`#EXT-X-DISCONTINUITY-SEQUENCE:${o.dsn}`);
  lines.push(`#EXT-X-TWITCH-LIVE-SEQUENCE:${first + 777}`);
  lines.push(`#EXT-X-TWITCH-ELAPSED-SECS:${first - bOff}.000`);
  lines.push('#EXT-X-TWITCH-INFO:NODE="backup-edge"');
  for (let q = first; q <= b; q++) {
    if (o.fmp4 && q === first) lines.push(`#EXT-X-MAP:URI="https://b/${id}/init.mp4"`);
    lines.push(`#EXT-X-PROGRAM-DATE-TIME:${iso(tOf(q - bOff))}`);
    lines.push('#EXTINF:2.000,live');
    lines.push(`https://b/${id}/${variant}/${q}.${ext}`);
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------- değişmez denetçisi (I1–I10)
const hasDisc = (seg) => seg.tags.includes(DISC);
const hasMap = (seg) => seg.tags.some((t) => t.startsWith('#EXT-X-MAP'));
const isPrefetch = (t) => t.startsWith('#EXT-X-TWITCH-PREFETCH');
function headerNum(P, prefix) {
  const h = P.header.find((x) => x.startsWith(prefix));
  return h ? parseFloat(h.slice(prefix.length)) : NaN;
}
function adTagCount(P) {
  const all = P.header.concat(P.trailing);
  for (const s of P.segments) for (const t of s.tags) all.push(t);
  return all.filter((l) => M.lineIsAdTag(l, cfg)).length;
}

class Checker {
  constructor(tl) {
    this.tl = tl;
    this.prevAdv = -1;
    this.uri = new Map();
    this.disc = new Map();
    this.dsn = new Map();
    this.firstV = new Map();
    this.td = new Map();
    this.ver = 0;
    this.elapsed = -Infinity;
    this.lastText = new Map();
    this.liveDelta = null;
    this.switches = 0;
    this.emitted = 0;
  }

  step(r, ctx) {
    const { variant } = ctx;
    const tl = this.tl;
    assert.ok(tl.dsnAt.size <= 256, 'dsnAt budanmalı');
    assert.ok(tl.disc.size <= 256, 'disc budanmalı');
    assert.ok(tl.version >= 3);
    if (tl.liveDelta !== null) {
      if (this.liveDelta === null) this.liveDelta = tl.liveDelta;
      assert.strictEqual(tl.liveDelta, this.liveDelta, 'I10: liveDelta sabit');
    }
    if (r.pending) {
      const prev = this.lastText.get(variant);
      if (prev) assert.strictEqual(r.text, prev, 'bekleme önceki metni tekrarlar');
      return;
    }
    const passthrough = r.text === null;
    const P = passthrough ? ctx.srcParsed : M.parseMedia(r.text);
    const n = P.segments.length;
    assert.ok(n > 0);
    const m0 = P.mediaSequence;
    assert.strictEqual(r.firstV, m0);
    assert.strictEqual(r.lastV, m0 + n - 1);
    this.emitted++;

    // I1
    const fv = this.firstV.has(variant) ? this.firstV.get(variant) : -1;
    assert.ok(m0 >= fv, `I1: firstV geri gitti ${m0} < ${fv}`);
    this.firstV.set(variant, Math.max(fv, m0));

    // I2 + I3 + I4
    let cnt = 0;
    for (let i = 0; i < n; i++) {
      const seg = P.segments[i];
      const v = m0 + i;
      const d = hasDisc(seg);
      if (d) cnt++;
      const dsn = P.discontinuitySequence + cnt;
      const k = variant + '|' + v;
      if (this.uri.has(k)) assert.strictEqual(this.uri.get(k), seg.uri, `I2: ${k} adresi değişti`);
      this.uri.set(k, seg.uri);
      if (this.disc.has(v)) assert.strictEqual(this.disc.get(v), d, `I3: v=${v} DISCONTINUITY tutarsız`);
      this.disc.set(v, d);
      if (this.dsn.has(v)) assert.strictEqual(this.dsn.get(v), dsn, `I4: v=${v} dsn tutarsız`);
      this.dsn.set(v, dsn);
      if (this.dsn.has(v - 1)) assert.strictEqual(dsn - this.dsn.get(v - 1), d ? 1 : 0, `I3: v=${v} dsn farkı`);
      if (this.dsn.has(v + 1)) assert.strictEqual(this.dsn.get(v + 1) - dsn, this.disc.get(v + 1) ? 1 : 0, `I3: v=${v + 1} dsn farkı`);
    }

    const fm = P.segments.some((s) => hasMap(s) || /\.(mp4|m4s)(\?|$)/i.test(s.uri));
    // I5 + I7
    if (r.switched) {
      this.switches++;
      assert.strictEqual(m0, this.prevAdv + 1, `I7: yeni epoch ${m0} != ${this.prevAdv + 1}`);
      assert.ok(hasDisc(P.segments[0]), 'I5: geçişte DISCONTINUITY');
      if (fm) {
        const t = P.segments[0].tags;
        const di = t.indexOf(DISC);
        assert.ok(t[di + 1] && t[di + 1].startsWith('#EXT-X-MAP'), 'I5: MAP DISCONTINUITY’yi izler');
      }
    }
    // I6
    if (fm && !passthrough) assert.ok(hasMap(P.segments[0]), 'I6: ilk segment MAP taşır\n' + (r.text || '(passthrough)') + JSON.stringify({ sw: r.switched, id: r.epoch }));

    // I8
    const pre = P.trailing.filter(isPrefetch).length;
    if (pre > 0) {
      assert.ok(r.identity, 'I8: yalnız identity epoch');
      assert.ok(ctx.allowPrefetch, 'I8: allowPrefetch kapalı');
      assert.strictEqual(adTagCount(P), 0, 'I8: reklam etiketliyken prefetch yok');
    }
    assert.strictEqual(r.prefetch, pre, 'prefetch sayısı');

    if (!passthrough) {
      // I9
      const td = headerNum(P, '#EXT-X-TARGETDURATION:');
      if (this.td.has(variant)) assert.strictEqual(td, this.td.get(variant), 'I9: TARGETDURATION sabit');
      this.td.set(variant, td);
      const ver = headerNum(P, '#EXT-X-VERSION:');
      assert.ok(ver >= this.ver, 'I9: sürüm azalmaz');
      this.ver = ver;
      if (P.segments.some(hasMap)) assert.ok(ver >= 6, 'I9: MAP için sürüm >= 6');
      assert.ok(tl.version >= ver);
    }
    // I10
    const ls = headerNum(P, '#EXT-X-TWITCH-LIVE-SEQUENCE:');
    if (!passthrough && tl.liveDelta !== null) assert.ok(!isNaN(ls), 'LIVE-SEQUENCE yazılmalı');
    if (!isNaN(ls) && tl.liveDelta !== null) assert.strictEqual(ls - m0, tl.liveDelta, 'I10');
    // ELAPSED monoton
    const el = headerNum(P, '#EXT-X-TWITCH-ELAPSED-SECS:');
    if (!isNaN(el)) {
      assert.ok(el >= this.elapsed - 1e-6, `ELAPSED geri gitti ${el} < ${this.elapsed}`);
      this.elapsed = Math.max(this.elapsed, el);
    }

    this.prevAdv = Math.max(this.prevAdv, m0 + n - 1 + pre);
    this.lastText.set(variant, r.text);
  }
}

function mkRun() {
  const tl = S.createTimeline();
  const vos = new Map();
  const chk = new Checker(tl);
  const run = {
    tl,
    chk,
    vos,
    nowMs: 1e9,
    step(kind, key, variant, text, o = {}) {
      if (!vos.has(variant)) vos.set(variant, S.createVariantOut());
      const parsed = M.parseMedia(text);
      const nativeParsed = o.native ? M.parseMedia(o.native) : undefined;
      run.nowMs = o.nowMs === undefined ? run.nowMs + 1000 : o.nowMs;
      const r = S.spliceStep(tl, vos.get(variant), { kind, key, variantKey: variant }, parsed, cfg, {
        allowPrefetch: !!o.prefetch,
        nowMs: run.nowMs,
        nativeParsed,
        removeAdTags: !!o.strip,
      });
      chk.step(r, { variant, srcParsed: parsed, allowPrefetch: !!o.prefetch });
      r.P = r.text === null ? parsed : M.parseMedia(r.text);
      const expected = r.lastV >= 0 && r.firstV >= 0 ? r.lastV - r.firstV + 1 : 0;
      assert.strictEqual(r.segmentCount, expected, 'segmentCount lastV-firstV+1 olmalı');
      return r;
    },
  };
  return run;
}
const uris = (P) => P.segments.map((s) => s.uri);

// ---------------------------------------------------------------- yardımcılar
test('yardımcılar: nominalDuration / effectiveMap / containerOf', () => {
  const p = M.parseMedia(nativeText(3630, { fmp4: true }));
  assert.strictEqual(S.nominalDuration(p), 2);
  assert.strictEqual(S.nominalDuration(M.parseMedia('#EXTM3U\n#EXT-X-TARGETDURATION:5\n')), 5);
  assert.strictEqual(S.nominalDuration(M.parseMedia('#EXTM3U\n')), 2);
  const mixed = M.parseMedia('#EXTM3U\n#EXTINF:2.000,live\na.ts\n#EXTINF:4.000,live\nb.ts\n#EXTINF:9.000,Amazon|1\nc.ts\n#EXTINF:6.000,live\nd.ts\n');
  assert.strictEqual(S.nominalDuration(mixed), 4); // reklam sayılmaz; ortanca
  assert.strictEqual(S.effectiveMap(p, 0), '#EXT-X-MAP:URI="https://n/init.mp4"');
  assert.strictEqual(S.effectiveMap(p, 4), '#EXT-X-MAP:URI="https://n/init.mp4"');
  assert.strictEqual(S.effectiveMap(M.parseMedia(nativeText(3630)), 3), null);
  assert.strictEqual(S.containerOf(p), 'fmp4');
  assert.strictEqual(S.containerOf(M.parseMedia(nativeText(3630))), 'ts');
  assert.strictEqual(S.containerOf(M.parseMedia('#EXTM3U\n#EXTINF:2,\nhttps://x/seg?a=1\n')), 'unknown');
  assert.strictEqual(S.containerOf(M.parseMedia('#EXTM3U\n#EXTINF:2,\nhttps://x/a.m4s?x=1\n')), 'fmp4');
  const tl = S.createTimeline();
  assert.strictEqual(tl.epoch, null);
  assert.strictEqual(tl.version, 3);
  assert.strictEqual(tl.liveDelta, null);
  assert.deepStrictEqual(S.createVariantOut(), { firstV: -1, lastV: -1, td: 0, lastText: null, lastAt: 0 });
});

// ---------------------------------------------------------------- SP1
test('SP1: identity modu — olduğu gibi iletilir, prefetch sayılır, reklam etiketi/prefetch gerekirse temizlenir', () => {
  const run = mkRun();
  for (let h = 3630; h <= 3640; h++) {
    const r = run.step('native', 'idle', 'v720', nativeText(h), { prefetch: true });
    assert.strictEqual(r.text, null);
    assert.strictEqual(r.switched, false);
    assert.strictEqual(r.firstV, h - 5);
    assert.strictEqual(r.lastV, h);
    assert.strictEqual(run.tl.lastV, h);
    assert.strictEqual(run.tl.lastAdvV, h + 2); // 2 prefetch
  }
  assert.strictEqual(run.tl.disc.size, 0);
  assert.strictEqual(run.tl.liveDelta, LIVE_DELTA);
  assert.ok(!isNaN(run.tl.lastAdvEndPdt));
  assert.strictEqual(run.tl.lastAdvEndPdt, tOf(3640) + 2000 + 2 * 2000);

  // allowPrefetch kapalı → prefetch satırları atılır, segmentler aynı.
  const r2 = run.step('native', 'idle', 'v720', nativeText(3641), { prefetch: false });
  assert.ok(r2.text);
  assert.ok(!r2.text.includes('PREFETCH'));
  assert.strictEqual(r2.P.segments.length, 6);
  assert.strictEqual(r2.P.mediaSequence, 3636);
  assert.ok(!r2.text.includes('DISCONTINUITY-SEQUENCE')); // orijinalde yoktu, disc boş
  assert.strictEqual(run.tl.lastAdvV, 3642); // önceki prefetch'te duyurulan numara geri alınmaz

  // Reklam etiketi var: removeAdTags açıksa temizlenir; prefetch yazılmaz (I8).
  const ads = (s) => s >= 3643;
  const r3 = run.step('native', 'idle', 'v720', nativeText(3644, { ads }), { prefetch: true, strip: true });
  assert.ok(r3.text);
  assert.ok(!r3.text.includes('stitched-ad'));
  assert.ok(!r3.text.includes('PREFETCH'));
  assert.ok(r3.text.includes('twitch-session')); // reklam dışı dateranges kalır
  assert.strictEqual(r3.P.segments.length, 6);
  // removeAdTags kapalı + reklam etiketi var: etiketler kalır ama prefetch yazılmaz (I8).
  const r4 = run.step('native', 'idle', 'v720', nativeText(3645, { ads }), { prefetch: true });
  assert.ok(r4.text);
  assert.ok(r4.text.includes('stitched-ad'));
  assert.ok(!r4.text.includes('PREFETCH'));
  assert.strictEqual(r4.P.segments.length, 6);
  assert.strictEqual(r4.switched, false);
  // Reklam yok + prefetch açık: hiç dokunma.
  const r5 = run.step('native', 'idle', 'v720', nativeText(3651), { prefetch: true });
  assert.strictEqual(r5.text, null);
});

// ---------------------------------------------------------------- SP2
test('SP2: gerçek fps_shaka yeniden oynatma 3630 -> backup -> hide 3637 -> idle 3650', () => {
  const run = mkRun();
  const ads = (s) => s >= 3635 && s < 3647;
  const log = [];
  const rec = (r, tag) => log.push({ tag, firstV: r.firstV, lastV: r.lastV, sw: r.switched });
  for (let h = 3630; h <= 3634; h++) rec(run.step('native', 'idle', 'v720', nativeText(h, { ads }), { prefetch: true }), 'idle');
  assert.strictEqual(run.tl.lastAdvV, 3636);
  // Reklam başladı: yedek akış (zaman indeksi h'ye hizalı).
  const prevAdv = run.tl.lastAdvV;
  for (let h = 3635; h <= 3639; h++) {
    const r = run.step('backup', 'bk1', 'v720', backupText(h + 50000, { id: 's1' }), { prefetch: true, native: nativeText(h, { ads }) });
    rec(r, 'backup');
    assert.strictEqual(r.pending, false);
    assert.strictEqual(r.switched, h === 3635);
    assert.ok(!r.text.includes('PREFETCH'));
    assert.ok(!r.text.includes('stitched-ad'));
    if (h === 3635) {
      assert.strictEqual(r.firstV, prevAdv + 1); // 3637: prefetch ile duyurulanlar tekrar kullanılmaz
      assert.strictEqual(r.P.segments.length, 1);
      assert.ok(r.P.segments[0].tags.includes(DISC));
    }
  }
  const bkLast = run.tl.lastAdvV;
  assert.strictEqual(bkLast, 3637 + 4);
  // Ana akıştaki reklamlı segmentler atılarak (hide) sürdür.
  for (let h = 3640; h <= 3649; h++) {
    const nat = M.parseMedia(nativeText(h, { ads }));
    const stripped = stripAds(nat, cfg).text;
    const r = run.step('native', 'hide', 'v720', stripped, { prefetch: false });
    rec(r, 'hide');
    if (r.pending) continue;
    assert.ok(!r.text.includes('stitched-ad'));
    if (r.switched) assert.ok(r.firstV >= bkLast + 1);
  }
  const hideLast = run.tl.lastAdvV;
  // Reklam bitti: normal akış.
  for (let h = 3650; h <= 3656; h++) {
    const r = run.step('native', 'idle', 'v720', nativeText(h, { ads }), { prefetch: true });
    rec(r, 'idle');
    if (h === 3650) {
      assert.strictEqual(r.switched, true);
      assert.ok(r.firstV >= hideLast + 1);
      assert.strictEqual(r.P.segments[0].tags[0], DISC);
    }
    assert.ok(r.text, 'non-identity (disc dolu) → metin üretilir');
  }
  const last = run.step('native', 'idle', 'v720', nativeText(3657, { ads }), { prefetch: true });
  assert.strictEqual(last.identity, true);
  assert.strictEqual(last.prefetch, 2);
  assert.ok(last.text.includes('#EXT-X-TWITCH-PREFETCH'));
  assert.ok(!last.switched);
  // vSeq hiç geri gitmedi, geçişler sırasıyla backup, hide, idle
  const sw = log.filter((x) => x.sw).map((x) => x.tag);
  assert.deepStrictEqual(sw, ['backup', 'hide', 'idle']);
  for (let i = 1; i < log.length; i++) assert.ok(log[i].lastV >= log[i - 1].lastV);
});

// ---------------------------------------------------------------- SP3
test('SP3: backup -> idle (ilk kaynak yedek; sonra ana akış)', () => {
  const run = mkRun();
  for (let h = 3600; h <= 3603; h++) {
    const r = run.step('backup', 'bk1', 'v720', backupText(h + 50000, { id: 's1' }), { native: nativeText(h) });
    assert.strictEqual(r.switched, false); // ilk epoch: DISCONTINUITY yok
    assert.strictEqual(r.identity, false);
  }
  assert.strictEqual(run.tl.disc.size, 0);
  assert.strictEqual(run.tl.liveDelta, LIVE_DELTA); // yalnız native'den
  const lastBk = run.tl.lastAdvV;
  let r;
  for (let h = 3604; h <= 3608; h++) r = run.step('native', 'idle', 'v720', nativeText(h), { prefetch: true });
  assert.strictEqual(run.tl.epoch.kind, 'native');
  assert.ok(run.tl.disc.size === 1);
  assert.ok(run.tl.disc.has(lastBk + 1));
  assert.ok(r.text.includes('#EXT-X-TWITCH-PREFETCH')); // native epoch'ta prefetch serbest
  assert.strictEqual(r.P.mediaSequence + 0, run.vos.get('v720').firstV);
});

// ---------------------------------------------------------------- SP4
test('SP4: hide -> backup', () => {
  const run = mkRun();
  const ads = (s) => s >= 3612;
  const strip = (h) => stripAds(M.parseMedia(nativeText(h, { ads })), cfg).text;
  for (let h = 3610; h <= 3613; h++) run.step('native', 'hide', 'v720', strip(h), { prefetch: true });
  const adv = run.tl.lastAdvV;
  const r = run.step('backup', 'bk1', 'v720', backupText(3614 + 50000, { id: 's2' }), { native: nativeText(3614, { ads }) });
  assert.strictEqual(r.switched, true);
  assert.strictEqual(r.firstV, adv + 1);
  assert.ok(r.P.segments[0].tags[0] === DISC);
  const r2 = run.step('backup', 'bk1', 'v720', backupText(3615 + 50000, { id: 's2' }), { native: nativeText(3615, { ads }) });
  assert.strictEqual(r2.switched, false);
  assert.strictEqual(r2.P.segments.length, 2);
  assert.strictEqual(r2.P.segments[0].uri, r.P.segments[0].uri); // I2: eşleme sabit
});

// ---------------------------------------------------------------- SP5
test('SP5: kaynak geride — bekle (pending), sonra geç', () => {
  const run = mkRun();
  for (let h = 3630; h <= 3633; h++) run.step('native', 'idle', 'v720', nativeText(h), { prefetch: false });
  const base = run.nowMs;
  // Bu noktada lastAdvEndPdt = tOf(3634); cut = tOf(3634) - 1000. Yedek zaman indeksi 3632 → bitiş tOf(3633), cut'ın 3000 ms gerisi.
  const r1 = run.step('backup', 'bk1', 'v720', backupText(3632 + 50000, { id: 's1' }), { nowMs: base + 1000 });
  assert.strictEqual(r1.pending, true);
  assert.strictEqual(r1.switched, false);
  assert.ok(r1.text && r1.text === run.vos.get('v720').lastText);
  assert.strictEqual(run.tl.epoch.key, 'idle');
  const before = run.tl.lastAdvV;
  const r2 = run.step('backup', 'bk1', 'v720', backupText(3632 + 50000, { id: 's1' }), { nowMs: base + 3000 });
  assert.strictEqual(r2.pending, true);
  assert.strictEqual(r2.text, r1.text);
  assert.strictEqual(run.tl.lastAdvV, before);
  // 2*D*1000 = 4000 ms aşıldı → en yeni segmentten geç.
  const r3 = run.step('backup', 'bk1', 'v720', backupText(3632 + 50000, { id: 's1' }), { nowMs: base + 5500 });
  assert.strictEqual(r3.pending, false);
  assert.strictEqual(r3.switched, true);
  assert.strictEqual(r3.P.segments.length, 1);
  assert.strictEqual(r3.P.segments[0].uri, 'https://b/s1/src/' + (3632 + 50000) + '.ts');

  // Çok geride (> maxWaitLagMs): hiç beklemeden en yeni segment.
  const run2 = mkRun();
  for (let h = 3630; h <= 3633; h++) run2.step('native', 'idle', 'v720', nativeText(h), { prefetch: false });
  const r4 = run2.step('backup', 'bk1', 'v720', backupText(3625 + 50000, { id: 's1' }));
  assert.strictEqual(r4.pending, false);
  assert.strictEqual(r4.switched, true);
  assert.strictEqual(r4.P.segments.length, 1);
  assert.strictEqual(r4.firstV, run2.tl.lastAdvV);
});

// ---------------------------------------------------------------- SP6
test('SP6: kaynak ileride — en fazla maxLeadSegments geriden başla', () => {
  const run = mkRun();
  for (let h = 3630; h <= 3633; h++) run.step('native', 'idle', 'v720', nativeText(h), { prefetch: false });
  // Yedek 8 segmentlik pencere, zaman indeksi 3626..3633'ün ötesinde: 3634..3641 (kaynak ileride).
  // Zaman çizelgesine devam eden ilk segment = 3634 (indeks 0) → son (3641) ile 7 fark > 4 → k = 7-4 = 3.
  const r = run.step('backup', 'bk1', 'v720', backupText(3641 + 50000, { id: 's1' }));
  assert.strictEqual(r.switched, true);
  assert.strictEqual(r.P.segments.length, 5);
  assert.strictEqual(r.P.segments[0].uri, 'https://b/s1/src/' + (3637 + 50000) + '.ts');
  assert.strictEqual(r.P.segments[4].uri, 'https://b/s1/src/' + (3641 + 50000) + '.ts');
  assert.strictEqual(r.firstV, 3634);
  assert.strictEqual(r.lastV, 3638);
});

// ---------------------------------------------------------------- SP7
test('SP7: TS ↔ fMP4 — MAP, VERSION >= 6, ilk segment MAP taşır', () => {
  const run = mkRun();
  for (let h = 3630; h <= 3633; h++) run.step('native', 'idle', 'v720', nativeText(h), { prefetch: false });
  assert.ok(run.tl.version >= 3);
  const r = run.step('backup', 'bk1', 'v720', backupText(3634 + 50000, { id: 'f1', fmp4: true }));
  assert.strictEqual(r.switched, true);
  const tags = r.P.segments[0].tags;
  assert.strictEqual(tags[0], DISC);
  assert.strictEqual(tags[1], '#EXT-X-MAP:URI="https://b/f1/init.mp4"');
  assert.ok(headerNum(r.P, '#EXT-X-VERSION:') >= 6);
  assert.ok(run.tl.version >= 6);
  // Aynı epoch'ta ikinci varyant: kendi penceresi epoch başlangıcının gerisinde başlar; MAP yine ilk segmentte.
  for (let h = 3635; h <= 3637; h++) run.step('backup', 'bk1', 'v720', backupText(h + 50000, { id: 'f1', fmp4: true }));
  const rb = run.step('backup', 'bk1', 'v480', backupText(3637 + 50000, { id: 'f1', fmp4: true, variant: 'v480' }));
  assert.ok(hasMap(rb.P.segments[0]));
  assert.ok(rb.P.segments[0].tags.includes(DISC));
  assert.strictEqual(rb.P.mediaSequence, run.tl.epoch.startV);
  // Aynı epoch'ta MAP'siz gelen bir yoklama: son görülen MAP ilk segmente taşınır.
  const noMap = backupText(3638 + 50000, { id: 'f1', fmp4: true }).replace(/#EXT-X-MAP[^\n]*\n/, '');
  const rnm = run.step('backup', 'bk1', 'v720', noMap);
  assert.strictEqual(rnm.switched, false);
  assert.ok(rnm.P.segments[0].tags.includes('#EXT-X-MAP:URI="https://b/f1/init.mp4"'));
  // fMP4 → TS: MAP yok, sürüm düşmez.
  const rt = run.step('native', 'idle', 'v720', nativeText(3638), { prefetch: true });
  assert.strictEqual(rt.switched, true);
  assert.ok(!rt.P.segments.some(hasMap));
  assert.ok(headerNum(rt.P, '#EXT-X-VERSION:') >= 6);
  // TS → fMP4 (native fMP4): disc + MAP
  const rf = run.step('native', 'idle-f', 'v720', nativeText(3640, { fmp4: true }), { prefetch: true });
  assert.strictEqual(rf.switched, true);
  assert.strictEqual(rf.P.segments[0].tags[0], DISC);
  assert.ok(rf.P.segments[0].tags[1].startsWith('#EXT-X-MAP'));
});

// ---------------------------------------------------------------- SP8
const REAL_PREROLL = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:5
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-TWITCH-LIVE-SEQUENCE:0
#EXT-X-TWITCH-ELAPSED-SECS:4814.000
#EXT-X-DATERANGE:ID="playlist-session-1",CLASS="twitch-session",START-DATE="2026-12-12T21:29:32.494Z",END-ON-NEXT=YES,X-TV-TWITCH-SESSIONID="1"
#EXT-X-DATERANGE:ID="stitched-ad-1-15",CLASS="twitch-stitched-ad",START-DATE="2026-12-12T21:29:27.347Z",DURATION=15.235,X-TV-TWITCH-AD-ROLL-TYPE="PREROLL",X-TV-TWITCH-AD-RADS-TOKEN="x"
#EXT-X-DATERANGE:ID="source-1",CLASS="twitch-stream-source",START-DATE="2026-12-12T21:29:27.347Z",END-ON-NEXT=YES,X-TV-TWITCH-STREAM-SOURCE="Amazon|1"
#EXT-X-DATERANGE:ID="trigger-1",CLASS="twitch-trigger",START-DATE="2026-12-12T21:29:27.347Z",END-ON-NEXT=YES,X-TV-TWITCH-TRIGGER-URL="https://t"
#EXT-X-DISCONTINUITY
#EXT-X-MAP:URI="https://c/ad-init.mp4"
#EXT-X-PROGRAM-DATE-TIME:2026-12-12T21:29:27.347Z
#EXTINF:2.000,Amazon|1
https://c/ad1.mp4
#EXT-X-PROGRAM-DATE-TIME:2026-12-12T21:29:29.347Z
#EXTINF:2.000,Amazon|1
https://c/ad2.mp4
#EXT-X-DISCONTINUITY
#EXT-X-MAP:URI="https://c/live-init.mp4"
#EXT-X-PROGRAM-DATE-TIME:2026-12-12T21:29:31.347Z
#EXTINF:2.000,live
https://c/live3.mp4
#EXT-X-PROGRAM-DATE-TIME:2026-12-12T21:29:33.347Z
#EXTINF:2.000,live
https://c/live4.mp4
`;

test('SP8: REAL_PREROLL — identity dışı epoch\'ta MAP, kaynağın kendi DISCONTINUITY\'si ve reklam dışı dateranges korunur', () => {
  const run = mkRun();
  const stripped = stripAds(M.parseMedia(REAL_PREROLL), cfg).text;
  // Yedek (identity dışı) olarak ilk epoch.
  const r = run.step('backup', 'pre', 'v720', stripped, { nowMs: 1e9 });
  assert.strictEqual(r.switched, false);
  assert.strictEqual(r.identity, false);
  const P = r.P;
  assert.strictEqual(P.segments.length, 2);
  assert.ok(!r.text.includes('stitched-ad'));
  for (const id of ['playlist-session-1', 'source-1', 'trigger-1']) assert.ok(r.text.includes(`ID="${id}"`), id);
  // Kaynaktaki DISCONTINUITY (ilk kalan segmentte) ve MAP birlikte, sırayla korunur.
  const tags = P.segments[0].tags;
  const di = tags.indexOf(DISC);
  assert.ok(di >= 0);
  assert.strictEqual(tags[di + 1], '#EXT-X-MAP:URI="https://c/live-init.mp4"');
  assert.ok(P.segments[0].tags.some((t) => t.startsWith('#EXT-X-DATERANGE') && t.includes('twitch-stream-source')));
  assert.ok(!hasMap(P.segments[1])); // MAP yalnız ilk segmentte (geçerli MAP)
  assert.ok(headerNum(P, '#EXT-X-VERSION:') >= 6);
  assert.strictEqual(P.discontinuitySequence, 0);
  assert.ok(r.text.includes('#EXT-X-DISCONTINUITY-SEQUENCE:0')); // identity dışında her zaman yazılır
  assert.strictEqual(run.tl.disc.size, 1);
  assert.strictEqual(run.tl.dsnAt.get(P.mediaSequence), 1);
  // Aynı oturumun sonraki yoklaması: ilk segmentin DISCONTINUITY'si hâlâ aynı yerde.
  const again = run.step('backup', 'pre', 'v720', stripped, { nowMs: 1e9 + 2000 });
  assert.strictEqual(again.text, r.text);
});

// ---------------------------------------------------------------- SP9
test('SP9: kaynak sıfırlanması — yeni epoch, DISCONTINUITY, numara geri gitmez', () => {
  const run = mkRun();
  for (let h = 3600; h <= 3606; h++) run.step('backup', 'bk1', 'v720', backupText(h + 50000, { id: 's1' }));
  const adv = run.tl.lastAdvV;
  const idBefore = run.tl.epoch.id;
  // Aynı anahtar, numaralandırma çok geriye düştü (yeni oturum).
  const r = run.step('backup', 'bk1', 'v720', backupText(3607 + 100, { bOff: 100 - 0, id: 's1b' }));
  assert.strictEqual(r.switched, true);
  assert.strictEqual(r.firstV, adv + 1);
  assert.strictEqual(run.tl.epoch.id, idBefore + 1);
  assert.ok(run.tl.disc.has(adv + 1));
  // Aynı numara başka adrese bağlandı (I2) → sıfırlanma.
  const adv2 = run.tl.lastAdvV;
  const same = backupText(3608 + 100, { bOff: 100, id: 's1b' });
  run.step('backup', 'bk1', 'v720', same);
  const changed = same.replace(/s1b/g, 's1c');
  const r2 = run.step('backup', 'bk1', 'v720', changed);
  assert.strictEqual(r2.switched, true);
  assert.ok(r2.firstV > adv2);
  // 1–2 numaralık bayat yanıt sıfırlanma değildir: önceki metin tekrarlanır.
  const prev = run.vos.get('v720').lastText;
  const r3 = run.step('backup', 'bk1', 'v720', backupText(3607 + 100, { bOff: 100, id: 's1c' }));
  assert.strictEqual(r3.switched, false);
  assert.strictEqual(r3.text, prev);
});

// ---------------------------------------------------------------- SP10
test('SP10: ABR varyant değişimi — aynı epoch, ortak DISCONTINUITY/dsn, varyant başına eşleme', () => {
  const run = mkRun();
  for (let h = 3630; h <= 3633; h++) run.step('native', 'idle', 'v1080', nativeText(h, { variant: 'v1080' }), { prefetch: true });
  const ra = run.step('backup', 'bk1', 'v1080', backupText(3634 + 50000, { id: 's1', variant: 'v1080' }));
  assert.strictEqual(ra.switched, true);
  for (let h = 3635; h <= 3637; h++) run.step('backup', 'bk1', 'v1080', backupText(h + 50000, { id: 's1', variant: 'v1080' }));
  // Oynatıcı 480p'ye geçti: yeni varyant epoch'u değiştirmez.
  const epochBefore = run.tl.epoch.id;
  const rb = run.step('backup', 'bk1', 'v480', backupText(3637 + 50000, { id: 's1', variant: 'v480' }));
  assert.strictEqual(rb.switched, false);
  assert.strictEqual(run.tl.epoch.id, epochBefore);
  assert.strictEqual(rb.P.mediaSequence, ra.firstV);
  assert.ok(rb.P.segments[0].tags.includes(DISC)); // ortak tl.disc
  assert.ok(rb.P.segments[0].uri.includes('/v480/'));
  assert.strictEqual(rb.P.segments.length, 4);
  // Geri 1080p'ye: pencere kaldığı yerden sürer.
  const rc = run.step('backup', 'bk1', 'v1080', backupText(3638 + 50000, { id: 's1', variant: 'v1080' }));
  assert.ok(rc.P.mediaSequence >= ra.firstV);
  assert.strictEqual(rc.lastV, rb.lastV + 1);
});

// ---------------------------------------------------------------- SP11
test('SP11: LIVE-SEQUENCE sabit fark, ELAPSED-SECS monoton, TARGETDURATION varyant başına sabit', () => {
  const run = mkRun();
  const nat = (h) => nativeText(h);
  for (let h = 3630; h <= 3633; h++) run.step('native', 'idle', 'v720', nat(h), { prefetch: false });
  assert.strictEqual(run.tl.liveDelta, LIVE_DELTA);
  const rs = [];
  for (let h = 3634; h <= 3638; h++) rs.push(run.step('backup', 'bk1', 'v720', backupText(h + 50000, { id: 's1', td: 4 }), { native: nat(h) }));
  for (const r of rs) {
    assert.strictEqual(headerNum(r.P, '#EXT-X-TWITCH-LIVE-SEQUENCE:') - r.P.mediaSequence, LIVE_DELTA); // yedeğin kendi +777'si değil
    assert.strictEqual(headerNum(r.P, '#EXT-X-TARGETDURATION:'), 6); // vo için ilk görülen
    assert.ok(!r.text.includes('backup-edge') === false); // reklam dışı başlık satırları korunur
  }
  for (let i = 1; i < rs.length; i++) {
    assert.ok(headerNum(rs[i].P, '#EXT-X-TWITCH-ELAPSED-SECS:') >= headerNum(rs[i - 1].P, '#EXT-X-TWITCH-ELAPSED-SECS:'));
  }
  // Yeni varyant (vo) kendi ilk TARGETDURATION'ını sabitler (yedek 4).
  const rv = run.step('backup', 'bk1', 'v480', backupText(3638 + 50000, { id: 's1', td: 4, variant: 'v480' }));
  assert.strictEqual(headerNum(rv.P, '#EXT-X-TARGETDURATION:'), 4);
  const rv2 = run.step('backup', 'bk1', 'v480', backupText(3639 + 50000, { id: 's1', td: 7, variant: 'v480' }));
  assert.strictEqual(headerNum(rv2.P, '#EXT-X-TARGETDURATION:'), 4);
  // Native'in elapsed değeri geriye gitse bile çıktı geri gitmez.
  const back = nat(3640).replace(/ELAPSED-SECS:[\d.]+/, 'ELAPSED-SECS:1.000');
  const re = run.step('backup', 'bk1', 'v720', backupText(3640 + 50000, { id: 's1' }), { native: back });
  assert.ok(headerNum(re.P, '#EXT-X-TWITCH-ELAPSED-SECS:') >= headerNum(rs[rs.length - 1].P, '#EXT-X-TWITCH-ELAPSED-SECS:'));
});

// ---------------------------------------------------------------- SP12 (fuzz)
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fuzz(seed, steps) {
  const rnd = mulberry32(seed);
  const run = mkRun();
  const variants = ['v1080', 'v720', 'v480'];
  let variant = 'v720';
  let mode = 'idle';
  let h = 3600;
  let sess = 1;
  let bOff = 50000;
  let bFmp4 = false;
  let lag = 0;
  let nativeFmp4 = false;
  let adStart = -1;
  let adLen = 0;
  const lastTexts = new Map();
  const stats = { switched: 0, pending: 0, stale: 0, passthrough: 0, empty: 0, prefetch: 0, rewritten: 0, fmp4: 0 };
  for (let i = 0; i < steps; i++) {
    if (rnd() < 0.7) h += 1;
    else if (rnd() < 0.1) h += 2;
    if (i >= 3 && rnd() < 0.12) mode = ['idle', 'backup', 'hide'][Math.floor(rnd() * 3)];
    if (rnd() < 0.15) variant = variants[Math.floor(rnd() * 3)];
    if (rnd() < 0.05) {
      sess++;
      bOff = 20000 + Math.floor(rnd() * 90000);
      bFmp4 = rnd() < 0.4;
      lag = Math.floor(rnd() * 8) - 3;
    }
    if (rnd() < 0.02) bOff = Math.max(100, bOff + (rnd() < 0.5 ? -1 : 1) * Math.floor(rnd() * 5000)); // aynı anahtarda numara kayması
    if (run.tl.disc.size > 0 && rnd() < 0.01) nativeFmp4 = !nativeFmp4;
    if (adStart < 0 && rnd() < 0.04) {
      adStart = h;
      adLen = 5 + Math.floor(rnd() * 10);
    }
    if (adStart >= 0 && h >= adStart + adLen + 8) adStart = -1;
    const ads = adStart >= 0 ? (s) => s >= adStart && s < adStart + adLen : null;
    const nOpts = { variant, fmp4: nativeFmp4, ads, nativeDisc: true, prefetch: 1 + Math.floor(rnd() * 3) };
    const natTxt = nativeText(h, nOpts);
    let text;
    let kind;
    let key;
    if (mode === 'backup') {
      kind = 'backup';
      key = 'bk' + sess;
      text = backupText(h + lag + bOff, { bOff, id: 's' + sess, fmp4: bFmp4, variant, td: 4 + Math.floor(rnd() * 3) });
    } else if (mode === 'hide') {
      kind = 'native';
      key = 'hide';
      text = stripAds(M.parseMedia(natTxt), cfg).text;
      // stripAds baştaki reklam segmentiyle birlikte MAP'i de atabilir; yedek MAP olmadan fMP4 oynatılamaz.
      if (nativeFmp4 && !text.includes('#EXT-X-MAP')) text = text.replace('#EXT-X-PROGRAM-DATE-TIME', '#EXT-X-MAP:URI="https://n/init.mp4"\n#EXT-X-PROGRAM-DATE-TIME');
    } else {
      kind = 'native';
      key = 'idle';
      text = natTxt;
    }
    const sKey = key + '|' + variant;
    // Bayat yanıt: yalnız identity-dışı (disc dolu) ya da yedek/hide kaynaklarında.
    if (lastTexts.has(sKey) && rnd() < 0.08 && (mode !== 'idle' || run.tl.disc.size > 0)) {
      text = lastTexts.get(sKey);
    } else {
      lastTexts.set(sKey, text);
    }
    const r = run.step(kind, key, variant, text, {
      prefetch: rnd() < 0.6,
      strip: rnd() < 0.5,
      native: kind === 'backup' ? natTxt : undefined,
      nowMs: 1e9 + i * 1000,
    });
    if (r.pending) stats.pending++;
    else if (r.stale) stats.stale++;
    else {
      if (r.switched) stats.switched++;
      if (r.passthrough) stats.passthrough++;
      else stats.rewritten++;
      if (r.prefetch) stats.prefetch++;
      if (r.container === 'fmp4') stats.fmp4++;
    }
    if (r.empty) stats.empty++;
  }
  return { run, stats };
}

test('SP12: deterministik 500 adımlık fuzz (mulberry32) — her adımda I1–I10', () => {
  const { run, stats } = fuzz(0xc0ffee, 500);
  assert.ok(run.chk.emitted > 300, 'yeterli çıktı: ' + run.chk.emitted);
  assert.ok(stats.switched >= 5, 'geçişler: ' + JSON.stringify(stats));
  assert.ok(stats.passthrough > 0 && stats.rewritten > 0 && stats.prefetch > 0, JSON.stringify(stats));
  assert.ok(stats.fmp4 > 0, JSON.stringify(stats));
  assert.ok(stats.pending + stats.stale > 0, JSON.stringify(stats));
  for (const seed of [1, 2, 3, 42, 1234, 99991]) fuzz(seed, 500);
});

test('SP13: 10 saatlik yayın — dsnAt/disc/adres notları sınırlı kalır', () => {
  const tl = S.createTimeline();
  const vo = S.createVariantOut();
  let h = 1000;
  let sess = 1;
  for (let i = 0; i < 6000; i++) {
    h += 1;
    // Her 3 adımda yedek/ana arasında geçiş: disc sürekli büyür.
    const backup = Math.floor(i / 3) % 2 === 0;
    const parsed = M.parseMedia(backup ? backupText(h + 50000 + sess, { id: 's' + sess, bOff: 50000 + sess }) : nativeText(h));
    S.spliceStep(tl, vo, { kind: backup ? 'backup' : 'native', key: backup ? 'bk' + sess : 'idle', variantKey: 'v720' }, parsed, cfg, { nowMs: 1e9 + i * 2000 });
    if (i % 6 === 5) sess++;
  }
  assert.ok(tl.disc.size <= 256 && tl.disc.size > 100);
  assert.ok(tl.dsnAt.size <= 256);
  assert.ok(tl.epoch.uri.size <= 1024);
  assert.ok(vo.lastV > 5000);
});
