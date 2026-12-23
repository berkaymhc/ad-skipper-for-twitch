// Twitch uyumluluk kanaryası.
// Eklentinin Twitch'e dair kritik varsayımlarını canlı Twitch'e karşı düzenli olarak sınar:
//   1. GQL ile oynatma jetonu alınabiliyor mu? (clientId, ham sorgu / persisted hash)
//   2. Usher master playlist'i alınabiliyor ve ayrıştırılabiliyor mu? (aday player_type/platform çiftleri)
//   3. Medya playlist'i ayrıştırılabiliyor mu, segmentler geliyor mu, reklam işaretleri hâlâ görünüyor mu?
//   4. Bir segment gerçekten indirilebiliyor mu?
// Herhangi bir katman tamamen çökerse çıkış kodu 1 olur; GitHub Actions iş akışı bunu issue açar.
//
// Kullanım:
//   node tools/canary/canary.js [--json rapor.json] [--summary ozet.md] [--channels a,b]
// Ortam değişkeni: TWITCH_CANARY_CHANNELS=a,b  (kanal bulmayı atlayıp bu kanalları dener)
const fs = require('fs');
const path = require('path');

const cfg = require('../../src/config.js');
const M = require('../../src/m3u8.js');
require('../../src/twitch.js'); // globalThis.TTV_CONFIG'i okur, TTV_TWITCH'i tanımlar
const T = globalThis.TTV_TWITCH;
if (!T) throw new Error('src/twitch.js yüklenemedi');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) {
    const next = process.argv[i + 1];
    if (next && !next.startsWith('--')) { args[a.slice(2)] = next; i++; } else args[a.slice(2)] = true;
  }
}

const MAX_CHANNELS = 2;
const CONCURRENCY = 4;
const GQL_CLIENT_ID = cfg.clientId;
const startedAt = new Date();

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function candLabel(c) {
  return c.playerType + '/' + c.platform + (c.usherPlayerType ? '+upt' : '');
}

function uniqueCandidates() {
  const seen = new Map();
  for (const list of [cfg.backupCandidates.preroll, cfg.backupCandidates.midroll]) {
    for (const c of list) {
      const k = candLabel(c);
      if (!seen.has(k)) seen.set(k, c);
    }
  }
  return Array.from(seen.values());
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function gql(query) {
  const r = await fetch(cfg.gqlUrl, {
    method: 'POST',
    headers: { 'Client-ID': GQL_CLIENT_ID, 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error('GQL HTTP ' + r.status);
  return r.json();
}

async function findLiveChannels(n) {
  const j = await gql('query{streams(first:20){edges{node{broadcaster{login}}}}}');
  if (j && j.errors) throw new Error(j.errors.map((e) => e.message).join('; '));
  const edges = (j && j.data && j.data.streams && j.data.streams.edges) || [];
  const out = [];
  for (const e of edges) {
    const login = e && e.node && e.node.broadcaster && e.node.broadcaster.login;
    if (login && !out.includes(login)) out.push(login);
    if (out.length >= n) break;
  }
  return out;
}

// Tek adayı tek kanalda baştan sona dene: jeton -> master -> medya playlist.
async function probe(channel, cand) {
  const r = {
    channel,
    cand: candLabel(cand),
    token: false, master: false, media: false, segment: false,
    variants: 0, segments: 0, adSegments: 0, adTags: 0,
    tags: [], segmentUrl: null, errors: {},
  };
  let token;
  try {
    token = await T.getAccessToken(channel, cand.playerType, cand.platform, 'fresh');
    r.token = true;
  } catch (e) {
    r.errors.token = String((e && e.message) || e).slice(0, 400);
    return r;
  }

  let masterUrl;
  let variants;
  try {
    masterUrl = T.buildUsherUrl(null, channel, token, cand);
    const text = await T.fetchText(masterUrl);
    variants = M.parseMaster(text, masterUrl);
    if (!variants.length) throw new Error('master ayrıştırıldı ama varyant yok');
    r.variants = variants.length;
    r.master = true;
  } catch (e) {
    r.errors.master = String((e && e.message) || e).slice(0, 400);
    return r;
  }

  let mediaUrl;
  let parsed;
  try {
    const target = { height: 720, frameRate: 30, codecs: 'avc1' };
    const variant = M.pickMatchingVariant(variants, target);
    if (!variant) throw new Error('uygun varyant seçilemedi');
    mediaUrl = variant.url;
    const text = await T.fetchText(mediaUrl);
    parsed = M.parseMedia(text);
    if (parsed.segments.length < 3) throw new Error('medya playlist beklenenden az segment içeriyor: ' + parsed.segments.length);
    const a = M.analyze(parsed, cfg);
    r.media = true;
    r.segments = parsed.segments.length;
    r.adSegments = a.adSegments;
    r.adTags = a.adTags;
    const tags = new Set();
    for (const l of parsed.header.concat(parsed.trailing)) {
      const m = /^#EXT[A-Z0-9-]*/.exec(l);
      if (m) tags.add(m[0]);
    }
    for (const s of parsed.segments) for (const l of s.tags) {
      const m = /^#EXT[A-Z0-9-]*/.exec(l);
      if (m) tags.add(m[0]);
    }
    r.tags = Array.from(tags).sort();
    // Segment kontrolü için temiz bir segment seç (yoksa ilkini).
    const seg = parsed.segments.find((s) => !M.isAdSegment(s, cfg)) || parsed.segments[0];
    r.segmentUrl = seg ? new URL(seg.uri, mediaUrl).href : null;
  } catch (e) {
    r.errors.media = String((e && e.message) || e).slice(0, 400);
    return r;
  }

  try {
    if (!r.segmentUrl) throw new Error('segment adresi yok');
    const resp = await fetch(r.segmentUrl, {
      headers: { Range: 'bytes=0-2047' },
      signal: AbortSignal.timeout(10000),
    });
    const buf = await resp.arrayBuffer();
    if (!resp.ok || !buf.byteLength) throw new Error('HTTP ' + resp.status + ', ' + buf.byteLength + ' bayt');
    r.segment = true;
  } catch (e) {
    r.errors.segment = String((e && e.message) || e).slice(0, 400);
  }
  return r;
}

function mdTable(rows) {
  return rows.join('\n');
}

async function main() {
  const failures = [];
  const warnings = [];
  const report = { startedAt: startedAt.toISOString(), failures, warnings };

  // 1) Canlı kanal bulma
  let channels = [];
  const envChannels = (process.env.TWITCH_CANARY_CHANNELS || args.channels || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  let discoveryOk = false;
  let discoveryError = null;
  if (envChannels.length) {
    channels = envChannels;
    discoveryOk = true;
    report.discovery = { via: 'env', channels };
  } else {
    try {
      channels = await findLiveChannels(MAX_CHANNELS);
      discoveryOk = channels.length > 0;
      if (!discoveryOk) discoveryError = 'GQL canlı yayın listesi boş döndü';
    } catch (e) {
      discoveryError = String((e && e.message) || e);
    }
    report.discovery = { via: 'gql', channels, error: discoveryError };
  }
  if (!discoveryOk) {
    failures.push('Canlı kanal bulunamadı (GQL streams sorgusu): ' + (discoveryError || 'bilinmeyen hata'));
  }

  const candidates = uniqueCandidates();
  const combos = [];
  for (const ch of channels) for (const c of candidates) combos.push({ ch, c });
  report.candidates = candidates.map(candLabel);
  report.channels = channels;
  report.combos = combos.length;

  let probes = [];
  if (combos.length) {
    probes = await mapLimit(combos, CONCURRENCY, ({ ch, c }) => probe(ch, c));
  }
  report.probes = probes;

  const by = (st) => probes.filter((p) => p[st]);
  const errors = (st) => probes.filter((p) => p.errors[st]).map((p) => p.channel + ' ' + p.cand + ': ' + p.errors[st]);

  // 2) Jeton
  const tokenOk = by('token');
  if (probes.length && tokenOk.length === 0) {
    failures.push('Hiçbir aday için oynatma jetonu alınamadı (GQL/clientId/sorgu değişmiş olabilir). Örnek: ' + (errors('token')[0] || 'hata yok'));
  } else if (!probes.length) {
    failures.push('Jeton kontrolü yapılamadı: canlı kanal yok.');
  }
  if (probes.length && tokenOk.length && tokenOk.length < probes.length) {
    warnings.push('Bazı adaylarda jeton alınamadı (' + (probes.length - tokenOk.length) + '/' + probes.length + ')');
  }

  // 3) Master
  const masterOk = by('master');
  if (probes.length && masterOk.length === 0 && tokenOk.length) {
    failures.push('Hiçbir aday için Usher master playlist alınamadı/ayrıştırılamadı. Örnek: ' + (errors('master')[0] || 'hata yok'));
  }
  if (tokenOk.length && masterOk.length < tokenOk.length) {
    warnings.push('Bazı adaylarda master alınamadı (' + (tokenOk.length - masterOk.length) + ')');
  }

  // 4) Medya playlist
  const mediaOk = by('media');
  if (masterOk.length && mediaOk.length === 0) {
    failures.push('Hiçbir aday için medya playlist ayrıştırılamadı (playlist biçimi değişmiş olabilir). Örnek: ' + (errors('media')[0] || 'hata yok'));
  }
  if (masterOk.length && mediaOk.length < masterOk.length) {
    warnings.push('Bazı adaylarda medya playlist alınamadı/ayrıştırılamadı (' + (masterOk.length - mediaOk.length) + ')');
  }
  const withAds = mediaOk.filter((p) => p.adSegments > 0 || p.adTags > 0);
  const clean = mediaOk.filter((p) => p.adSegments === 0 && p.adTags === 0);
  if (mediaOk.length && withAds.length === 0) {
    warnings.push('Bu çalıştırmada hiçbir playlistte reklam işareti görülmedi; reklam işaretleri değişmiş olabilir (ya da o an reklam yoktu).');
  }
  if (mediaOk.length && clean.length === 0) {
    warnings.push('Tüm aday playlistleri reklamlı geldi; o an temiz yedek akış yok.');
  }

  // 5) Segment erişimi
  const segAttempts = mediaOk.filter((p) => p.segmentUrl);
  const segOk = by('segment');
  if (segAttempts.length && segOk.length === 0) {
    failures.push('Hiçbir segment indirilemedi (segment adres biçimi/CDN değişmiş olabilir). Örnek: ' + (errors('segment')[0] || 'hata yok'));
  } else if (segAttempts.length && segOk.length < segAttempts.length) {
    warnings.push('Bazı segmentler indirilemedi (' + (segAttempts.length - segOk.length) + '/' + segAttempts.length + ')');
  }

  // Etiket özeti (yeni reklam işareti tespiti için rapora yazılır)
  const tagCounts = {};
  for (const p of probes) for (const t of p.tags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
  report.tagsSeen = tagCounts;

  report.durationMs = Date.now() - startedAt.getTime();
  report.status = failures.length ? 'fail' : 'ok';

  // Aday bazında özet
  const candRows = [];
  for (const c of candidates) {
    const ps = probes.filter((p) => p.cand === candLabel(c));
    if (!ps.length) continue;
    const n = ps.length;
    const cnt = (k) => ps.filter((p) => p[k]).length;
    const anyAd = ps.some((p) => p.adSegments > 0 || p.adTags > 0);
    const cell = (k) => (cnt(k) === n ? '✅' : cnt(k) === 0 ? '❌' : cnt(k) + '/' + n);
    candRows.push(`| ${candLabel(c)} | ${cell('token')} | ${cell('master')} | ${cell('media')} | ${cell('segment')} | ${anyAd ? 'reklamlı' : 'temiz'} |`);
  }

  // Özet (Markdown)
  const lines = [];
  lines.push('## Twitch canary — ' + (report.status === 'ok' ? '✅ başarılı' : '❌ BAŞARISIZ'));
  lines.push('');
  lines.push('**Zaman:** ' + startedAt.toISOString() + ' · **Süre:** ' + (report.durationMs / 1000).toFixed(1) + ' sn · **Kanallar:** ' + (channels.join(', ') || '—') + ' · **Aday:** ' + candidates.length + ' × ' + channels.length);
  lines.push('');
  lines.push('| Kontrol | Sonuç | Ayrıntı |');
  lines.push('|---|---|---|');
  lines.push('| Canlı kanal bulma | ' + (discoveryOk ? '✅' : '❌') + ' | ' + (discoveryOk ? channels.join(', ') : (discoveryError || '—')) + ' |');
  const mark = (ok, n) => (n ? (ok ? '✅' : '❌') : '—');
  lines.push('| GQL oynatma jetonu | ' + mark(tokenOk.length, probes.length) + ' | ' + tokenOk.length + '/' + probes.length + (probes.length ? ' aday' : ' (denenmedi)') + ' |');
  lines.push('| Usher master + varyant | ' + mark(masterOk.length, probes.length) + ' | ' + masterOk.length + '/' + probes.length + (probes.length ? ' aday' : ' (denenmedi)') + ' |');
  lines.push('| Medya playlist ayrıştırma | ' + mark(mediaOk.length, masterOk.length) + ' | ' + mediaOk.length + '/' + probes.length + ' aday · reklamlı ' + withAds.length + ' · temiz ' + clean.length + ' |');
  lines.push('| Segment indirme | ' + mark(segOk.length, segAttempts.length) + ' | ' + segOk.length + '/' + segAttempts.length + (segAttempts.length ? ' aday' : ' (denenmedi)') + ' |');
  lines.push('');
  if (failures.length) {
    lines.push('### Başarısız kontroller');
    for (const f of failures) lines.push('- ' + f);
    lines.push('');
  }
  if (warnings.length) {
    lines.push('### Uyarılar');
    for (const w of warnings) lines.push('- ' + w);
    lines.push('');
  }
  if (candRows.length) {
    lines.push('### Aday bazında');
    lines.push('| Aday | Jeton | Master | Medya | Segment | İçerik |');
    lines.push('|---|---|---|---|---|---|');
    lines.push(...candRows);
    lines.push('');
  }
  if (failures.length) {
    lines.push('> Bu, Twitch tarafında bir değişikliğe işaret ediyor olabilir. `src/config.js` içindeki ilgili listeleri (clientId, jeton sorgusu, adaylar, reklam işaretleri) kontrol edip yeni sürüm yayınlayın.');
    lines.push('');
  }
  const summary = lines.join('\n');
  report.summary = summary;

  if (args.json) fs.writeFileSync(path.resolve(args.json), JSON.stringify(report, null, 2));
  if (args.summary) fs.writeFileSync(path.resolve(args.summary), summary);
  console.log(summary);

  process.exitCode = failures.length ? 1 : 0;
}

main().catch((e) => {
  const msg = 'Canary beklenmedik şekilde çöktü: ' + ((e && e.stack) || e);
  console.error(msg);
  if (args.json) { try { fs.writeFileSync(path.resolve(args.json), JSON.stringify({ status: 'fail', error: msg }, null, 2)); } catch (e2) {} }
  if (args.summary) { try { fs.writeFileSync(path.resolve(args.summary), '## Twitch canary — ❌ ÇÖKTÜ\n\n```\n' + msg + '\n```\n'); } catch (e2) {} }
  process.exitCode = 1;
});
