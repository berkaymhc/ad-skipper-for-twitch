// Sayfanın jeton + usher isteğini birebir taklit et: preroll Node'dan da tetiklenebiliyor mu?
// node replay-exp.js <variant> [kanalSayısı] [atla]
//   variant: page  = sayfanın gövdesi + başlıkları + usher parametreleri
//            bare  = önceki deneydeki sade istek
const CID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0';
const variant = process.argv[2] || 'page';
const n = parseInt(process.argv[3] || '25', 10);
const skip = parseInt(process.argv[4] || '0', 10);
const hex = (k) => [...crypto.getRandomValues(new Uint8Array(k))].map((b) => b.toString(16).padStart(2, '0')).join('');
const QUERY =
  'query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, $playerType: String!, $platform: String!) {  streamPlaybackAccessToken(channelName: $login, params: {platform: $platform, playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isLive) {    value    signature   authorization { isForbidden forbiddenReasonCode }   __typename  }  videoPlaybackAccessToken(id: $vodID, params: {platform: $platform, playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isVod) {    value    signature   __typename  }}';

const page = variant.startsWith('page');
const browserH = { 'User-Agent': UA, Origin: 'https://www.twitch.tv', Referer: 'https://www.twitch.tv/', 'Accept-Language': 'en-US' };

async function top() {
  const r = await fetch('https://gql.twitch.tv/gql', { method: 'POST', headers: { 'Client-ID': CID }, body: JSON.stringify({ query: 'query{streams(first:30){edges{node{broadcaster{login}}}}}' }) });
  return (await r.json()).data.streams.edges.map((e) => e.node.broadcaster.login);
}

async function session(ch) {
  const dev = hex(16);
  const h = { 'Client-ID': CID, 'Device-ID': dev, 'Content-Type': 'text/plain;charset=UTF-8' };
  if (page) Object.assign(h, browserH, { Authorization: 'undefined' });
  const body = { operationName: 'PlaybackAccessToken_Template', query: QUERY, variables: { isLive: true, login: ch, isVod: false, vodID: '', playerType: 'site', platform: 'web' } };
  const j = await (await fetch('https://gql.twitch.tv/gql', { method: 'POST', headers: h, body: JSON.stringify(body) })).json();
  const t = j.data && j.data.streamPlaybackAccessToken;
  if (!t) return { err: 'token' };
  const u = new URL('https://usher.ttvnw.net/api/channel/hls/' + ch + '.m3u8');
  const p = { sig: t.signature, token: t.value, allow_source: 'true', fast_bread: 'true', p: String(Math.floor(Math.random() * 1e7)), player_backend: 'mediaplayer', playlist_include_framerate: 'true', reassignments_supported: 'true', supported_codecs: 'av1,h265,h264', cdm: 'wv' };
  if (page) {
    Object.assign(p, {
      acmb: Buffer.from(JSON.stringify({ AppVersion: 'fe5b2c52-54aa-485a-8c6d-92c621919a38', ClientApp: 'twilight', URL: 'https://www.twitch.tv/' + ch })).toString('base64'),
      browser_family: 'firefox', browser_version: '162.0', enable_score: 'true', include_unavailable: 'true', lang: 'tr', os_name: 'Windows', os_version: 'NT 10.0',
      platform: 'web', play_session_id: hex(16), player_version: '1.60.0-rc.1', transcode_mode: 'cbr_v1',
    });
  }
  u.search = new URLSearchParams(p);
  const m = await fetch(u, { headers: page ? browserH : {} });
  if (!m.ok) return { err: 'usher ' + m.status };
  const urls = (await m.text()).split('\n').filter((l) => l.startsWith('http'));
  const media = urls[urls.length - 1];
  for (let i = 0; i < 3; i++) {
    const pl = await (await fetch(media, { headers: page ? browserH : {} })).text();
    if (/stitched-ad|Amazon\|/.test(pl)) return { ad: true, at: i };
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { ad: false };
}

(async () => {
  const chans = (await top()).slice(skip, skip + n);
  let ads = 0, tot = 0;
  for (const ch of chans) {
    const s = await session(ch).catch((e) => ({ err: String(e) }));
    if (!s.err) { tot++; if (s.ad) ads++; }
    console.log(new Date().toISOString().slice(11, 19), variant, ch.padEnd(20), s.err || (s.ad ? 'AD(' + s.at + ')' : 'ok'));
  }
  console.log('ÖZET', variant, ads + '/' + tot);
})();
