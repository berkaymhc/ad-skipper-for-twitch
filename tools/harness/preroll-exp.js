// Deney: farklı player type token'larıyla sıfırdan oturum açınca preroll geliyor mu?
// node preroll-exp.js [kanalSayısı] [tipler]
const CID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const HASH = 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9';
const n = parseInt(process.argv[2] || '15', 10);
const types = (process.argv[3] || 'site/web,site/web+ua').split(',');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0';
const hex = (k) => [...crypto.getRandomValues(new Uint8Array(k))].map((b) => b.toString(16).padStart(2, '0')).join('');

async function gql(body, dev) {
  const r = await fetch('https://gql.twitch.tv/gql', { method: 'POST', headers: { 'Client-ID': CID, 'Device-ID': dev }, body: JSON.stringify(body) });
  return r.json();
}
async function top() {
  const j = await gql({ query: 'query{streams(first:30){edges{node{broadcaster{login}}}}}' }, hex(16));
  return j.data.streams.edges.map((e) => e.node.broadcaster.login);
}
async function session(ch, spec) {
  const ua = spec.endsWith('+ua'); spec = spec.replace('+ua','');
  const H = ua ? { 'User-Agent': UA, Origin: 'https://www.twitch.tv', Referer: 'https://www.twitch.tv/' } : {};
  let [pt, platform] = spec.split('/');
  let usherPt = null;
  if (platform === 'ps4u') { platform = 'web'; usherPt = 'site'; }
  const dev = hex(16);
  const j = await gql({
    operationName: 'PlaybackAccessToken',
    variables: { isLive: true, login: ch, isVod: false, vodID: '', playerType: pt === 'site' && spec === 'site/ps4u' ? 'site' : pt, platform },
    extensions: { persistedQuery: { version: 1, sha256Hash: HASH } },
  }, dev);
  const t = j.data && j.data.streamPlaybackAccessToken;
  if (!t) return { err: 'token' };
  const tok = JSON.parse(t.value);
  const u = new URL('https://usher.ttvnw.net/api/channel/hls/' + ch + '.m3u8');
  u.search = new URLSearchParams({ sig: t.signature, token: t.value, allow_source: 'true', fast_bread: 'true', p: String(Math.floor(Math.random() * 1e7)), player_backend: 'mediaplayer', playlist_include_framerate: 'true', reassignments_supported: 'true', supported_codecs: 'av1,h264', cdm: 'wv', player_version: '1.39.0', ...(usherPt ? { player_type: 'ps4' } : {}) });
  const m = await fetch(u, { headers: H });
  if (!m.ok) return { err: 'usher ' + m.status };
  const master = await m.text();
  const urls = master.split('\n').filter((l) => l.startsWith('http'));
  const media = urls[urls.length - 1];
  let ad = false;
  for (let i = 0; i < 2 && !ad; i++) {
    const p = await (await fetch(media, { headers: H })).text();
    ad = /stitched-ad|Amazon\|/.test(p);
    if (!ad) await new Promise((r) => setTimeout(r, 2000));
  }
  return { ad, show_ads: tok.show_ads, server_ads: tok.server_ads };
}

(async () => {
  const chans = (await top()).slice(0, n);
  const res = {};
  for (const t of types) res[t] = { ad: 0, n: 0 };
  for (const ch of chans) {
    const row = [];
    // her tip için aynı anda (aynı IP) — sıra etkisi olmasın diye karıştır
    const order = [...types].sort(() => Math.random() - 0.5);
    for (const t of order) {
      try {
        const s = await session(ch, t);
        if (s.err) { row.push(t + ':' + s.err); continue; }
        res[t].n++; if (s.ad) res[t].ad++;
        row.push(t + ':' + (s.ad ? 'AD' : 'ok') + (s.show_ads === false ? '(noads)' : ''));
      } catch (e) { row.push(t + ':ERR'); }
    }
    console.log(ch.padEnd(20), row.join('  '));
  }
  console.log('\nÖZET', JSON.stringify(res));
})();
