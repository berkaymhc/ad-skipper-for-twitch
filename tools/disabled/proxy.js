// Proxy desteği: Twitch'in reklam kararını verdiği küçük istekleri (oynatma jetonu, usher
// master playlist, medya playlist'leri) reklamsız bir ülkedeki proxy üzerinden gönderir.
// Video segmentleri her zaman doğrudan gelir; proxy'den sadece birkaç KB/sn geçer.
(function (root) {
  const cfg = root.TTV_CONFIG;
  const T = root.TTV_TWITCH;
  const M = root.TTV_M3U8;
  const log = (level, msg, data) => (root.TTV_LOG ? root.TTV_LOG(level, msg, data) : console.log('[TTV proxy]', msg, data || ''));

  const state = { enabled: false, fallbackDirect: true, scope: 'backup', proxies: [], errors: 0, lastError: null, proxiedRequests: 0 };

  // "host:port", "kullanıcı:şifre@host:port", "http://...", "https://...", "socks5://...", "socks4://..."
  function parseProxyLine(line) {
    let s = line.trim();
    if (!s || s.startsWith('#')) return null;
    let type = 'http';
    const m = /^([a-z0-9]+):\/\//i.exec(s);
    if (m) {
      const scheme = m[1].toLowerCase();
      s = s.slice(m[0].length);
      if (scheme === 'https') type = 'https';
      else if (scheme === 'socks' || scheme === 'socks5') type = 'socks';
      else if (scheme === 'socks4') type = 'socks4';
      else if (scheme !== 'http') throw new Error('Desteklenmeyen proxy türü: ' + scheme);
    }
    s = s.replace(/\/+$/, '');
    let username = '';
    let password = '';
    const at = s.lastIndexOf('@');
    if (at >= 0) {
      const cred = s.slice(0, at);
      s = s.slice(at + 1);
      const c = cred.indexOf(':');
      username = decodeURIComponent(c >= 0 ? cred.slice(0, c) : cred);
      password = decodeURIComponent(c >= 0 ? cred.slice(c + 1) : '');
    }
    const hp = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(s);
    if (!hp) throw new Error('Geçersiz proxy adresi (host:port bekleniyor): ' + line.trim());
    const port = parseInt(hp[2], 10);
    if (port < 1 || port > 65535) throw new Error('Geçersiz port: ' + line.trim());
    return { type, host: hp[1], port, username, password };
  }

  function parseProxyList(text) {
    const proxies = [];
    const errors = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      try {
        const p = parseProxyLine(line);
        if (p) proxies.push(p);
      } catch (e) {
        errors.push(e.message);
      }
    }
    return { proxies, errors };
  }

  function applySettings(s) {
    state.enabled = !!s.proxyEnabled;
    state.fallbackDirect = s.proxyFallbackDirect !== false;
    state.scope = s.proxyScope === 'all' ? 'all' : 'backup';
    const parsed = parseProxyList(s.proxyList);
    state.proxies = parsed.proxies;
    if (parsed.errors.length) log('warn', 'Proxy listesinde hatalı satırlar', parsed.errors);
    if (state.enabled) {
      log('info', 'Proxy ' + (state.proxies.length ? 'etkin: ' + state.proxies.map((p) => p.type + '://' + p.host + ':' + p.port).join(', ') : 'etkin ama liste boş'));
    }
  }

  const defaults = { proxyEnabled: false, proxyList: '', proxyFallbackDirect: true, proxyScope: 'backup' };
  browser.storage.local.get(defaults).then(applySettings);
  browser.storage.onChanged.addListener(() => browser.storage.local.get(defaults).then(applySettings));

  // Hangi istekler proxy'den geçsin?
  // scope 'backup': sadece eklentinin kendi (yedek akış) istekleri proxy'den geçer (tabId -1).
  //   Sayfanın kendi oturumu doğrudan ve tam kalitede kalır; reklam arasında yedek akış
  //   proxy'nin ülkesinden reklamsız alınır. Proxy'den kullanıcı oturum bilgisi geçmez.
  // scope 'all': sayfanın istekleri de proxy'den geçer (oturum baştan reklamsız açılır).
  function shouldProxy(url, tabId) {
    if (url.includes('ttvk_direct=1')) return false; // test için zorla doğrudan
    if (state.scope !== 'all' && typeof tabId === 'number' && tabId !== -1) return false;
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return false;
    }
    const h = u.hostname;
    if (h === 'usher.ttvnw.net' || h === 'gql.twitch.tv') return true;
    if (h.endsWith('.ttvnw.net') || h.endsWith('.live-video.net')) {
      // Playlist'ler evet, video segmentleri hayır.
      if (h.startsWith('video-weaver.') || h.includes('.playlist.') || h.includes('playlist')) return true;
      if (u.pathname.endsWith('.m3u8') || u.pathname.includes('/playlist/')) return true;
    }
    return false;
  }

  function toProxyInfo(p) {
    const info = { type: p.type, host: p.host, port: p.port, failoverTimeout: 5 };
    if (p.type === 'socks' || p.type === 'socks4') {
      info.proxyDNS = true;
      if (p.username) {
        info.username = p.username;
        info.password = p.password;
      }
    } else if (p.type === 'https' && p.username) {
      info.proxyAuthorizationHeader = 'Basic ' + btoa(p.username + ':' + p.password);
    }
    return info;
  }

  browser.proxy.onRequest.addListener(
    (req) => {
      if (!state.enabled || !state.proxies.length || !shouldProxy(req.url, req.tabId)) return { type: 'direct' };
      state.proxiedRequests++;
      const list = state.proxies.map(toProxyInfo);
      if (state.fallbackDirect) list.push({ type: 'direct' });
      return list;
    },
    { urls: ['https://usher.ttvnw.net/*', 'https://gql.twitch.tv/*', 'https://*.ttvnw.net/*', 'https://*.live-video.net/*'] }
  );

  browser.proxy.onError.addListener((err) => {
    state.errors++;
    state.lastError = (err && err.message) || String(err);
    log('warn', 'Proxy hatası', state.lastError);
  });

  // HTTP proxy kimlik doğrulaması
  const authAttempts = new Map();
  browser.webRequest.onAuthRequired.addListener(
    (details) => {
      if (!details.isProxy || !state.enabled) return {};
      const ch = details.challenger || {};
      const p = state.proxies.find((x) => x.host === ch.host && Number(x.port) === Number(ch.port) && x.username);
      if (!p) return {};
      const n = (authAttempts.get(details.requestId) || 0) + 1;
      authAttempts.set(details.requestId, n);
      if (authAttempts.size > 500) authAttempts.clear();
      if (n > 2) {
        log('warn', 'Proxy kullanıcı adı/şifre reddedildi: ' + p.host + ':' + p.port);
        return { cancel: true };
      }
      return { authCredentials: { username: p.username, password: p.password } };
    },
    { urls: ['https://usher.ttvnw.net/*', 'https://gql.twitch.tv/*', 'https://*.ttvnw.net/*', 'https://*.live-video.net/*'] },
    ['blocking']
  );

  // IP'nin son iki hanesi gizlenir (loglar paylaşılabilsin diye); karşılaştırma tam IP ile yapılır.
  function maskIp(ip) {
    return String(ip).replace(/^(\d+\.\d+)\.\d+\.\d+$/, '$1.x.x').replace(/^([0-9a-f]+:[0-9a-f]+):.*$/i, '$1:…');
  }

  function tokenInfo(tok) {
    try {
      const v = JSON.parse(tok.value);
      return { showAds: v.show_ads, serverAds: v.server_ads, hideAds: v.hide_ads, ip: v.user_ip || '?', ipMasked: maskIp(v.user_ip || '?') };
    } catch (e) {
      return { showAds: '?', serverAds: '?', hideAds: '?', ip: '?', ipMasked: '?' };
    }
  }

  // Test: aynı jetonu doğrudan ve proxy üzerinden iste, farkı raporla; proxy'li jetonla
  // playlist çekip reklam var mı bak.
  async function test(channel) {
    const lines = [];
    let ok = false;
    if (!state.enabled) lines.push('⚠ Proxy kapalı; sadece doğrudan bağlantı test edildi.');
    if (state.enabled && !state.proxies.length) lines.push('⚠ Proxy listesi boş.');
    const login = channel || 'twitch';
    let direct;
    try {
      direct = tokenInfo(await T.getAccessToken(login, 'site', 'web', 'fresh', { direct: true }));
      lines.push('Doğrudan: IP ' + direct.ipMasked + ' · Twitch reklam gösterecek mi: ' + (direct.showAds ? 'EVET' : 'HAYIR'));
    } catch (e) {
      lines.push('Doğrudan jeton alınamadı: ' + e.message);
    }
    if (state.enabled && state.proxies.length) {
      const before = state.errors;
      try {
        const tok = await T.getAccessToken(login, 'site', 'web', 'fresh');
        const viaProxy = tokenInfo(tok);
        const ipChanged = direct && viaProxy.ip !== direct.ip;
        lines.push('Proxy ile: IP ' + viaProxy.ipMasked + (ipChanged ? ' (değişti ✓)' : ' (DEĞİŞMEDİ ✗ — proxy kullanılmıyor ya da çalışmıyor)') +
          ' · Twitch reklam gösterecek mi: ' + (viaProxy.showAds ? 'EVET ✗' : 'HAYIR ✓'));
        if (state.errors > before) lines.push('⚠ Proxy hatası: ' + state.lastError + (state.fallbackDirect ? ' (doğrudan bağlantıya düşüldü)' : ''));
        // Gerçek playlist kontrolü (kanal yayındaysa)
        try {
          const url = T.buildUsherUrl(null, login, tok, { playerType: 'site' });
          const variants = M.parseMaster(await T.fetchText(url), url);
          const v = M.pickMatchingVariant(variants, null);
          const a = M.analyze(M.parseMedia(await T.fetchText(v.url)), cfg);
          lines.push('Playlist (' + login + ', ' + v.name + '): ' + (a.adSegments ? 'REKLAMLI ✗ (' + a.adSegments + '/' + a.totalSegments + ')' : 'reklamsız ✓'));
          ok = ipChanged && !viaProxy.showAds && !a.adSegments;
        } catch (e) {
          lines.push('Playlist kontrolü yapılamadı (' + login + ' yayında olmayabilir): ' + e.message);
          ok = ipChanged && !viaProxy.showAds;
        }
      } catch (e) {
        lines.push('Proxy ile jeton alınamadı: ' + e.message);
      }
    }
    log('info', 'Proxy testi:\n  ' + lines.join('\n  '));
    return { ok, lines };
  }

  function status() {
    return { enabled: state.enabled, count: state.proxies.length, errors: state.errors, lastError: state.lastError, proxiedRequests: state.proxiedRequests };
  }

  root.TTV_PROXY = { test, status, parseProxyLine, parseProxyList, shouldProxy };
})(globalThis);
