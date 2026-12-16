// node --test test/m3u8.test.js
const test = require('node:test');
const assert = require('node:assert');
const cfg = require('../src/config.js');
const M = require('../src/m3u8.js');

const MASTER = `#EXTM3U
#EXT-X-TWITCH-INFO:NODE="video-edge",SERVER-TIME="1.0"
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="chunked",NAME="1080p60 (source)",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,CODECS="avc1.64002A,mp4a.40.2",VIDEO="chunked",FRAME-RATE=60.000
https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/AAA.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="720p60",NAME="720p60",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="720p60",FRAME-RATE=60.000
https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/BBB.m3u8
#EXT-X-MEDIA:TYPE=VIDEO,GROUP-ID="480p30",NAME="480p",AUTOSELECT=YES,DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=852x480,CODECS="avc1.4D401F,mp4a.40.2",VIDEO="480p30",FRAME-RATE=30.000
https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/CCC.m3u8
`;

function seg(i, live, t0, k) {
  const pdt = new Date(t0 + k * 2000).toISOString();
  return `#EXT-X-PROGRAM-DATE-TIME:${pdt}\n#EXTINF:2.000,${live ? 'live' : 'Amazon|123'}\nhttps://x.hls.ttvnw.net/v1/segment/${live ? 'L' : 'AD'}${i}.ts`;
}

function media(seq, pattern, t0, extra = '') {
  const segs = pattern.map((live, k) => seg(seq + k, live, t0, k)).join('\n');
  return `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:${seq}\n#EXT-X-TWITCH-ELAPSED-SECS:100.0\n${extra}${segs}\n`;
}

const T0 = Date.parse('2026-12-13T10:00:00.000Z');

test('master parse', () => {
  const v = M.parseMaster(MASTER, 'https://usher.ttvnw.net/api/channel/hls/foo.m3u8');
  assert.strictEqual(v.length, 3);
  assert.strictEqual(v[0].name, '1080p60 (source)');
  assert.strictEqual(v[1].height, 720);
  assert.strictEqual(v[2].frameRate, 30);
});

test('variant matching', () => {
  const v = M.parseMaster(MASTER);
  assert.strictEqual(M.pickMatchingVariant(v, { height: 720, frameRate: 60, codecs: 'avc1' }).height, 720);
  assert.strictEqual(M.pickMatchingVariant(v, { height: 900, frameRate: 60, codecs: 'avc1' }).height, 720);
  assert.strictEqual(M.pickMatchingVariant(v, { height: 360, frameRate: 30, codecs: 'avc1' }).height, 480);
  // hedef av1, yedekte yok -> avc'ye düş
  assert.strictEqual(M.pickMatchingVariant(v, { height: 1080, frameRate: 60, codecs: 'av01.0.08M.08' }).height, 1080);
});

test('clean playlist has no ad signal', () => {
  const text = media(100, [1, 1, 1, 1], T0);
  assert.strictEqual(M.quickHasAdSignal(text, cfg), false);
});

test('ad detection by EXTINF title and daterange', () => {
  const text = media(100, [1, 1, 0, 0], T0, '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",START-DATE="x"\n');
  assert.strictEqual(M.quickHasAdSignal(text, cfg), true);
  const a = M.analyze(M.parseMedia(text), cfg);
  assert.strictEqual(a.adSegments, 2);
  assert.ok(a.adTags >= 1);
});

test('known non-ad daterange is not an ad tag', () => {
  assert.strictEqual(M.lineIsAdTag('#EXT-X-DATERANGE:ID="s",CLASS="twitch-stream-source",STREAM-SOURCE="live"', cfg), false);
  assert.strictEqual(M.lineIsAdTag('#EXT-X-DATERANGE:ID="x",CLASS="twitch-stitched-ad"', cfg), true);
});

test('removeAdTags keeps live segments', () => {
  const text = media(100, [1, 1, 1], T0, '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad"\n');
  const out = M.removeAdTags(M.parseMedia(text), cfg);
  assert.ok(!out.includes('stitched-ad'));
  assert.strictEqual(out.match(/#EXTINF/g).length, 3);
  assert.ok(out.includes('#EXT-X-TWITCH-ELAPSED-SECS'));
});

// Twitch'in Aralık 2026'da gönderdiği gerçek preroll yapısının sadeleştirilmiş hali (fMP4 + MAP).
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
`;

test('real preroll: MAP is attached to segments, ad detection sees the 2 ad segments', () => {
  const p = M.parseMedia(REAL_PREROLL);
  assert.ok(!p.header.some((h) => h.startsWith('#EXT-X-MAP')));
  assert.ok(p.segments[0].tags.some((t) => t.startsWith('#EXT-X-MAP:URI="https://c/ad-init.mp4"')));
  assert.strictEqual(M.analyze(p, cfg).adSegments, 2);
  // removeAdTags segmentleri korur, yalnızca reklam etiketlerini (DATERANGE vb.) temizler.
  const out = M.removeAdTags(p, cfg);
  assert.ok(!out.includes('stitched-ad'));
  assert.ok(!out.includes('X-TV-TWITCH-AD'));
  assert.ok(out.includes('twitch-session'), 'oturum DATERANGE korunmalı');
  assert.strictEqual(out.match(/#EXTINF/g).length, 3);
});

test('twitch-trigger alone is not an ad signal', () => {
  const text = media(100, [1, 1], T0, '#EXT-X-DATERANGE:ID="trigger-1",CLASS="twitch-trigger",X-TV-TWITCH-TRIGGER-URL="https://t"\n');
  assert.strictEqual(M.quickHasAdSignal(text, cfg), false);
});

test('ad pod window from stitched-ad daterange', () => {
  const w = M.adPodWindow(M.parseMedia(REAL_PREROLL));
  assert.strictEqual(w.startMs, Date.parse('2026-12-12T21:29:27.347Z'));
  assert.strictEqual(w.endMs - w.startMs, 15235);
  assert.strictEqual(M.adPodWindow(M.parseMedia(media(1, [1, 1], T0))), null);
});

test('adPodWindow: bloktaki kalan reklamlar tahmine eklenir', () => {
  const pl = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-TARGETDURATION:2',
    '#EXT-X-MEDIA-SEQUENCE:10',
    '#EXT-X-DATERANGE:ID="stitched-ad-1",CLASS="twitch-stitched-ad",START-DATE="2026-12-12T21:00:00.000Z",DURATION=15.000,X-TV-TWITCH-AD-POD-LENGTH="3",X-TV-TWITCH-AD-POD-POSITION="0"',
    '#EXT-X-PROGRAM-DATE-TIME:2026-12-12T21:00:00.000Z',
    '#EXTINF:2.000,Amazon|1',
    'https://x/a.mp4',
  ].join('\n');
  const w = M.adPodWindow(M.parseMedia(pl));
  assert.strictEqual(w.remainingAds, 2);
  assert.strictEqual(w.endMs - w.startMs, 45000);
});

test('config: canlı pencere ve hazır oturum ayarları', () => {
  assert.strictEqual(cfg.warmKeepAliveMs, 10000);
  assert.strictEqual(cfg.maxBackupWindowSec, 14);
  assert.strictEqual(cfg.minBackupSegments, 4);
  assert.strictEqual(cfg.warmMaxConsecutiveErrors, 2);
  assert.strictEqual(cfg.diagnoseConcurrency, 2);
});

test('PM1: #EXT-X-DISCONTINUITY-SEQUENCE ayrı okunur, segment/başlık etiketi olmaz; DISCONTINUITY tam eşleşir', () => {
  const text = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:50
#EXT-X-DISCONTINUITY-SEQUENCE:7
#EXT-X-PROGRAM-DATE-TIME:2026-12-13T10:00:00.000Z
#EXTINF:2.000,live
https://x/a.ts
#EXT-X-DISCONTINUITY
#EXT-X-PROGRAM-DATE-TIME:2026-12-13T10:00:02.000Z
#EXTINF:2.000,live
https://x/b.ts
`;
  const p = M.parseMedia(text);
  assert.strictEqual(p.discontinuitySequence, 7);
  assert.strictEqual(p.mediaSequence, 50);
  assert.ok(!p.header.some((h) => h.includes('DISCONTINUITY')));
  assert.ok(!p.segments[0].tags.some((t) => t.includes('DISCONTINUITY')));
  assert.deepStrictEqual(p.segments[1].tags.filter((t) => t.startsWith('#EXT-X-DISCONTINUITY')), ['#EXT-X-DISCONTINUITY']);
  assert.strictEqual(M.parseMedia('#EXTM3U\n#EXTINF:2,live\na.ts\n').discontinuitySequence, 0);
  assert.strictEqual(M.parseMedia('#EXTM3U\n#EXT-X-DISCONTINUITY-SEQUENCE:abc\n').discontinuitySequence, 0);
  // Segment aralarındaki (başlıktan sonra gelen) DISCONTINUITY-SEQUENCE bile segment etiketi olmaz.
  const odd = M.parseMedia('#EXTM3U\n#EXTINF:2,live\na.ts\n#EXT-X-DISCONTINUITY-SEQUENCE:3\n#EXTINF:2,live\nb.ts\n');
  assert.strictEqual(odd.discontinuitySequence, 3);
  assert.ok(odd.segments.every((s) => !s.tags.some((t) => t.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE'))));
  // removeAdTags DISCONTINUITY-SEQUENCE'i kaybetmez.
  assert.ok(M.removeAdTags(p, cfg).includes('#EXT-X-DISCONTINUITY-SEQUENCE:7'));
  // Sıfırsa hiç yazılmaz (eski çıktı değişmez).
  assert.ok(!M.removeAdTags(M.parseMedia(media(1, [true, true], T0)), cfg).includes('DISCONTINUITY'));
});
