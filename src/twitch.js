// Twitch ağ istekleri: oynatma jetonu (GQL) ve usher master playlist.
(function (root) {
  const cfg = root.TTV_CONFIG;

  function randomHex(len) {
    const bytes = new Uint8Array(Math.ceil(len / 2));
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, len);
  }

  // Sayfanın kendi GQL isteklerinden yakalanan başlıklar.
  const pageHeaders = { deviceId: null, integrity: null, clientVersion: null, sessionId: null, capturedAt: 0 };

  function resolveDeviceId(mode) {
    if (mode === 'page') {
      if (!pageHeaders.deviceId) throw new Error('sayfanın cihaz kimliği henüz yakalanmadı');
      return pageHeaders.deviceId;
    }
    return randomHex(32); // fresh
  }

  async function fetchWithTimeout(url, opts, read) {
    const ctrl = new AbortController();
    let t;
    // Zamanlayıcı yanıt gövdesi okunurken de aktif kalır; gövde takılırsa istek yine kesilir.
    const t0 = Date.now();
    let stage = 'bağlantı'; // bağlantı → gövde: takılmanın başlıklardan önce mi sonra mı olduğunu gösterir
    const abortPromise = new Promise((_, reject) => {
      t = setTimeout(() => {
        ctrl.abort();
        let host = '';
        try {
          const u = new URL(url);
          host = u.hostname.split('.')[0] + (/usher/.test(u.hostname) ? ' master' : /gql/.test(u.hostname) ? ' jeton' : ' playlist');
        } catch (e) { /* yok say */ }
        const err = new Error('The operation was aborted. (' + host + ', ' + stage + ', ' + (Date.now() - t0) + ' ms)');
        err.name = 'AbortError';
        reject(err);
      }, cfg.fetchTimeoutMs);
    });
    const run = (async () => {
      const res = await fetch(url, Object.assign({ credentials: 'omit', cache: 'no-store', signal: ctrl.signal }, opts));
      stage = 'gövde';
      return read ? await read(res) : res;
    })();
    try {
      return await Promise.race([run, abortPromise]);
    } finally {
      clearTimeout(t);
      run.catch(() => {});
    }
  }

  async function gqlRequest(body, usePageHeaders, deviceId, direct) {
    const headers = {
      'Client-ID': cfg.clientId,
      'Content-Type': 'text/plain;charset=UTF-8',
      'X-Device-Id': deviceId,
    };
    if (usePageHeaders && pageHeaders.integrity) {
      headers['Client-Integrity'] = pageHeaders.integrity;
      if (pageHeaders.deviceId) headers['X-Device-Id'] = pageHeaders.deviceId;
      if (pageHeaders.clientVersion) headers['Client-Version'] = pageHeaders.clientVersion;
      if (pageHeaders.sessionId) headers['Client-Session-Id'] = pageHeaders.sessionId;
    }
    // ttvk_direct=1: proxy modülüne "bu isteği proxy'den geçirme" işareti (proxy testi için)
    const url = direct ? cfg.gqlUrl + '?ttvk_direct=1' : cfg.gqlUrl;
    return fetchWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body) }, async (res) => {
      const json = await res.json().catch(() => null);
      return { status: res.status, json };
    });
  }

  function extractToken(resp) {
    const tok = resp.json && resp.json.data && resp.json.data.streamPlaybackAccessToken;
    if (tok && tok.value && tok.signature) return tok;
    return null;
  }

  function describeError(resp) {
    if (!resp.json) return 'HTTP ' + resp.status;
    if (resp.json.errors) return resp.json.errors.map((e) => e.message).join('; ');
    if (resp.json.error) return resp.json.error + ' ' + (resp.json.message || '');
    return 'HTTP ' + resp.status + ' (jeton yok)';
  }

  // Bir oynatıcı türü için oynatma jetonu al.
  async function getAccessToken(channel, playerType, platform, deviceMode, opts) {
    const direct = !!(opts && opts.direct);
    const deviceId = resolveDeviceId(deviceMode);
    const variables = { isLive: true, login: channel, isVod: false, vodID: '', playerType, platform };
    const rawBody = { operationName: 'PlaybackAccessToken_Template', query: cfg.accessTokenQuery, variables };
    const hashBody = {
      operationName: 'PlaybackAccessToken',
      variables,
      extensions: { persistedQuery: { version: 1, sha256Hash: cfg.accessTokenHash } },
    };
    const attempts = [
      ['ham sorgu', rawBody, false],
      ['hash', hashBody, false],
    ];
    if (pageHeaders.integrity) {
      attempts.push(['ham sorgu+integrity', rawBody, true], ['hash+integrity', hashBody, true]);
    }
    const errors = [];
    for (const [label, body, usePage] of attempts) {
      try {
        const resp = await gqlRequest(body, usePage, deviceId, direct);
        const tok = extractToken(resp);
        if (tok) return tok;
        errors.push(label + ': ' + describeError(resp));
      } catch (e) {
        errors.push(label + ': ' + (e && e.name === 'AbortError' ? 'zaman aşımı' : String(e)));
      }
    }
    throw new Error('Jeton alınamadı (' + playerType + '/' + platform + '@' + (deviceMode || 'fresh') + ') → ' + errors.join(' | '));
  }

  // Sayfanın kullandığı usher adresini temel alıp yeni jetonla yedek master URL'i üret.
  function buildUsherUrl(originalMasterUrl, channel, token, candidate) {
    let u;
    try {
      u = new URL(originalMasterUrl);
    } catch (e) {
      u = new URL('https://usher.ttvnw.net/api/channel/hls/' + encodeURIComponent(channel) + '.m3u8');
      u.searchParams.set('allow_source', 'true');
      u.searchParams.set('fast_bread', 'true');
      u.searchParams.set('playlist_include_framerate', 'true');
      u.searchParams.set('player_backend', 'mediaplayer');
    }
    u.searchParams.set('sig', token.signature);
    u.searchParams.set('token', token.value);
    u.searchParams.set('p', String(Math.floor(Math.random() * 9999999)));
    u.searchParams.delete('play_session_id');
    if (candidate.usherPlayerType) u.searchParams.set('player_type', candidate.playerType);
    return u.href;
  }

  async function fetchText(url) {
    return fetchWithTimeout(url, {}, async (res) => {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ← ' + url.split('?')[0]);
      return res.text();
    });
  }

  root.TTV_TWITCH = { getAccessToken, buildUsherUrl, fetchText, pageHeaders };
})(globalThis);
