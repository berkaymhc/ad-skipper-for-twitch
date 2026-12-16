// Deney: hazır yedek oturumun media playlist'i 10 sn arayla çekilince neden zaman aşımına uğruyor?
// Kullanım: node keepalive.js <kanal> <aralıkSn> <süreSn> [playerType] [platform]
const cfg = require('../../../src/config.js');
const [ch = 'zackrawrr', every = '10', dur = '120', pt = 'site', pf = 'ps4'] = process.argv.slice(2);
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n / 2))].map((b) => b.toString(16).padStart(2, '0')).join('');
async function timed(url, opts = {}, ms = 15000) {
  const t0 = Date.now(); const c = new AbortController(); const to = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { ...opts, signal: c.signal, cache: 'no-store' }); const tx = await r.text(); return { ms: Date.now() - t0, status: r.status, tx, h: r.headers }; }
  catch (e) { return { ms: Date.now() - t0, err: e.name }; } finally { clearTimeout(to); }
}
(async () => {
  const body = { operationName: 'PlaybackAccessToken_Template', query: cfg.accessTokenQuery, variables: { isLive: true, login: ch, isVod: false, vodID: '', playerType: pt, platform: pf } };
  const tr = await timed(cfg.gqlUrl, { method: 'POST', headers: { 'Client-ID': cfg.clientId, 'X-Device-Id': hex(32) }, body: JSON.stringify(body) });
  const tok = JSON.parse(tr.tx).data.streamPlaybackAccessToken;
  const u = new URL('https://usher.ttvnw.net/api/channel/hls/' + ch + '.m3u8');
  for (const [k, v] of Object.entries({ allow_source: 'true', fast_bread: 'true', playlist_include_framerate: 'true', player_backend: 'mediaplayer', supported_codecs: 'av1,h264', sig: tok.signature, token: tok.value, p: String(Math.floor(Math.random() * 9999999)) })) u.searchParams.set(k, v);
  if (pf === 'ps4') u.searchParams.set('player_type', pt);
  const m = await timed(u.href);
  console.log('token', tr.ms, 'ms · master', m.status, m.ms, 'ms');
  const lines = m.tx.split('\n'); const vi = lines.findIndex((l) => l.startsWith('#EXT-X-STREAM-INF'));
  const vurl = lines[vi + 1]; console.log('varyant', lines[vi].slice(0, 120)); console.log(vurl.slice(0, 90));
  const end = Date.now() + dur * 1000; let i = 0;
  while (Date.now() < end) {
    const r = await timed(vurl);
    const seq = r.tx ? (/MEDIA-SEQUENCE:(\d+)/.exec(r.tx) || [])[1] : '';
    const ad = r.tx ? /stitched-ad|Amazon/.test(r.tx) : '';
    console.log(new Date().toISOString().slice(11, 19), '#' + i++, r.err || r.status, r.ms + 'ms', 'seq=' + seq, ad ? 'REKLAM' : '', r.tx ? r.tx.length + 'B' : '');
    await new Promise((s) => setTimeout(s, every * 1000));
  }
})();
