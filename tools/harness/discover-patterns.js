'use strict';

// Standalone research script: empirically discover best Twitch backup-stream patterns.
// Usage: node tools/harness/discover-patterns.js [--channels=15] [--concurrency=4]
// Does NOT modify src/ or test/; reads src/config.js and src/m3u8.js read-only.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const cfg = require('../../src/config.js');
const M = require('../../src/m3u8.js');

const ARGS = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [m[1], m[2] === undefined ? true : m[2]] : [a, true];
  })
);

const NUM_CHANNELS = parseInt(ARGS.channels || '15', 10);
const CONCURRENCY = Math.max(1, Math.min(6, parseInt(ARGS.concurrency || '4', 10)));
const TIMEOUT_MS = parseInt(ARGS.timeout || '4000', 10);
const POLL_INTERVAL_MS = 2000;
const OUT_PATH = path.join(__dirname, 'out', 'pattern-discovery.json');

const CANDIDATES = [
  { id: 'site/ps4 (usher:ps4)', playerType: 'site', platform: 'ps4', usherPlayerType: 'ps4' },
  { id: 'site/ps4 (usher:site)', playerType: 'site', platform: 'ps4', usherPlayerType: 'site' },
  { id: 'site/ps4 (no usher pt)', playerType: 'site', platform: 'ps4', usherPlayerType: null },
  { id: 'site/xbox (usher:xbox)', playerType: 'site', platform: 'xbox', usherPlayerType: 'xbox' },
  { id: 'site/xbox (no usher pt)', playerType: 'site', platform: 'xbox', usherPlayerType: null },
  { id: 'site/android (usher:site)', playerType: 'site', platform: 'android', usherPlayerType: 'site' },
  { id: 'site/android (usher:android)', playerType: 'site', platform: 'android', usherPlayerType: 'android' },
  { id: 'site/android (no usher pt)', playerType: 'site', platform: 'android', usherPlayerType: null },
  { id: 'site/ios', playerType: 'site', platform: 'ios', usherPlayerType: null },
  { id: 'site/tv', playerType: 'site', platform: 'tv', usherPlayerType: null },
  { id: 'site/web (control)', playerType: 'site', platform: 'web', usherPlayerType: null },
  { id: 'frontpage/web', playerType: 'frontpage', platform: 'web', usherPlayerType: null },
  { id: 'autoplay/web', playerType: 'autoplay', platform: 'web', usherPlayerType: null },
  { id: 'autoplay/android', playerType: 'autoplay', platform: 'android', usherPlayerType: null },
  { id: 'thunderdome/web', playerType: 'thunderdome', platform: 'web', usherPlayerType: null },
  { id: 'embed/web', playerType: 'embed', platform: 'web', usherPlayerType: null },
  { id: 'popout/web', playerType: 'popout', platform: 'web', usherPlayerType: null },
  { id: 'mobile_web/web', playerType: 'mobile_web', platform: 'web', usherPlayerType: null },
  { id: 'picture-by-picture/web', playerType: 'picture-by-picture', platform: 'web', usherPlayerType: null },
  { id: 'channel_home_live/web', playerType: 'channel_home_live', platform: 'web', usherPlayerType: null },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randomHex = (len) => crypto.randomBytes(Math.ceil(len / 2)).toString('hex').slice(0, len);
const shuffle = (arr) => {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function fetchWithTimeout(url, opts, readFn, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController();
  let timer;
  const abortPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      const err = new Error('timeout');
      err.name = 'AbortError';
      reject(err);
    }, timeoutMs);
  });
  const run = (async () => {
    const res = await fetch(url, Object.assign({ signal: ctrl.signal }, opts));
    return readFn ? await readFn(res) : res;
  })();
  try {
    return await Promise.race([run, abortPromise]);
  } finally {
    clearTimeout(timer);
    run.catch(() => {});
  }
}

async function fetchTopChannels(count) {
  const body = {
    query: 'query { streams(first: 30) { edges { node { viewersCount broadcaster { login } } } } }',
  };
  const resp = await fetchWithTimeout(
    cfg.gqlUrl,
    {
      method: 'POST',
      headers: {
        'Client-ID': cfg.clientId,
        'Content-Type': 'text/plain;charset=UTF-8',
        'X-Device-Id': randomHex(32),
      },
      body: JSON.stringify(body),
    },
    async (res) => ({ status: res.status, json: await res.json().catch(() => null) }),
    8000
  );
  if (!resp.json || !resp.json.data || !resp.json.data.streams) {
    throw new Error('Failed to fetch top channels: HTTP ' + resp.status);
  }
  const seen = new Set();
  const list = [];
  for (const edge of resp.json.data.streams.edges || []) {
    const login = edge && edge.node && edge.node.broadcaster && edge.node.broadcaster.login;
    if (!login || seen.has(login)) continue;
    seen.add(login);
    list.push({ login: login.toLowerCase(), viewers: edge.node.viewersCount || 0 });
    if (list.length >= count) break;
  }
  return list;
}

function describeGqlError(resp) {
  if (!resp.json) return 'HTTP ' + resp.status;
  if (resp.json.errors && resp.json.errors.length) {
    return resp.json.errors.map((e) => e.message).join('; ').slice(0, 120);
  }
  if (resp.json.error) {
    return (resp.json.error + ' ' + (resp.json.message || '')).trim().slice(0, 120);
  }
  const tok = resp.json.data && resp.json.data.streamPlaybackAccessToken;
  if (tok && tok.authorization && tok.authorization.isForbidden) {
    return 'forbidden:' + (tok.authorization.forbiddenReasonCode || 'unknown');
  }
  if (tok === null) return 'null_token';
  return 'HTTP ' + resp.status + ' (no token)';
}

async function getAccessToken(channel, playerType, platform) {
  const started = Date.now();
  const deviceId = randomHex(32);
  const variables = { isLive: true, login: channel, isVod: false, vodID: '', playerType, platform };
  const rawBody = { operationName: 'PlaybackAccessToken_Template', query: cfg.accessTokenQuery, variables };
  const hashBody = {
    operationName: 'PlaybackAccessToken',
    variables,
    extensions: { persistedQuery: { version: 1, sha256Hash: cfg.accessTokenHash } },
  };
  const headers = {
    'Client-ID': cfg.clientId,
    'Content-Type': 'text/plain;charset=UTF-8',
    'X-Device-Id': deviceId,
  };
  const attempts = [
    ['raw', rawBody],
    ['hash', hashBody],
  ];
  const errors = [];
  for (const [label, body] of attempts) {
    try {
      const resp = await fetchWithTimeout(
        cfg.gqlUrl,
        { method: 'POST', headers, body: JSON.stringify(body) },
        async (res) => ({ status: res.status, json: await res.json().catch(() => null) })
      );
      const tok = resp.json && resp.json.data && resp.json.data.streamPlaybackAccessToken;
      if (tok && tok.value && tok.signature) {
        let parsed = null;
        try {
          parsed = JSON.parse(tok.value);
        } catch (e) {
          parsed = null;
        }
        return {
          ok: true,
          token: tok,
          parsed,
          forbidden: !!(tok.authorization && tok.authorization.isForbidden),
          forbiddenReason: tok.authorization && tok.authorization.forbiddenReasonCode,
          method: label,
          ms: Date.now() - started,
        };
      }
      errors.push(label + ':' + describeGqlError(resp));
    } catch (e) {
      errors.push(label + ':' + (e && e.name === 'AbortError' ? 'timeout' : String(e.message || e).slice(0, 80)));
    }
  }
  return { ok: false, error: errors.join(' | '), ms: Date.now() - started };
}

function buildUsherUrl(channel, token, opts) {
  const prefix = opts.usherVersion === 'v2' ? '/api/v2/channel/hls/' : '/api/channel/hls/';
  const u = new URL('https://usher.ttvnw.net' + prefix + encodeURIComponent(channel) + '.m3u8');
  u.searchParams.set('allow_source', 'true');
  u.searchParams.set('fast_bread', opts.fastBread === false ? 'false' : 'true');
  u.searchParams.set('playlist_include_framerate', 'true');
  u.searchParams.set('player_backend', 'mediaplayer');
  u.searchParams.set('reassignments_supported', 'true');
  u.searchParams.set('sig', token.signature);
  u.searchParams.set('token', token.value);
  u.searchParams.set('p', String(Math.floor(Math.random() * 9999999)));
  if (opts.usherPlayerType) {
    u.searchParams.set('player_type', opts.usherPlayerType);
  }
  return u.href;
}

function detectContainer(text, parsed) {
  if (text.includes('#EXT-X-MAP')) return 'fmp4';
  const uris = parsed.segments.map((s) => s.uri.split('?')[0].toLowerCase());
  if (uris.some((u) => u.endsWith('.mp4') || u.endsWith('.m4s'))) return 'fmp4';
  if (uris.some((u) => u.endsWith('.ts'))) return 'ts';
  return uris.length ? 'other' : 'none';
}

function inspectMaster(variants) {
  let maxHeight = 0;
  let maxResolution = '';
  let maxFrameRate = 0;
  const codecs = new Set();
  for (const v of variants) {
    const fam = M.codecFamily(v.codecs);
    if (fam !== 'unknown') codecs.add(fam);
    if (v.height > maxHeight || (v.height === maxHeight && v.frameRate > maxFrameRate)) {
      maxHeight = v.height;
      maxResolution = v.resolution || (v.height ? '?' + 'x' + v.height : v.name || '');
      maxFrameRate = v.frameRate || 0;
    }
  }
  return {
    variantCount: variants.length,
    maxHeight,
    maxResolution: maxResolution || (variants.length ? variants[0].name || 'audio' : 'none'),
    maxFrameRate: Math.round(maxFrameRate),
    codecs: Array.from(codecs).sort(),
  };
}

async function fetchMediaAndAnalyze(mediaUrl) {
  const started = Date.now();
  try {
    const resp = await fetchWithTimeout(mediaUrl, {}, async (res) => ({
      status: res.status,
      ok: res.ok,
      text: res.ok ? await res.text() : await res.text().catch(() => ''),
    }));
    const ms = Date.now() - started;
    if (!resp.ok) {
      return { ok: false, status: resp.status, error: 'HTTP ' + resp.status, ms };
    }
    const parsed = M.parseMedia(resp.text);
    const analysis = M.analyze(parsed, cfg);
    const hasStitched = resp.text.includes('stitched-ad');
    const nonLiveExtinf = parsed.segments.filter((s) => s.extinf && !s.extinf.includes(',live')).length;
    const hasAd = analysis.adSegments > 0 || analysis.adTags > 0;
    const container = detectContainer(resp.text, parsed);
    return {
      ok: true,
      status: resp.status,
      ms,
      hasAd,
      hasStitched,
      nonLiveExtinf,
      adSegments: analysis.adSegments,
      adTags: analysis.adTags,
      segmentCount: parsed.segments.length,
      mediaSequence: parsed.mediaSequence,
      targetDuration: parsed.targetDuration,
      container,
    };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      error: e && e.name === 'AbortError' ? 'timeout' : String(e.message || e).slice(0, 80),
      ms: Date.now() - started,
    };
  }
}

async function testSession(channel, cand, extraOpts = {}) {
  const opts = Object.assign({ usherVersion: 'v1', fastBread: true }, cand, extraOpts);
  const tokRes = await getAccessToken(channel, opts.playerType, opts.platform);
  if (!tokRes.ok) {
    return {
      channel,
      candidate: opts.id,
      tokenOk: false,
      tokenErr: tokRes.error,
      tokenMs: tokRes.ms,
      usherOk: false,
    };
  }

  const flags = {
    show_ads: tokRes.parsed ? tokRes.parsed.show_ads : undefined,
    hide_ads: tokRes.parsed ? tokRes.parsed.hide_ads : undefined,
    server_ads: tokRes.parsed ? tokRes.parsed.server_ads : undefined,
  };

  const usherUrl = buildUsherUrl(channel, tokRes.token, opts);
  const uStart = Date.now();
  let masterText = '';
  try {
    const resp = await fetchWithTimeout(usherUrl, {}, async (res) => ({
      status: res.status,
      ok: res.ok,
      text: await res.text().catch(() => ''),
    }));
    const usherMs = Date.now() - uStart;
    if (!resp.ok) {
      return {
        channel,
        candidate: opts.id,
        tokenOk: true,
        tokenMs: tokRes.ms,
        flags,
        usherOk: false,
        usherErr: 'HTTP ' + resp.status,
        usherMs,
      };
    }
    masterText = resp.text;
    const variants = M.parseMaster(masterText, usherUrl);
    if (!variants.length) {
      return {
        channel,
        candidate: opts.id,
        tokenOk: true,
        tokenMs: tokRes.ms,
        flags,
        usherOk: false,
        usherErr: 'empty_master',
        usherMs,
      };
    }

    const masterInfo = inspectMaster(variants);
    const chosen = M.pickMatchingVariant(variants, null) || variants[0];

    const poll1 = await fetchMediaAndAnalyze(chosen.url);
    if (!poll1.ok) {
      return {
        channel,
        candidate: opts.id,
        tokenOk: true,
        tokenMs: tokRes.ms,
        flags,
        usherOk: true,
        usherMs,
        masterInfo,
        mediaOk: false,
        mediaErr: 'poll1:' + poll1.error,
        totalMs: tokRes.ms + usherMs + poll1.ms,
      };
    }

    let poll2 = null;
    let hasAd = poll1.hasAd;
    let adOnPoll = poll1.hasAd ? 1 : 0;

    if (!poll1.hasAd) {
      await sleep(POLL_INTERVAL_MS);
      poll2 = await fetchMediaAndAnalyze(chosen.url);
      if (poll2.ok) {
        if (poll2.hasAd) {
          hasAd = true;
          adOnPoll = 2;
        }
      } else {
        return {
          channel,
          candidate: opts.id,
          tokenOk: true,
          tokenMs: tokRes.ms,
          flags,
          usherOk: true,
          usherMs,
          masterInfo,
          mediaOk: false,
          mediaErr: 'poll2:' + poll2.error,
          container: poll1.container,
          segmentCount: poll1.segmentCount,
          totalMs: tokRes.ms + usherMs + poll1.ms,
        };
      }
    }

    const validSegments = (poll2 && poll2.ok ? poll2.segmentCount : poll1.segmentCount) > 0;
    return {
      channel,
      candidate: opts.id,
      tokenOk: true,
      tokenMs: tokRes.ms,
      flags,
      usherOk: true,
      usherMs,
      masterInfo,
      mediaOk: validSegments,
      mediaErr: validSegments ? null : 'zero_segments',
      hasAd,
      adOnPoll,
      clean: validSegments && !hasAd,
      container: poll1.container,
      segmentCount: poll1.segmentCount,
      mediaMs: poll1.ms,
      totalMs: tokRes.ms + usherMs + poll1.ms,
    };
  } catch (e) {
    return {
      channel,
      candidate: opts.id,
      tokenOk: true,
      tokenMs: tokRes.ms,
      flags,
      usherOk: false,
      usherErr: e && e.name === 'AbortError' ? 'timeout' : String(e.message || e).slice(0, 80),
      usherMs: Date.now() - uStart,
    };
  }
}

function summarizeFlag(records, key) {
  let t = 0;
  let f = 0;
  let u = 0;
  for (const r of records) {
    if (!r.tokenOk || !r.flags) continue;
    const v = r.flags[key];
    if (v === true) t++;
    else if (v === false) f++;
    else u++;
  }
  if (t + f + u === 0) return '-';
  if (t && !f && !u) return 'true';
  if (f && !t && !u) return 'false';
  if (u && !t && !f) return 'undef';
  return `T:${t}/F:${f}${u ? '/U:' + u : ''}`;
}

function topReasons(list) {
  const counts = new Map();
  for (const item of list) {
    if (!item) continue;
    counts.set(item, (counts.get(item) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([k, v]) => `${k} (${v})`);
}

function aggregateCandidate(cand, records) {
  const total = records.length;
  const tokenOk = records.filter((r) => r.tokenOk).length;
  const usherOk = records.filter((r) => r.usherOk).length;
  const mediaOk = records.filter((r) => r.mediaOk).length;
  const adCount = records.filter((r) => r.mediaOk && r.hasAd).length;
  const cleanCount = records.filter((r) => r.clean).length;

  // Max resolution: most common maxResolution and highest maxHeight observed
  let highestHeight = 0;
  let highestRes = '-';
  const resCounts = new Map();
  const codecSet = new Set();
  for (const r of records) {
    if (!r.masterInfo) continue;
    const res = r.masterInfo.maxResolution;
    resCounts.set(res, (resCounts.get(res) || 0) + 1);
    if (r.masterInfo.maxHeight > highestHeight) {
      highestHeight = r.masterInfo.maxHeight;
      highestRes = res;
    }
    for (const c of r.masterInfo.codecs || []) codecSet.add(c);
  }
  const modeRes = Array.from(resCounts.entries()).sort((a, b) => b[1] - a[1])[0];

  const containers = new Map();
  let segSum = 0;
  let segN = 0;
  let latSum = 0;
  let latN = 0;
  let tokMsSum = 0;
  let tokMsN = 0;
  let ushMsSum = 0;
  let ushMsN = 0;
  let medMsSum = 0;
  let medMsN = 0;

  for (const r of records) {
    if (r.tokenOk && typeof r.tokenMs === 'number') {
      tokMsSum += r.tokenMs;
      tokMsN++;
    }
    if (r.usherOk && typeof r.usherMs === 'number') {
      ushMsSum += r.usherMs;
      ushMsN++;
    }
    if (r.mediaOk) {
      if (r.container) containers.set(r.container, (containers.get(r.container) || 0) + 1);
      if (typeof r.segmentCount === 'number') {
        segSum += r.segmentCount;
        segN++;
      }
      if (typeof r.mediaMs === 'number') {
        medMsSum += r.mediaMs;
        medMsN++;
      }
      if (typeof r.totalMs === 'number') {
        latSum += r.totalMs;
        latN++;
      }
    }
  }

  const containerSummary = Array.from(containers.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => (containers.size === 1 ? k : `${k}(${v})`))
    .join('/') || '-';

  const cleanPctOfTotal = total ? Math.round((cleanCount / total) * 1000) / 10 : 0;
  const cleanPctOfMedia = mediaOk ? Math.round((cleanCount / mediaOk) * 1000) / 10 : 0;
  const adPctOfMedia = mediaOk ? Math.round((adCount / mediaOk) * 1000) / 10 : 0;

  return {
    id: cand.id,
    playerType: cand.playerType,
    platform: cand.platform,
    usherPlayerType: cand.usherPlayerType || null,
    usherVersion: cand.usherVersion || 'v1',
    fastBread: cand.fastBread === undefined ? true : cand.fastBread,
    total,
    tokenOk,
    tokenErrors: topReasons(records.filter((r) => !r.tokenOk).map((r) => r.tokenErr)),
    usherOk,
    usherErrors: topReasons(records.filter((r) => r.tokenOk && !r.usherOk).map((r) => r.usherErr)),
    mediaOk,
    mediaErrors: topReasons(records.filter((r) => r.usherOk && !r.mediaOk).map((r) => r.mediaErr)),
    adCount,
    adOnPoll1: records.filter((r) => r.mediaOk && r.adOnPoll === 1).length,
    adOnPoll2: records.filter((r) => r.mediaOk && r.adOnPoll === 2).length,
    cleanCount,
    adRatePct: adPctOfMedia,
    cleanRatePct: cleanPctOfTotal,
    cleanRateOfMediaPct: cleanPctOfMedia,
    maxHeight: highestHeight,
    maxResolution: highestRes,
    modeResolution: modeRes ? modeRes[0] : '-',
    codecs: Array.from(codecSet).sort(),
    container: containerSummary,
    avgSegments: segN ? Math.round((segSum / segN) * 10) / 10 : null,
    avgLatencyMs: latN ? Math.round(latSum / latN) : null,
    avgTokenMs: tokMsN ? Math.round(tokMsSum / tokMsN) : null,
    avgUsherMs: ushMsN ? Math.round(ushMsSum / ushMsN) : null,
    avgMediaMs: medMsN ? Math.round(medMsSum / medMsN) : null,
    flags: {
      show_ads: summarizeFlag(records, 'show_ads'),
      hide_ads: summarizeFlag(records, 'hide_ads'),
      server_ads: summarizeFlag(records, 'server_ads'),
    },
  };
}

async function runWarmTest(channels, topCands) {
  const jobs = [];
  for (const ch of channels) {
    for (const c of topCands) {
      jobs.push({ channel: ch.login, cand: c });
    }
  }

  const results = await mapLimit(jobs, Math.max(CONCURRENCY, 5), async ({ channel, cand }) => {
    const started = Date.now();
    const tok = await getAccessToken(channel, cand.playerType, cand.platform);
    if (!tok.ok) return { channel, candidate: cand.id, initErr: 'token:' + tok.error, polls: [] };
    const usherUrl = buildUsherUrl(channel, tok.token, {
      usherVersion: 'v1',
      fastBread: true,
      usherPlayerType: cand.usherPlayerType,
    });
    let variants;
    try {
      const resp = await fetchWithTimeout(usherUrl, {}, async (res) => ({
        status: res.status,
        ok: res.ok,
        text: await res.text().catch(() => ''),
      }));
      if (!resp.ok) return { channel, candidate: cand.id, initErr: 'usher:HTTP ' + resp.status, polls: [] };
      variants = M.parseMaster(resp.text, usherUrl);
      if (!variants.length) return { channel, candidate: cand.id, initErr: 'usher:empty', polls: [] };
    } catch (e) {
      return { channel, candidate: cand.id, initErr: 'usher:' + (e.name === 'AbortError' ? 'timeout' : e.message), polls: [] };
    }

    const chosen = M.pickMatchingVariant(variants, null) || variants[0];
    const polls = [];
    const targetTimes = [0, 10000, 20000];
    for (const targetMs of targetTimes) {
      const wait = targetMs - (Date.now() - started);
      if (wait > 0) await sleep(wait);
      const p = await fetchMediaAndAnalyze(chosen.url);
      polls.push({
        tSec: targetMs / 1000,
        actualSec: Math.round((Date.now() - started) / 100) / 10,
        ok: p.ok,
        status: p.status,
        error: p.error || null,
        hasAd: p.ok ? p.hasAd : null,
        clean: p.ok && p.segmentCount > 0 && !p.hasAd,
        segments: p.ok ? p.segmentCount : 0,
        mediaSeq: p.ok ? p.mediaSequence : null,
        ms: p.ms,
      });
    }
    return { channel, candidate: cand.id, initErr: null, resolution: chosen.resolution || chosen.name, polls };
  });

  // Aggregate per candidate
  const byCand = new Map();
  for (const c of topCands) byCand.set(c.id, []);
  for (const r of results) byCand.get(r.candidate).push(r);

  const summary = [];
  for (const c of topCands) {
    const rows = byCand.get(c.id);
    const total = rows.length;
    const initOk = rows.filter((r) => !r.initErr).length;
    const atT = (tSec) => {
      const ps = rows.map((r) => r.polls.find((p) => p.tSec === tSec)).filter(Boolean);
      const ok = ps.filter((p) => p.ok).length;
      const clean = ps.filter((p) => p.clean).length;
      const ad = ps.filter((p) => p.ok && p.hasAd).length;
      const errs = topReasons(ps.filter((p) => !p.ok).map((p) => p.error));
      return { ok, clean, ad, total, errs };
    };
    let seqAdvanced = 0;
    let seqChecked = 0;
    for (const r of rows) {
      if (r.polls.length === 3 && r.polls[0].ok && r.polls[2].ok) {
        seqChecked++;
        if (r.polls[2].mediaSeq > r.polls[0].mediaSeq) seqAdvanced++;
      }
    }
    summary.push({
      id: c.id,
      total,
      initOk,
      t0: atT(0),
      t10: atT(10),
      t20: atT(20),
      seqAdvanced: `${seqAdvanced}/${seqChecked}`,
      details: rows,
    });
  }
  return summary;
}

function formatTable(rows) {
  const header =
    '| Rank | Candidate | Token OK | Usher OK | Preroll AD | Clean % (of total) | Max Res | Container | Avg Segs | Avg ms | show/hide/server_ads | Notes |';
  const sep = '|---:|---|---:|---:|---:|---:|---|---|---:|---:|---|---|';
  const lines = [header, sep];
  rows.forEach((r, i) => {
    const notes = []
      .concat(r.tokenErrors.map((e) => 'tok:' + e))
      .concat(r.usherErrors.map((e) => 'ush:' + e))
      .concat(r.mediaErrors.map((e) => 'med:' + e))
      .join('; ') || '-';
    const adStr = r.mediaOk ? `${r.adCount}/${r.mediaOk} (${r.adRatePct}%)` : '-';
    const cleanStr = `${r.cleanCount}/${r.total} (${r.cleanRatePct}%)`;
    const flagStr = `${r.flags.show_ads}/${r.flags.hide_ads}/${r.flags.server_ads}`;
    lines.push(
      `| ${i + 1} | ${r.id} | ${r.tokenOk}/${r.total} | ${r.usherOk}/${r.total} | ${adStr} | ${cleanStr} | ${r.maxResolution} | ${r.container} | ${r.avgSegments ?? '-'} | ${r.avgLatencyMs ?? '-'} | ${flagStr} | ${notes} |`
    );
  });
  return lines.join('\n');
}

async function main() {
  const startedAt = new Date().toISOString();
  console.log(`[discover-patterns] Started ${startedAt}`);
  console.log(`[discover-patterns] Fetching top ${NUM_CHANNELS} live channels...`);

  const channels = await fetchTopChannels(NUM_CHANNELS);
  console.log(
    `[discover-patterns] Channels (${channels.length}): ${channels.map((c) => `${c.login}(${c.viewers})`).join(', ')}`
  );

  // Phase 1: Wide matrix across all channels (randomized candidate order per channel, concurrency across channels)
  console.log(
    `\n[Phase 1] Testing ${CANDIDATES.length} candidates across ${channels.length} channels (concurrency=${CONCURRENCY}, timeout=${TIMEOUT_MS}ms)...`
  );
  const phase1Records = new Map();
  for (const c of CANDIDATES) phase1Records.set(c.id, []);

  let doneChans = 0;
  await mapLimit(channels, CONCURRENCY, async (ch) => {
    const order = shuffle(CANDIDATES);
    const chanSummary = [];
    for (const cand of order) {
      const res = await testSession(ch.login, cand);
      phase1Records.get(cand.id).push(res);
      const tag = !res.tokenOk
        ? 'TOK_ERR'
        : !res.usherOk
        ? 'USH_ERR'
        : !res.mediaOk
        ? 'MED_ERR'
        : res.hasAd
        ? `AD(p${res.adOnPoll})`
        : 'CLEAN';
      chanSummary.push(`${cand.id.split(' ')[0]}:${tag}`);
    }
    doneChans++;
    console.log(`  [${doneChans}/${channels.length}] ${ch.login.padEnd(18)} done (${chanSummary.filter((s) => s.endsWith(':CLEAN')).length}/${order.length} clean)`);
  });

  const phase1Summary = CANDIDATES.map((c) => aggregateCandidate(c, phase1Records.get(c.id)));
  phase1Summary.sort(
    (a, b) =>
      b.cleanRatePct - a.cleanRatePct ||
      b.maxHeight - a.maxHeight ||
      b.usherOk - a.usherOk ||
      (a.avgLatencyMs || 99999) - (b.avgLatencyMs || 99999)
  );

  console.log('\n=== PHASE 1: CANDIDATE MATRIX (RANKED) ===\n');
  console.log(formatTable(phase1Summary));

  // Pick top 3 cleanest DISTINCT (playerType/platform) candidates with usable usherOk (>= 50% of channels)
  const top3 = [];
  const seenBase = new Set();
  for (const row of phase1Summary) {
    if (row.usherOk < Math.ceil(channels.length * 0.5)) continue;
    const baseKey = `${row.playerType}/${row.platform}`;
    if (seenBase.has(baseKey)) continue;
    seenBase.add(baseKey);
    top3.push(CANDIDATES.find((c) => c.id === row.id));
    if (top3.length >= 3) break;
  }
  // Fallback if fewer than 3 distinct
  if (top3.length < 3) {
    for (const row of phase1Summary) {
      const c = CANDIDATES.find((x) => x.id === row.id);
      if (c && !top3.includes(c) && row.usherOk > 0) top3.push(c);
      if (top3.length >= 3) break;
    }
  }

  console.log(`\n[Phase 2] Top 3 cleanest distinct candidates selected: ${top3.map((c) => c.id).join(', ')}`);
  const phase2Channels = channels.slice(0, Math.min(10, channels.length));
  const phase2Variants = [];
  for (const base of top3) {
    for (const usherVersion of ['v1', 'v2']) {
      for (const fastBread of [true, false]) {
        phase2Variants.push(
          Object.assign({}, base, {
            id: `${base.id} [${usherVersion}, fb=${fastBread}]`,
            usherVersion,
            fastBread,
          })
        );
      }
    }
  }

  console.log(
    `[Phase 2] Testing ${phase2Variants.length} usher/fast_bread variants across ${phase2Channels.length} channels...`
  );
  const phase2Records = new Map();
  for (const v of phase2Variants) phase2Records.set(v.id, []);

  let doneP2 = 0;
  await mapLimit(phase2Channels, CONCURRENCY, async (ch) => {
    const order = shuffle(phase2Variants);
    for (const v of order) {
      const res = await testSession(ch.login, v, { usherVersion: v.usherVersion, fastBread: v.fastBread });
      phase2Records.get(v.id).push(res);
    }
    doneP2++;
    console.log(`  [Phase 2: ${doneP2}/${phase2Channels.length}] ${ch.login} done`);
  });

  const phase2Summary = phase2Variants.map((v) => aggregateCandidate(v, phase2Records.get(v.id)));
  console.log('\n=== PHASE 2: USHER v1 vs v2 & fast_bread MATRIX ===\n');
  console.log(formatTable(phase2Summary));

  // Phase 3: Pre-warm age test on 5 channels for top 3 cleanest candidates
  const warmChannels = channels.slice(0, Math.min(5, channels.length));
  console.log(
    `\n[Phase 3] Pre-warm age test (t=0s, t=10s, t=20s) on ${warmChannels.length} channels (${warmChannels.map((c) => c.login).join(', ')}) for top 3...`
  );
  const phase3Summary = await runWarmTest(warmChannels, top3);

  console.log('\n=== PHASE 3: PRE-WARM AGE TEST (t=0s, t=10s, t=20s) ===\n');
  console.log('| Candidate | Init OK | t=0s Clean | t=10s Clean | t=20s Clean | Seq Advanced | Notes |');
  console.log('|---|---:|---:|---:|---:|---|---|');
  for (const w of phase3Summary) {
    const notes = [
      w.t0.errs.length ? 't0:' + w.t0.errs.join(',') : '',
      w.t10.errs.length ? 't10:' + w.t10.errs.join(',') : '',
      w.t20.errs.length ? 't20:' + w.t20.errs.join(',') : '',
    ]
      .filter(Boolean)
      .join('; ') || '-';
    console.log(
      `| ${w.id} | ${w.initOk}/${w.total} | ${w.t0.clean}/${w.t0.ok} (ad:${w.t0.ad}) | ${w.t10.clean}/${w.t10.ok} (ad:${w.t10.ad}) | ${w.t20.clean}/${w.t20.ok} (ad:${w.t20.ad}) | ${w.seqAdvanced} | ${notes} |`
    );
  }

  // Save compact summary JSON
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const compactOut = {
    startedAt,
    finishedAt: new Date().toISOString(),
    config: {
      channelsTested: channels.length,
      phase2Channels: phase2Channels.length,
      phase3Channels: warmChannels.length,
      concurrency: CONCURRENCY,
      timeoutMs: TIMEOUT_MS,
      pollIntervalMs: POLL_INTERVAL_MS,
    },
    channels,
    phase1Ranked: phase1Summary,
    phase2Top3Selected: top3.map((c) => c.id),
    phase2UsherFastBread: phase2Summary,
    phase3WarmAgeTest: phase3Summary.map((w) => ({
      id: w.id,
      total: w.total,
      initOk: w.initOk,
      t0: w.t0,
      t10: w.t10,
      t20: w.t20,
      seqAdvanced: w.seqAdvanced,
      perChannel: w.details.map((d) => ({
        channel: d.channel,
        initErr: d.initErr,
        resolution: d.resolution,
        polls: d.polls.map((p) => ({
          tSec: p.tSec,
          ok: p.ok,
          clean: p.clean,
          hasAd: p.hasAd,
          mediaSeq: p.mediaSeq,
          error: p.error,
        })),
      })),
    })),
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(compactOut, null, 2) + '\n', 'utf8');
  console.log(`\n[discover-patterns] Saved summary to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error('[discover-patterns] FATAL:', err);
  process.exit(1);
});
