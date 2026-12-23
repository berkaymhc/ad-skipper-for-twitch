// Ana mantık: Twitch'in HLS playlist yanıtlarını oynatıcıya ulaşmadan yakalar.
// Reklam görülürse aynı yayının reklamsız bir yedek akışını bulup onun segmentlerini
// verir; böylece reklam süresince yayın kesilmeden devam eder. Yedek bulunamazsa
// reklam segmentleri atılır.
(function () {
  const cfg = globalThis.TTV_CONFIG;
  const M = globalThis.TTV_M3U8;
  const T = globalThis.TTV_TWITCH;
  const S = globalThis.TTV_SPLICE;
  const SC = globalThis.TTV_SCORE;

  // ---------- Ayarlar ----------
  const settings = { enabled: true, showBanner: true, debug: false, mainSwap: false, tokenScrub: false, prewarmHover: true, prewarmGate: true, disabledChannels: [] }; // mainSwap/tokenScrub: deneysel, testlerde preroll'u azaltmadı
  function isChannelDisabled(name) {
    if (!settings.enabled) return true;
    const chName = String(name || '').toLowerCase();
    return Array.isArray(settings.disabledChannels) && settings.disabledChannels.some((c) => String(c).toLowerCase() === chName);
  }
  browser.storage.local.get(settings).then((s) => Object.assign(settings, s));
  browser.storage.onChanged.addListener((changes) => {
    const prevDisabled = new Set(Array.isArray(settings.disabledChannels) ? settings.disabledChannels.map((c) => String(c).toLowerCase()) : []);
    for (const k of Object.keys(changes)) settings[k] = changes[k].newValue;
    if (changes.disabledChannels) {
      const nextDisabled = new Set(Array.isArray(settings.disabledChannels) ? settings.disabledChannels.map((c) => String(c).toLowerCase()) : []);
      for (const chName of nextDisabled) {
        if (!prevDisabled.has(chName) && channels.has(chName)) stopWarm(channels.get(chName));
      }
      for (const [tabId, entry] of tabStatus) {
        const chName = entry && entry.status && entry.status.channel;
        if (!chName) continue;
        if (settings.enabled && isChannelDisabled(chName)) {
          notifyTab(tabId, { state: 'whitelisted', channel: chName });
        } else if (entry.status.state === 'whitelisted' && !isChannelDisabled(chName)) {
          notifyTab(tabId, { state: 'idle', channel: chName });
        }
      }
    }
  });

  // ---------- Log ----------
  const logs = [];
  function log(level, msg, data) {
    const entry = { t: new Date().toISOString(), level, msg };
    if (data !== undefined) entry.data = data;
    logs.push(entry);
    if (logs.length > cfg.maxLogEntries) logs.splice(0, logs.length - cfg.maxLogEntries);
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    fn('[TTV]', msg, data !== undefined ? data : '');
  }
  globalThis.TTV_LOG = log;

  // Loglar eklenti yeniden yüklense de kaybolmasın: periyodik olarak diske yaz, açılışta geri yükle.
  let logsDirty = false;
  const origPush = logs.push.bind(logs);
  logs.push = (...items) => {
    logsDirty = true;
    return origPush(...items);
  };
  browser.storage.local.get({ savedLogs: [], savedStats: null }).then((r) => {
    if (Array.isArray(r.savedLogs) && r.savedLogs.length) {
      logs.unshift(...r.savedLogs.slice(-cfg.maxLogEntries), { t: new Date().toISOString(), level: 'info', msg: '──── önceki oturumdan kayıtlar yukarıda ────' });
      if (logs.length > cfg.maxLogEntries) logs.splice(0, logs.length - cfg.maxLogEntries);
    }
    if (r.savedStats && typeof r.savedStats === 'object') {
      for (const k of Object.keys(stats)) {
        const v = r.savedStats[k];
        if (typeof v === 'number' && isFinite(v) && v > 0) stats[k] += v;
      }
      lastSavedStatsJson = JSON.stringify(stats);
    }
  });
  let lastSavedStatsJson = '';
  setInterval(() => {
    const patch = {};
    let dirty = false;
    if (logsDirty) {
      logsDirty = false;
      patch.savedLogs = logs.slice(-cfg.maxLogEntries);
      dirty = true;
    }
    const statsJson = JSON.stringify(stats);
    if (statsJson !== lastSavedStatsJson) {
      lastSavedStatsJson = statsJson;
      patch.savedStats = Object.assign({}, stats);
      dirty = true;
    }
    if (dirty) browser.storage.local.set(patch).catch(() => {});
  }, 10000);
  function debug(msg, data) {
    if (settings.debug) log('debug', msg, data);
  }

  const stats = { adBreaks: 0, cleanAdBreaks: 0, adSeconds: 0, backupPolls: 0, hidePolls: 0, mafSeen: 0, csaiBlocked: 0, playlistsSeen: 0 };

  // Log için etiket satırını kısalt: uzun jetonları ve URL sorgu kısımlarını gizle.
  function redactTag(line) {
    return line
      .replace(/(TOKEN="?)[^",]+/gi, '$1…')
      .replace(/(https?:\/\/[^"?,]+)\?[^",]*/g, '$1?…')
      .slice(0, 900);
  }

  // Akış dışı (oynatıcının ayrı videoda gösterdiği) reklam sinyali: içerik betiğini uyar.
  const lastOverlayNotice = new Map();
  function notifyOverlayAd(tabId) {
    const now = Date.now();
    if (now - (lastOverlayNotice.get(tabId) || 0) < 4000) return;
    lastOverlayNotice.set(tabId, now);
    browser.tabs.sendMessage(tabId, { type: 'ttv-overlay-ad' }).catch(() => {});
  }

  // ---------- Durum ----------
  // medya playlist URL'i -> { channel, variant, tabId, session, vo, secondary }
  //   session: master başına { tl (sanal zaman çizelgesi), tabId, masterUrl, nativeContainer }
  //   vo: bu varyantın çıkış durumu (TTV_SPLICE.createVariantOut)
  const mediaInfo = new Map();
  // kanal -> kanal durumu
  const channels = new Map();
  // tabId -> son bildirilen durum
  const tabStatus = new Map();

  function getChannel(name) {
    let ch = channels.get(name);
    if (!ch) {
      ch = {
        name,
        masterUrl: null,
        masterLoadedAt: 0,
        tokens: new Map(), // adayAnahtarı -> { token, at }
        backupMasters: new Map(), // adayAnahtarı -> { variants, at }
        warmFails: new Map(), // hazır aday anahtarı -> art arda geçici hata sayısı
        winner: null, // temiz bulunan aday
        probing: null,
        lastProbeAt: 0,
        inAd: false,
        adStartedAt: 0,
        adIsPreroll: false,
        adHadHide: false, // bu reklam aralığında en az bir kez perde/reklam gösterildi mi?
        seenTagIds: new Set(),
        cleanPolls: 0,
        session: null, // son ana master oturumu (nativeContainer için)
        scorer: SC.createScorer({ responseBudgetMs: cfg.responseBudgetMs }), // aday başarı puanı
        containerOf: new Map(), // aday (hazır eki olmadan) -> 'ts' | 'fmp4' | 'unknown'
      };
      channels.set(name, ch);
    }
    return ch;
  }

  const candKey = (c) =>
    c.playerType + '/' + c.platform + (c.device && c.device !== 'fresh' ? '@' + c.device : '') + (c.warm ? '#hazır' : '');
  // Puanlama anahtarı: hazır oturum ile normal aday aynı kaynağı paylaşır.
  const baseCandKey = (c) => candKey(Object.assign({}, c, { warm: false }));
  const vkey = (v) => (v ? (v.height || 0) + 'p' + Math.round(v.frameRate || 0) : '0p0');

  // Adayları başarı geçmişine göre sırala (puanlama kapalıysa/geçmiş yoksa sıra değişmez).
  function rankCandidates(ch, list, nativeContainer) {
    if (!ch || !ch.scorer) return list;
    return ch.scorer.rank(list, baseCandKey, {
      nativeContainer: nativeContainer || (ch.session && ch.session.nativeContainer) || 'unknown',
      containerOf: (c) => ch.containerOf.get(baseCandKey(c)) || 'unknown',
      enabled: cfg.adaptiveScoring !== false,
    });
  }

  // Her aday, config'teki her cihaz kimliği moduyla ayrı bir aday olur.
  function expandCandidates(list) {
    const out = [];
    for (const c of list) for (const d of cfg.deviceModes) out.push(Object.assign({}, c, { device: d }));
    return out;
  }

  function stripQuery(url) {
    const i = url.indexOf('?');
    return i >= 0 ? url.slice(0, i) : url;
  }

  function lookupMedia(url) {
    return mediaInfo.get(url) || mediaInfo.get(stripQuery(url)) || null;
  }

  // ---------- Sekme bildirimi ----------
  function notifyTab(tabId, status) {
    if (tabId < 0) return;
    const prev = tabStatus.get(tabId);
    const key = JSON.stringify(status);
    // Aynı durum tekrar gönderilmez; ama sayfa o an yükleniyorsa ilk mesaj kaybolabilir
    // (test: fanderr'de perde hiç kapanmadı). Bu yüzden aynı durumu da 3 sn'de bir yenile.
    if (prev && prev.key === key && Date.now() - prev.at < 3000) return;
    tabStatus.set(tabId, { key, status, at: Date.now() });
    browser.tabs.sendMessage(tabId, { type: 'ttv-status', status }).catch(() => {
      // İçerik betiği henüz hazır değil: bir sonraki yoklamada yeniden denensin.
      const cur = tabStatus.get(tabId);
      if (cur && cur.key === key) cur.at = 0;
    });
  }

  // ---------- Yanıt filtresi ----------
  function interceptResponse(details, transform) {
    let filter;
    try {
      filter = browser.webRequest.filterResponseData(details.requestId);
    } catch (e) {
      log('error', 'filterResponseData kullanılamadı', String(e));
      return;
    }
    const decoder = new TextDecoder('utf-8');
    const encoder = new TextEncoder();
    let text = '';
    filter.ondata = (ev) => {
      text += decoder.decode(ev.data, { stream: true });
    };
    filter.onstop = async () => {
      text += decoder.decode();
      let out = text;
      try {
        const r = await transform(text);
        if (typeof r === 'string') out = r;
      } catch (e) {
        log('error', 'Playlist işlenirken hata', String(e && e.stack ? e.stack : e));
      }
      try {
        filter.write(encoder.encode(out));
      } catch (e) {
        /* istek iptal edilmiş olabilir */
      }
      filter.close();
    };
    filter.onerror = () => {
      debug('Filtre hatası', filter.error);
    };
  }

  // ---------- Master playlist ----------
  // Sayfanın jetonundaki reklam bayrakları (URL'deki token JSON'u).
  function tokenFlags(url) {
    try {
      const tok = JSON.parse(new URL(url).searchParams.get('token') || '{}');
      return { show_ads: tok.show_ads, hide_ads: tok.hide_ads, server_ads: tok.server_ads, turbo: tok.turbo, subscriber: tok.subscriber };
    } catch (e) {
      return {};
    }
  }

  function safeB64(v) {
    try {
      return atob(v).slice(0, 300);
    } catch (e) {
      return v.slice(0, 80);
    }
  }

  // Ana oturum takası: sayfanın ilk master isteğini, eklentinin kendi aldığı (çerezsiz, yeni cihaz
  // kimlikli) jetonla açılan bir oturuma yönlendirir. Testlerde böyle açılan oturumlara preroll
  // gelmedi; sayfanın kendi oturumuna ise sıkça geliyor.
  async function swapMaster(details, channelName) {
    const flags = tokenFlags(details.url);
    if (flags.hide_ads === true || flags.show_ads === false || flags.turbo === true) {
      debug('Takas gerekmedi (jeton zaten reklamsız): ' + channelName, flags);
      return {};
    }
    const spec = cfg.mainSwap;
    const started = Date.now();
    try {
      const token = await T.getAccessToken(channelName, spec.playerType, spec.platform, 'fresh');
      // Sayfanın usher parametrelerini taşıma (reklam bağlamı içerebilirler); sadece codec listesini al.
      const orig = new URL(details.url);
      const params = {};
      for (const [k, v] of orig.searchParams) if (k !== 'token' && k !== 'sig') params[k] = k === 'acmb' ? safeB64(v) : v.slice(0, 60);
      debug('Sayfanın usher parametreleri', params);
      const url = new URL(T.buildUsherUrl(null, channelName, token, spec));
      if (orig.searchParams.get('supported_codecs')) url.searchParams.set('supported_codecs', orig.searchParams.get('supported_codecs'));
      url.searchParams.set('ttvk_swap', '1');
      const mine = tokenFlags(url.href);
      log('info', 'Ana oturum takas edildi: ' + channelName + ' → ' + spec.playerType + '/' + spec.platform + ' (' + (Date.now() - started) + ' ms)', {
        sayfa: flags,
        yeni: { show_ads: mine.show_ads, server_ads: mine.server_ads },
      });
      return { redirectUrl: url.href };
    } catch (e) {
      log('warn', 'Ana oturum takası başarısız, sayfanın oturumu kullanılıyor: ' + channelName, String(e.message || e));
      return {};
    }
  }

  function onMasterRequest(details) {
    if (!settings.enabled || details.tabId < 0) return;
    const m = /\/channel\/hls\/([^/?]+)\.m3u8/i.exec(details.url);
    if (!m) return;
    const channelName = decodeURIComponent(m[1]).toLowerCase();
    if (isChannelDisabled(channelName)) {
      if (settings.enabled) notifyTab(details.tabId, { state: 'whitelisted', channel: channelName });
      if (channels.has(channelName)) stopWarm(channels.get(channelName));
      return;
    }
    debug('Master isteği: ' + channelName);
    if (settings.mainSwap && !details.url.includes('ttvk_swap=1')) {
      // Yönlendirilen istek bu dinleyiciye tekrar gelir ve aşağıdaki normal yoldan işlenir.
      return swapMaster(details, channelName);
    }
    // Ana oynatıcı mı, yoksa reklam sırasında açılan küçük "picture-by-picture" oynatıcısı mı?
    let playerType = '';
    try {
      playerType = JSON.parse(new URL(details.url).searchParams.get('token') || '{}').player_type || '';
    } catch (e) {
      /* yok say */
    }
    const secondary = cfg.secondaryPlayerTypes.includes(playerType);
    interceptResponse(details, (text) => {
      const variants = M.parseMaster(text, details.url);
      if (!variants.length) return null;
      const ch = getChannel(channelName);
      // Her master yanıtı kendi sanal zaman çizelgesini (oturum) açar; sekmeler birbirine karışmaz.
      const session = { tl: S.createTimeline(), tabId: details.tabId, masterUrl: details.url, nativeContainer: 'unknown' };
      if (secondary) {
        // Ana oturumun durumuna (yedek, hazır oturumlar) dokunma; sadece playlist'lerini tanı.
        for (const v of variants) {
          const info = { channel: channelName, variant: v, tabId: details.tabId, session, vo: S.createVariantOut(), secondary: true };
          mediaInfo.set(v.url, info);
          mediaInfo.set(stripQuery(v.url), info);
        }
        ch.secondaryVariants = variants;
        ch.secondaryAt = Date.now();
        log('info', 'İkincil oynatıcı açıldı (' + playerType + '): ' + channelName, variants.map((v) => v.name).join(', '));
        return null;
      }
      ch.masterUrl = details.url;
      ch.masterLoadedAt = Date.now();
      ch.session = session;
      // Reklam sırasında oynatıcı master'ı yeniden yüklerse (hata kurtarma) reklam durumu, temiz
      // kazanan ve hazır oturumlar korunur; yoksa sonradan bulunan temiz yedek hiç kullanılmıyordu.
      const midAd = ch.inAd && Date.now() - ch.adStartedAt < 180000;
      if (midAd) {
        log('info', 'Reklam sırasında master yeniden yüklendi: ' + channelName + ' (kazanan korunuyor: ' + (ch.winner ? candKey(ch.winner) : '-') + ')');
      } else {
        ch.inAd = false;
        ch.adHadHide = false;
        ch.winner = null; // yeni oturum: önceki temiz aday geçerli olmayabilir
      }
      // Önceden ısıtılmış (ana oturumdan önce açılmış) oturumlar korunur: reklam bloğu başladığında
      // onlar temiz kalıyor. Diğer önbellekler temizlenir.
      const keepWarm = ch.warmTimer && (midAd || Date.now() - (ch.prewarmedAt || 0) < cfg.prewarmTtlMs);
      if (keepWarm) {
        const warmKeys = new Set(warmCandidates().map(candKey));
        if (midAd && ch.winner) warmKeys.add(candKey(ch.winner));
        for (const k of Array.from(ch.tokens.keys())) if (!warmKeys.has(k)) ch.tokens.delete(k);
        for (const k of Array.from(ch.backupMasters.keys())) if (!warmKeys.has(k)) ch.backupMasters.delete(k);
        ch.lastPollAt = Date.now();
        ch.warmLight = false; // kanal açıldı: sonraki tikte diğer hazır oturumlar da açılır
        log('info', 'Önceden ısıtılmış oturumlar korunuyor: ' + channelName + ' (' + Math.round((Date.now() - ch.prewarmedAt) / 1000) + ' sn önce açıldı)');
      } else {
        stopWarm(ch);
        ch.tokens.clear();
        ch.backupMasters.clear();
      }
      for (const v of variants) {
        const info = { channel: channelName, variant: v, tabId: details.tabId, session, vo: S.createVariantOut(), secondary: false };
        mediaInfo.set(v.url, info);
        mediaInfo.set(stripQuery(v.url), info);
      }
      // Bellek şişmesin
      if (mediaInfo.size > 2000) {
        const keys = Array.from(mediaInfo.keys()).slice(0, mediaInfo.size - 1000);
        for (const k of keys) mediaInfo.delete(k);
      }
      log('info', 'Yayın açıldı: ' + channelName, variants.map((v) => v.name + ' ' + v.codecs).join(', '));
      notifyTab(details.tabId, { state: 'idle', channel: channelName });
      return null; // master'a dokunmuyoruz
    });
    // Açılış kapısı: kanal için önceden açılmış oturum yoksa, ana oturum başlamadan önce
    // yedek oturumları aç ve ilk playlist'lerini al (kısa bir gecikme pahasına).
    //  - Abone/Turbo jetonu (reklam zaten yok): kapı yok, 0 ms bekleme.
    //  - Sayfanın GQL jeton isteği zaten ön ısıtmayı başlattıysa (jeton → usher ~150-400 ms) kalan
    //    bütçe kadar, ilk TEMİZ hazır oturum gelene dek beklenir; hepsini beklemeyiz.
    //  - Bütçe, ilk temiz sonucun hareketli ortalamasından (EWMA) türetilir.
    if (!secondary && settings.prewarmGate) {
      const ch = getChannel(channelName);
      const f = tokenFlags(details.url);
      if (f.hide_ads === true || f.show_ads === false || f.turbo === true || f.server_ads === false) {
        stopWarm(ch);
        debug('Açılış kapısı atlandı (jeton reklamsız): ' + channelName, f);
        return;
      }
      const budget = Math.max(400, Math.min(cfg.prewarmGateMaxMs, Math.round(1.5 * ewmaFirstCleanMs)));
      const started = Date.now();
      let wait;
      if (ch.warmTimer && ch.warmFirst && Date.now() - (ch.prewarmedAt || 0) < cfg.prewarmTtlMs) {
        const remain = budget - (Date.now() - (ch.prewarmedAt || 0));
        if (remain <= 0) return;
        wait = withTimeout(ch.warmFirst, remain);
      } else {
        wait = prewarm(channelName, 'kapı').then((h) => withTimeout(h ? h.first : null, budget));
      }
      return wait.then((r) => {
        log('info', 'Açılış kapısı: ' + channelName + ' ' + (Date.now() - started) + ' ms bekletildi' + (r === '__timeout__' ? ' (süre doldu)' : r ? ' (temiz oturum hazır)' : ' (temiz oturum yok)') + ', bütçe ' + budget + ' ms');
        return {};
      });
    }
  }

  // İlk temiz hazır oturumun açılma süresinin hareketli ortalaması (açılış kapısı bütçesi için).
  let ewmaFirstCleanMs = 1200;
  function noteFirstClean(ms) {
    ewmaFirstCleanMs = 0.3 * Math.max(0, ms) + 0.7 * ewmaFirstCleanMs;
  }

  // Bir kanal için yedek oturumları ana oturumdan ÖNCE aç (imleç kanal bağlantısına gelince,
  // sayfanın jeton isteğinde ya da açılış kapısında). Reklam bloğu başlamadan açılmış oturumlar
  // reklamı almıyor. Dönüş: { first, done } (bkz. startWarm) ya da ön ısıtma yapılmadıysa null.
  const prewarmOrder = [];
  async function prewarm(name, why) {
    name = String(name || '').toLowerCase();
    if (!/^[a-z0-9_]{2,25}$/.test(name)) return null;
    if (isChannelDisabled(name)) return null;
    // Reklam atlatılırken kenar çubuğundaki imleç gezintileri oynatmayla ağı çekiştirmesin.
    if (why === 'imleç' && anyInAd()) {
      debug('İmleç ön ısıtması atlandı (reklam atlatılıyor): ' + name);
      return null;
    }
    const ch = getChannel(name);
    ch.lastPollAt = Date.now();
    if (ch.warmTimer) return ch.warmFirst ? { first: ch.warmFirst, done: ch.warmDone } : null; // zaten izleniyor
    // Aynı anda en fazla N kanal ısıtılsın (en eskisi kapanır)
    const i = prewarmOrder.indexOf(name);
    if (i >= 0) prewarmOrder.splice(i, 1);
    prewarmOrder.push(name);
    while (prewarmOrder.length > cfg.prewarmMaxChannels) {
      const old = getChannel(prewarmOrder.shift());
      // Etkin (son 60 sn'de yoklanan) bir yayının hazır oturumlarını kapatma.
      if (!old.masterUrl || Date.now() - old.lastPollAt > 60000) stopWarm(old);
    }
    ch.prewarmedAt = Date.now();
    ch.warmLight = why === 'imleç';
    const h = startWarm(ch, null);
    h.done.then((results) => log('info', 'Ön ısıtma (' + why + '): ' + name, results.join(' | ')));
    return h;
  }

  // ---------- Yedek akış ----------
  async function getToken(ch, cand, forceFresh) {
    const key = candKey(cand);
    const cached = ch.tokens.get(key);
    if (!forceFresh && cached && Date.now() - cached.at < cfg.tokenTtlMs) return cached.token;
    const token = await T.getAccessToken(ch.name, cand.playerType, cand.platform, cand.device);
    ch.tokens.set(key, { token, at: Date.now() });
    ch.backupMasters.delete(key);
    return token;
  }

  async function getBackupVariants(ch, cand, forceFresh) {
    const key = candKey(cand);
    const cached = ch.backupMasters.get(key);
    if (!forceFresh && cached) return cached.variants;
    const token = await getToken(ch, cand, forceFresh);
    const url = T.buildUsherUrl(ch.masterUrl, ch.name, token, cand);
    const text = await T.fetchText(url);
    const variants = M.parseMaster(text, url);
    if (!variants.length) throw new Error('Yedek master boş (' + key + ')');
    ch.backupMasters.set(key, { variants, at: Date.now() });
    return variants;
  }

  // Adayın sonucunu puanlayıcıya işle (kanal başına; hazır oturum ile normal aday aynı anahtarı paylaşır).
  function recordCandidate(ch, cand, outcome, started, parsed) {
    if (!ch.scorer) return; // diagnose geçici kopyası
    if (parsed) ch.containerOf.set(baseCandKey(cand), S.containerOf(parsed));
    ch.scorer.record(baseCandKey(cand), outcome, { latencyMs: Date.now() - started, breakId: ch.adStartedAt || 0 });
  }

  // Bir adayı dene: temizse { cand, variant, parsed } döner, reklamlıysa null.
  async function tryCandidate(ch, cand, targetVariant, forceFresh) {
    const key = candKey(cand);
    const started = Date.now();
    let parsed = null;
    try {
      const variants = await getBackupVariants(ch, cand, forceFresh);
      const variant = M.pickMatchingVariant(variants, targetVariant);
      if (!variant) throw new Error('Uygun varyant yok (' + key + ')');
      const text = await T.fetchText(variant.url);
      parsed = M.parseMedia(text);
      const a = M.analyze(parsed, cfg);
      if (a.adSegments > 0) {
        debug('Aday reklamlı: ' + key, a);
        recordCandidate(ch, cand, 'ad', started, parsed);
        return null;
      }
      if (parsed.segments.length === 0) {
        debug('Aday boş playlist verdi: ' + key, a);
        recordCandidate(ch, cand, 'error', started, null);
        return null;
      }
      recordCandidate(ch, cand, 'clean', started, parsed);
      return { cand, variant, parsed };
    } catch (e) {
      recordCandidate(ch, cand, e && e.name === 'AbortError' ? 'timeout' : 'error', started, null);
      throw e;
    }
  }

  async function probeAll(ch, targetVariant, preroll, quick, nativeContainer) {
    // Geçmiş başarıya göre sıralanır (geçmiş yoksa config sırası); hızlı yoklama en iyi adayları dener.
    let list = rankCandidates(ch, expandCandidates(preroll ? cfg.backupCandidates.preroll : cfg.backupCandidates.midroll), nativeContainer);
    if (quick) {
      // Hızlı yoklama: sadece en olası adaylar, sık aralıkla (sessizce; sadece bulursa loglar)
      list = list.slice(0, cfg.fastProbeCount);
      ch.lastFastProbeAt = Date.now();
    } else {
      ch.lastProbeAt = Date.now();
    }
    const started = Date.now();
    // Hepsi paralel başlar; öncelik sırasına göre ilk temiz olan kazanır.
    const runs = list.map((cand) =>
      tryCandidate(ch, cand, targetVariant, true).then(
        (r) => ({ cand, r }),
        (e) => ({ cand, err: String(e && e.message ? e.message : e) })
      )
    );
    // İlk temiz sonuç gelince yalnızca kısa bir süre daha yüksek öncelikli adayları bekle; sıralı
    // await yavaş/takılan bir adayın arkasında temiz sonucu saniyelerce bekletiyordu.
    const done = new Array(list.length).fill(null);
    const tracked = runs.map((p, i) => p.then((res) => (done[i] = res)));
    const all = Promise.all(tracked);
    const hit = await Promise.race([all.then(() => null), firstHit(tracked.map((p) => p.then((res) => (res.r ? res : null))))]);
    if (hit) await Promise.race([all, new Promise((r) => setTimeout(r, cfg.probeGraceMs || 700))]);
    const summary = [];
    for (let i = 0; i < list.length; i++) {
      const res = done[i];
      const key = candKey(list[i]);
      if (!res) {
        summary.push(key + ': bekleniyor');
        continue;
      }
      if (res.r) {
        summary.push(key + ': TEMİZ');
        ch.winner = res.cand;
        log('info', 'Reklamsız yedek akış bulundu: ' + key + ' (' + res.r.variant.name + ', ' + (Date.now() - started) + ' ms)', summary.join(' | '));
        return res.r;
      }
      summary.push(key + ': ' + (res.err ? 'HATA ' + res.err : 'reklamlı'));
    }
    if (quick) debug('Hızlı yoklama: temiz yok', summary.join(' | '));
    else log('warn', 'Reklamsız yedek akış bulunamadı (' + (preroll ? 'preroll' : 'midroll') + ')', summary.join(' | '));
    return null;
  }

  // ---------- Önceden açılan (hazır) yedek oturumlar ----------
  // Reklam anında açılan yeni oturum hemen kendi açılış reklamını alıyor. Bu yüzden yayın
  // açıldıktan biraz sonra birkaç yedek oturum açıp canlı tutuyoruz; reklam arası geldiğinde
  // bunlar kendi reklamlarını çoktan bitirmiş olur.
  // ch.warmLight: imleçle ön ısıtmada yalnızca ilk aday (ağ yükü az); kanal açılınca hepsi.
  function warmCandidates(ch, nativeContainer) {
    const all = cfg.warmCandidates.map((c) => Object.assign({}, c, { device: 'fresh', warm: true }));
    // Kanal verilmişse (canlı kullanım) geçmiş başarıya göre sırala; imleç ön ısıtmasında en iyisi seçilir.
    const ranked = ch ? rankCandidates(ch, all, nativeContainer) : all;
    return ch && ch.warmLight ? ranked.slice(0, 1) : ranked;
  }

  function stopWarm(ch) {
    if (ch.warmTimer) clearInterval(ch.warmTimer);
    ch.warmTimer = null;
    ch.warmLight = false;
    ch.warmGen = (ch.warmGen || 0) + 1;
    ch.warmFirst = null;
    ch.warmDone = null;
    ch.warmFails.clear();
    for (const wc of warmCandidates()) {
      ch.backupMasters.delete(candKey(wc));
      ch.tokens.delete(candKey(wc));
    }
  }

  function maybeStartWarm(ch, info) {
    if (ch.warmTimer) {
      if (!ch.warmTarget) ch.warmTarget = info.variant; // ön ısıtmada hedef kalite bilinmiyordu
      return;
    }
    if (!cfg.warmCandidates.length || ch.inAd || !ch.masterUrl) return;
    if (Date.now() - ch.masterLoadedAt < cfg.warmStartDelayMs) return;
    log('info', 'Hazır yedek oturumlar açılıyor: ' + ch.name, warmCandidates().map(candKey).join(', '));
    startWarm(ch, info.variant);
  }

  // Hazır oturumları başlat. Dönüş: { first, done }
  //   first: İLK temiz hazır oturum bulunur bulunmaz çözülür ({ cand, variant, parsed }); hiçbiri temiz
  //          değilse/hepsi hata verirse null. Açılış kapısı yalnızca buna bekler.
  //   done:  ilk tikteki tüm adaylar bitince durum satırları dizisi (log / warmState için).
  function startWarm(ch, target) {
    ch.warmTarget = target;
    ch.warmState = new Map();
    const gen = (ch.warmGen = (ch.warmGen || 0) + 1);
    const probe = async (wc) => {
      const key = candKey(wc);
      let status;
      let hit = null;
      try {
        hit = await tryCandidate(ch, wc, ch.warmTarget, false);
        if (ch.warmGen !== gen) {
          // Yalnızca ön ısıtma durdurulduysa önbelleği sil; yeni nesil çalışıyorsa onun önbelleğine dokunma.
          if (!ch.warmTimer) {
            ch.backupMasters.delete(key);
            ch.tokens.delete(key);
            ch.warmFails.delete(key);
          }
          return { line: key + ': iptal', hit: null };
        }
        status = hit ? 'temiz' : 'reklamlı';
        ch.warmFails.delete(key);
      } catch (e) {
        if (ch.warmGen !== gen) {
          if (!ch.warmTimer) {
            ch.backupMasters.delete(key);
            ch.tokens.delete(key);
            ch.warmFails.delete(key);
          }
          return { line: key + ': iptal', hit: null };
        }
        const msg = String(e && e.message ? e.message : e);
        // Kalıcı HTTP hatası (oturum/jeton geçersiz) hemen; geçici hata (iptal, zaman aşımı)
        // art arda birkaç kez olursa oturum önbellekten atılır (sonraki tikte yeniden açılır).
        const permanent = /HTTP (401|403|404|410)\b/.test(msg);
        const maxFails = cfg.warmMaxConsecutiveErrors || 2;
        const fails = (ch.warmFails.get(key) || 0) + 1;
        ch.warmFails.set(key, fails);
        if (permanent || fails >= maxFails) {
          status = 'hata (' + msg.slice(0, 80) + ')';
          ch.backupMasters.delete(key);
          ch.tokens.delete(key);
          ch.warmFails.delete(key);
        } else {
          status = 'hata [' + fails + '/' + maxFails + '] (' + msg.slice(0, 80) + ')';
        }
      }
      if (ch.warmState.get(key) !== status) {
        ch.warmState.set(key, status);
        if (ch.masterUrl) log('info', 'Hazır yedek ' + key + ': ' + status);
      }
      return { line: key + ': ' + status, hit };
    };
    const tick = () => {
      if (ch.warmGen !== gen) return { first: Promise.resolve(null), done: Promise.resolve([]) };
      if (Date.now() - ch.lastPollAt > 60000) {
        log('info', (ch.masterUrl ? 'Yayın izlenmiyor' : 'Ön ısıtılan kanal açılmadı') + ', hazır yedek oturumlar kapatıldı: ' + ch.name);
        stopWarm(ch);
        return { first: Promise.resolve(null), done: Promise.resolve([]) };
      }
      if (ch.inAd) return { first: Promise.resolve(null), done: Promise.resolve([]) }; // reklam sırasında getCleanBackup zaten kontrol ediyor
      const runs = warmCandidates(ch).map(probe);
      return {
        first: firstHit(runs.map((p) => p.then((r) => r.hit))),
        done: Promise.all(runs).then((rs) => rs.map((r) => r.line)),
      };
    };
    ch.warmTimer = setInterval(tick, cfg.warmKeepAliveMs);
    const t0 = Date.now();
    const h = tick();
    // Yalnızca ilk (açılış) tikin ilk temiz süresi bütçeyi besler; canlı tutma tikleri hızlıdır ve yanıltır.
    h.first.then((r) => {
      if (r && ch.warmGen === gen) noteFirstClean(Date.now() - t0);
    });
    ch.warmFirst = h.first;
    ch.warmDone = h.done;
    return h;
  }

  async function getCleanBackup(ch, info, preroll) {
    // Önce bilinen temiz adayı dene (her poll'da güncel playlist gerekli).
    if (ch.winner) {
      try {
        let r;
        try {
          r = await tryCandidate(ch, ch.winner, info.variant, false);
        } catch (e) {
          // Geçici iptal/zaman aşımı kazananı hemen düşürmesin: bir kez daha dene.
          if (!(e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || e))))) throw e;
          debug('Önceki yedek akış geçici hata verdi, yeniden deneniyor: ' + candKey(ch.winner), String(e.message || e));
          r = await tryCandidate(ch, ch.winner, info.variant, false);
        }
        if (r) return r;
        log('info', 'Önceki yedek akışa da reklam geldi: ' + candKey(ch.winner));
      } catch (e) {
        log('warn', 'Önceki yedek akış hatası: ' + candKey(ch.winner), String(e.message || e));
      }
      ch.winner = null;
    }
    // Sonra hazır oturumlar.
    if (ch.warmTimer) {
      // Yalnızca zaten açılmış hazır oturumlar: reklam sırasında yeni açılan oturum reklamı alır,
      // üstelik yavaş ağda süreyi doldurur. İlk temiz cevap beklenmeden kullanılır (hepsini bekleme).
      const all = warmCandidates(ch, info.session && info.session.nativeContainer);
      const opened = all.filter((wc) => ch.backupMasters.has(candKey(wc)));
      const hit = await firstHit((opened.length ? opened : all).map((wc) =>
        tryCandidate(ch, wc, info.variant, false).catch((e) => {
          debug('Hazır yedek hatası: ' + candKey(wc), String(e.message || e));
          return null;
        })
      ));
      if (hit) {
        ch.winner = hit.cand;
        log('info', 'Hazır yedek oturum reklamsız, ona geçiliyor: ' + candKey(hit.cand) + ' (' + hit.variant.name + ')');
        return hit;
      }
      if (!ch.warmMissLogged) {
        ch.warmMissLogged = true;
        log('info', 'Hazır yedek oturumların hepsinde de reklam var');
      }
    }
    if (ch.probing) {
      const pr = await ch.probing;
      return pr || trySecondaryBackup(ch, info.variant);
    }
    let quick = false;
    if (Date.now() - ch.lastProbeAt < cfg.reprobeIntervalMs) {
      if (Date.now() - (ch.lastFastProbeAt || 0) < cfg.fastProbeIntervalMs) {
        return trySecondaryBackup(ch, info.variant);
      }
      quick = true;
    }
    ch.probing = probeAll(ch, info.variant, preroll, quick, info.session && info.session.nativeContainer).finally(() => {
      ch.probing = null;
    });
    const probed = await ch.probing;
    return probed || trySecondaryBackup(ch, info.variant);
  }

  // Sayfanın reklam arasında sağ üstte açtığı ikincil (picture-by-picture) oynatıcı genelde temiz canlı akıştır.
  // Tüm yüksek kaliteli yedekler reklamlıysa siyah perde yerine bu canlı akışı (360p) kullan.
  async function trySecondaryBackup(ch, targetVariant) {
    if (!ch.secondaryVariants || !ch.secondaryVariants.length) return null;
    if (Date.now() - (ch.secondaryAt || 0) > 180000) return null;
    const variant = M.pickMatchingVariant(ch.secondaryVariants, targetVariant);
    if (!variant) return null;
    try {
      const text = await T.fetchText(variant.url);
      const parsed = M.parseMedia(text);
      const a = M.analyze(parsed, cfg);
      if (a.adSegments > 0 || parsed.segments.length === 0) return null;
      if (!ch.secondaryBackupLogged) {
        ch.secondaryBackupLogged = true;
        log('info', 'İkincil (PbP) canlı akışı reklamsız, perde yerine ona geçiliyor (' + variant.name + ')');
      }
      return { cand: { playerType: 'pbp-live', platform: 'page' }, variant, parsed };
    } catch (e) {
      debug('İkincil oynatıcı yedeği hatası', String(e && e.message ? e.message : e));
      return null;
    }
  }

  // Teşhis: reklam beklemeden tüm yedek türleri dener, sonucu raporlar (oynatmayı etkilemez).
  async function diagnose(channelName) {
    const live = channels.get(channelName);
    if (!live || !live.masterUrl) throw new Error('Bu yayının master playlist\'i henüz görülmedi; sayfayı yenile.');
    // Canlı kanalın jeton/yedek master önbelleğine dokunma: geçici bir kopyada çalış.
    const ch = { name: live.name, masterUrl: live.masterUrl, tokens: new Map(), backupMasters: new Map() };
    const seen = new Set();
    const all = expandCandidates(
      [{ playerType: 'site', platform: 'web' }].concat(cfg.backupCandidates.preroll, cfg.backupCandidates.midroll)
    ).filter((c) => (seen.has(candKey(c)) ? false : seen.add(candKey(c))));
    const target = { height: 1080, frameRate: 60, codecs: 'avc1' };
    const probe = async (cand) => {
      const key = candKey(cand);
      const t0 = Date.now();
      try {
        const variants = await getBackupVariants(ch, cand, true);
        const variant = M.pickMatchingVariant(variants, target);
        const parsed = M.parseMedia(await T.fetchText(variant.url));
        const a = M.analyze(parsed, cfg);
        const ms = Date.now() - t0;
        let showAds = '?';
        try {
          showAds = JSON.parse(ch.tokens.get(key).token.value).show_ads ? 'evet' : 'hayır';
        } catch (e) { /* yok say */ }
        return { key, ok: true, ads: a.adSegments > 0, text: key + ': ' + (a.adSegments > 0 ? 'REKLAMLI (' + a.adSegments + '/' + a.totalSegments + ')' : 'temiz') + ', en iyi kalite ' + variant.name + ', jeton show_ads=' + showAds + ', ' + ms + ' ms' };
      } catch (e) {
        return { key, ok: false, text: key + ': HATA ' + (e.message || e) };
      }
    };
    // Sınırlı eşzamanlılık: küçük bir işçi havuzu; sonuçlar aday sırasını korur.
    const results = new Array(all.length);
    let next = 0;
    const worker = async () => {
      while (next < all.length) {
        const i = next++;
        results[i] = await probe(all[i]);
      }
    };
    const workers = [];
    for (let w = 0; w < Math.max(1, Math.min(cfg.diagnoseConcurrency || 2, all.length)); w++) workers.push(worker());
    await Promise.all(workers);
    log('info', 'Teşhis (' + channelName + '):\n  ' + results.map((r) => r.text).join('\n  '));
    return results;
  }

  // Sözlerden ilk dolu (truthy) sonucu döndürür; hiçbiri yoksa hepsi bitince null.
  function firstHit(promises) {
    return new Promise((resolve) => {
      let left = promises.length;
      if (!left) return resolve(null);
      for (const p of promises) {
        p.then((r) => {
          if (r) resolve(r);
          else if (--left === 0) resolve(null);
        }, () => {
          if (--left === 0) resolve(null);
        });
      }
    });
  }

  function withTimeout(promise, ms) {
    let t;
    const timer = new Promise((resolve) => {
      t = setTimeout(() => resolve('__timeout__'), ms);
    });
    return Promise.race([promise, timer]).finally(() => clearTimeout(t));
  }

  // ---------- Medya playlist ----------
  const tabBuffer = new Map(); // tabId -> { ahead (sn), at } — reklam sırasında içerik betiği bildirir
  const lastDebugSummary = new Map();
  function debugSummary(text, url) {
    if (!settings.debug) return;
    const key = stripQuery(url);
    const now = Date.now();
    if (now - (lastDebugSummary.get(key) || 0) < 20000) return;
    lastDebugSummary.set(key, now);
    const info = lookupMedia(url);
    const titles = Array.from(new Set((text.match(/#EXTINF:[^\n]*/g) || []).map((l) => l.slice(l.indexOf(',') + 1))));
    const seq = /#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(text);
    const daterangeClasses = Array.from(new Set((text.match(/CLASS="[^"]*"/g) || [])));
    debug('Playlist özeti: ' + (info ? info.channel + ' ' + info.variant.name : 'bilinmeyen ' + key.slice(-40)), {
      sira: seq ? seq[1] : '?',
      segmentBasliklari: titles,
      daterange: daterangeClasses,
    });
  }

  // Ana akışın (native) zaman çizelgesindeki kaynağı. Anahtar oturum başına sabittir: kalite (varyant)
  // değişimi yeni bir kaynak/epoch ve DISCONTINUITY açmasın; varyantlar variantKey ile ayrılır.
  const nativeSrcOf = (info) => ({ kind: 'native', key: 'native', variantKey: vkey(info.variant) });
  // Yedek akışın anahtarı aday + yedek master oturum zamanına bağlıdır: aynı yedek oturum içindeki
  // ABR kalite değişimleri yeni epoch ve gereksiz DISCONTINUITY açmaz; yeni master yeni epoch açar.
  const backupSrcOf = (ch, info, result) => {
    const ck = candKey(result.cand);
    if (ck === 'pbp-live/page') return { kind: 'backup', key: ck + '@' + (ch.secondaryAt || 0), variantKey: vkey(info.variant) };
    const bm = ch.backupMasters.get(ck);
    return { kind: 'backup', key: ck + '@' + (bm ? bm.at : 0), variantKey: vkey(info.variant) };
  };

  // Hata ayıklama kendi kendine kontrol: oynatıcıya giden ilk sıra numarası asla geri gitmemeli.
  function checkMonotonic(info, prevFirstV, out) {
    if (settings.debug && prevFirstV >= 0 && out.firstV >= 0 && out.firstV < prevFirstV) {
      log('error', 'SIRA-GERİLEMESİ', { kanal: info.channel, kalite: info.variant.name, onceki: prevFirstV, yeni: out.firstV, epoch: out.epoch });
    }
  }

  async function handleMediaPlaylist(text, url, tabId) {
    stats.playlistsSeen++;
    debugSummary(text, url);
    const info = lookupMedia(url);
    if (info && isChannelDisabled(info.channel)) {
      notifyTab(info.tabId, { state: 'whitelisted', channel: info.channel });
      return null;
    }
    const quickAd = M.quickHasAdSignal(text, cfg);
    if (!info && !quickAd) return null; // tanınmayan, temiz playlist: dokunma
    // Tanınan her yayında playlist ayrıştırılır: zaman çizelgesi (kimlik) reklam olmasa da izlenir;
    // böylece ilk geçişte sıra numarası, DISCONTINUITY ve süre sayaçları doğru devam eder.
    const parsed = M.parseMedia(text);
    const a = quickAd ? M.analyze(parsed, cfg) : { adSegments: 0, adTags: 0, totalSegments: parsed.segments.length };
    if (info && a.adSegments === 0) {
      const c = S.containerOf(parsed);
      if (c !== 'unknown') info.session.nativeContainer = c;
    }

    if (a.adSegments === 0) {
      // Reklam yok ya da sadece etiket var; segmentler canlı. Etiket varsa ya reklam yaklaşıyor/yeni
      // bitti, ya da reklam akışın içinde değil, oynatıcının ayrı bir videoda gösterdiği türden (twitch-maf-ad).
      if (!info) return M.removeAdTags(parsed, cfg);
      const ch = getChannel(info.channel);
      if (quickAd) {
        const tagLines = parsed.header
          .concat(parsed.trailing, ...parsed.segments.map((s) => s.tags))
          .filter((l) => M.lineIsAdTag(l, cfg));
        for (const l of tagLines) {
          const id = (/ID="([^"]+)"/.exec(l) || [])[1] || l.slice(0, 80);
          if (ch.seenTagIds.has(id)) continue;
          ch.seenTagIds.add(id);
          if (ch.seenTagIds.size > 200) ch.seenTagIds.clear();
          log('info', 'Reklam etiketi (segmentler canlı): ' + info.channel, redactTag(l));
        }
        if (tagLines.some((l) => l.includes('twitch-maf-ad'))) {
          stats.mafSeen++;
          notifyOverlayAd(info.tabId);
        }
      }
      if (!info.secondary) {
        ch.lastPollAt = Date.now();
        if (ch.inAd) debug('Reklam sırasında temiz playlist: ' + ch.name + ' ' + info.variant.name + ' (temizSayaç=' + (ch.cleanPolls + 1) + ', etiket=' + a.adTags + ')');
        if (ch.inAd && ++ch.cleanPolls >= cfg.adEndCleanPolls) endAd(ch, info);
        maybeStartWarm(ch, info);
      }
      // Kimlik modunda ve etiketsizse out.text === null (olduğu gibi ilet). Bir kez yedek/örtü geçişi
      // olduysa metin her zaman monoton olarak yeniden yazılır.
      const prevFirstV = info.vo.firstV;
      const out = S.spliceStep(info.session.tl, info.vo, nativeSrcOf(info), parsed, cfg, {
        allowPrefetch: a.adTags === 0,
        removeAdTags: a.adTags > 0,
        nowMs: Date.now(),
      });
      checkMonotonic(info, prevFirstV, out);
      return out.text;
    }

    // --- Reklam var ---
    if (!info) {
      log('warn', 'Reklam görüldü ama hangi yayına ait olduğu bilinmiyor; dokunulmadı', stripQuery(url));
      return null;
    }
    if (info.secondary) return handleSecondaryAd(parsed, info);
    const ch = getChannel(info.channel);
    ch.lastPollAt = Date.now();
    ch.cleanPolls = 0;
    if (!ch.inAd) {
      ch.inAd = true;
      ch.adHadHide = false;
      ch.warmMissLogged = false;
      ch.secondaryBackupLogged = false;
      ch.adStartedAt = Date.now();
      ch.adIsPreroll = Date.now() - ch.masterLoadedAt < cfg.prerollWindowMs;
      stats.adBreaks++;
      log('info', 'Reklam başladı (' + (ch.adIsPreroll ? 'preroll' : 'midroll') + '): ' + ch.name, {
        reklamSegmenti: a.adSegments,
        toplam: a.totalSegments,
        kalite: info.variant.name,
      });
    }

    let result = null;
    const pollStarted = Date.now();
    if (ch.masterUrl) {
      // Açılış reklamında henüz oynayan bir şey yok: biraz daha beklemek, reklamı göstermekten iyi.
      const budget = ch.adIsPreroll ? cfg.prerollResponseBudgetMs : cfg.responseBudgetMs;
      const r = await withTimeout(getCleanBackup(ch, info, ch.adIsPreroll), budget);
      if (r && r !== '__timeout__') result = r;
      else if (r === '__timeout__') {
        // Yedek bu sefer geç kaldı: yedek epoch'unda az önce verdiğimiz playlist'i tekrar ver (histerezis).
        // Oynatıcı yeni segment görmez ama reklama/örtüye de düşmez, sıra numarası da oynamaz;
        // sonraki yoklamada yedek yetişir.
        const tl = info.session.tl;
        // Sayfanın bildirdiği tampon azaldıysa (ya da bilgi yoksa ~3 segmentten sonra) bekleme:
        // bayat playlist oynatıcının tamponunu tüketir, perdeye geç ki video takılmasın.
        const tb = tabBuffer.get(info.tabId);
        const ahead = tb && Date.now() - tb.at < 2500 ? tb.ahead - (Date.now() - tb.at) / 1000 : NaN;
        const maxStale = isFinite(ahead) ? cfg.maxStaleBackupMs : cfg.maxStaleBackupNoInfoMs;
        if (tl.epoch && tl.epoch.kind === 'backup' && info.vo.lastText && Date.now() - info.vo.lastAt < maxStale && !(ahead < cfg.minStaleBufferSec)) {
          debug('Yedek arama süreyi aştı, önceki yedek playlist tekrar veriliyor (tampon=' + (isFinite(ahead) ? ahead.toFixed(1) : '?') + ' sn)');
          return info.vo.lastText;
        }
        debug('Yedek arama süreyi aştı, bu sefer reklam örtülüyor (tampon=' + (isFinite(ahead) ? ahead.toFixed(1) : '?') + ' sn)');
      }
    }

    if (result) {
      const prevFirstV = info.vo.firstV;
      // Kaynak değişimi (native ↔ yedek) sanal sıra numaralarıyla tek zaman çizelgesine eklenir;
      // tüm kaliteler aynı çizelgeyi paylaşır, kalite değişiminde oynatıcı aynı ana denk gelen segmenti ister.
      const out = S.spliceStep(
        info.session.tl,
        info.vo,
        backupSrcOf(ch, info, result),
        result.parsed,
        cfg,
        { allowPrefetch: false, nativeParsed: parsed, nowMs: Date.now() }
      );
      checkMonotonic(info, prevFirstV, out);
      // Tanı için: hangi yedek varyant, sıra numaraları (varyant başına 10 sn'de bir)
      if (settings.debug && Date.now() - (info.lastBuildLog || 0) > 10000) {
        info.lastBuildLog = Date.now();
        const bs = result.parsed.segments;
        debug('Yedek playlist: ' + ch.name + ' ' + info.variant.name + ' ← ' + candKey(result.cand) + ' ' + result.variant.name, {
          anaSira: parsed.mediaSequence,
          oncekiSira: prevFirstV,
          yeniSira: out.firstV,
          segment: out.segmentCount,
          kaynakSegment: bs.length,
          switched: out.switched,
          pending: out.pending,
          ilkPdt: bs[0] && !isNaN(bs[0].pdt) ? new Date(bs[0].pdt).toISOString().slice(11, 23) : '?',
          sonPdt: bs.length && !isNaN(bs[bs.length - 1].pdt) ? new Date(bs[bs.length - 1].pdt).toISOString().slice(11, 23) : '?',
          codec: result.variant.codecs,
        });
      }
      stats.backupPolls++;
      debug('Reklam yoklaması → yedek: ' + ch.name + ' ' + info.variant.name + ' ← ' + candKey(result.cand) + ' (' + (Date.now() - pollStarted) + ' ms, reklamSeg=' + a.adSegments + ')');
      notifyTab(info.tabId, {
        state: 'backup',
        channel: ch.name,
        quality: result.variant.name,
        source: candKey(result.cand),
        preroll: ch.adIsPreroll,
      });
      return out.text;
    }

    // Reklamsız yedek yok. Segmentleri atmak oynatıcıya "yayın kapandı" dedirtiyor ve
    // tampondaki reklam yine oynuyor (test: "reklamı at" modunda reklam göründü). Bu yüzden
    // reklam segmentleri olduğu gibi geçer; içerik betiği sesi kapatıp üstünü örter. Ancak daha önce
    // yedeğe geçildiyse (backup → hide) çıktı yine zaman çizelgesinden geçer: sıra numarası geri
    // gitmez ve DISCONTINUITY eklenir; ham null dönmek oynatıcıyı eski numaralara atardı.
    stats.hidePolls++;
    debug('Reklam yoklaması → perde: ' + ch.name + ' ' + info.variant.name + ' (' + (Date.now() - pollStarted) + ' ms, reklamSeg=' + a.adSegments + '/' + a.totalSegments + ', kazanan=' + (ch.winner ? candKey(ch.winner) : '-') + ')');
    ch.adHadHide = true;
    updateAdEta(ch, parsed);
    notifyTab(info.tabId, { state: 'hide', channel: ch.name, preroll: ch.adIsPreroll, endsAt: ch.adEndsAt || 0 });
    const prevFirstV = info.vo.firstV;
    const out = S.spliceStep(info.session.tl, info.vo, nativeSrcOf(info), parsed, cfg, { allowPrefetch: false, nowMs: Date.now() });
    checkMonotonic(info, prevFirstV, out);
    return out.text; // yalnızca hiç yedeğe geçilmediyse null (oynatıcı reklamı normal sanar, offline olmaz)
  }

  // İkincil (küçük kutu) oynatıcının reklamı: ana oturumun bildiği temiz kaynak varsa onu ver,
  // yoksa dokunma. Ana oynatıcının durumunu ve perdesini etkilemez. Kendi zaman çizelgesi vardır.
  async function handleSecondaryAd(parsed, info) {
    const ch = getChannel(info.channel);
    if (!info.adLogged) {
      info.adLogged = true;
      log('info', 'İkincil oynatıcıda reklam: ' + ch.name + ' ' + info.variant.name);
    }
    if (!ch.masterUrl) return null;
    let r = null;
    try {
      const cands = [];
      if (ch.winner) cands.push(ch.winner);
      if (ch.warmTimer) cands.push(...warmCandidates(ch, info.session.nativeContainer));
      for (const c of cands) {
        r = await withTimeout(tryCandidate(ch, c, info.variant, false), cfg.responseBudgetMs).catch(() => null);
        if (r && r !== '__timeout__') break;
        r = null;
      }
    } catch (e) {
      r = null;
    }
    const prevFirstV = info.vo.firstV;
    const out = r
      ? S.spliceStep(
          info.session.tl,
          info.vo,
          backupSrcOf(ch, info, r),
          r.parsed,
          cfg,
          { allowPrefetch: false, nativeParsed: parsed, nowMs: Date.now() }
        )
      : S.spliceStep(info.session.tl, info.vo, nativeSrcOf(info), parsed, cfg, { allowPrefetch: false, nowMs: Date.now() });
    checkMonotonic(info, prevFirstV, out);
    return out.text;
  }

  // Reklam bloğunun ne zaman biteceğini tahmin et (geri sayım için).
  function updateAdEta(ch, parsed) {
    const w = M.adPodWindow(parsed);
    if (!w) return;
    if (!ch.adPod || w.startMs < ch.adPod.startMs - 1000 || w.endMs > ch.adPod.endMs + 500) {
      const prev = ch.adPod;
      if (!prev) {
        ch.adEndsAt = Date.now() + (w.endMs - w.startMs) + 1500;
      } else if (w.endMs > prev.endMs) {
        ch.adEndsAt = (ch.adEndsAt || Date.now()) + (w.endMs - prev.endMs);
      }
      ch.adPod = { startMs: Math.min(w.startMs, prev ? prev.startMs : Infinity), endMs: Math.max(w.endMs, prev ? prev.endMs : 0) };
    }
  }

  function endAd(ch, info) {
    const secs = Math.max(0, Math.round((Date.now() - ch.adStartedAt) / 1000));
    const clean = !ch.adHadHide; // perde hiç çıkmadı: reklam tamamen görünmez atlatıldı
    ch.inAd = false;
    ch.adHadHide = false;
    ch.adPod = null;
    ch.adEndsAt = 0;
    stats.adSeconds += secs;
    if (clean) stats.cleanAdBreaks++;
    log('info', 'Reklam bitti: ' + ch.name + ' (' + secs + ' sn' + (clean ? '' : ', perdeli') + ')');
    notifyTab(info.tabId, {
      state: 'idle',
      channel: ch.name,
      endedAfter: secs,
      adId: ch.adStartedAt,
      endedAt: Date.now(),
      clean,
      adBreaks: stats.adBreaks,
      cleanAdBreaks: stats.cleanAdBreaks,
      adSeconds: Math.round(stats.adSeconds),
    });
  }

  function onMediaRequest(details) {
    if (!settings.enabled || details.tabId < 0) return;
    if (!/\.m3u8(\?|$)/i.test(details.url)) return;
    if (details.url.startsWith('https://usher.ttvnw.net/')) return; // master'ı ayrı dinleyici işler
    interceptResponse(details, async (text) => {
      const t0 = Date.now();
      const out = await handleMediaPlaylist(text, details.url, details.tabId);
      if (settings.debug && anyInAd()) {
        const info = lookupMedia(details.url);
        const sq = out ? (/#EXT-X-MEDIA-SEQUENCE:(\d+)/.exec(out) || [])[1] : null;
        debug('Playlist yanıtı: ' + (info ? (info.secondary ? '[ikincil] ' : '') + info.channel + ' ' + info.variant.name : 'bilinmeyen ' + stripQuery(details.url).slice(-40)) +
          ' ' + (Date.now() - t0) + ' ms, çıkış=' + (out == null ? 'ham' : sq + '+' + (out.match(/^#EXTINF/gm) || []).length));
      }
      return out;
    });
  }

  // ---------- webRequest kayıtları ----------
  browser.webRequest.onBeforeRequest.addListener(
    onMasterRequest,
    { urls: ['https://usher.ttvnw.net/api/channel/hls/*', 'https://usher.ttvnw.net/api/v2/channel/hls/*'] },
    ['blocking']
  );
  browser.webRequest.onBeforeRequest.addListener(
    onMediaRequest,
    { urls: ['https://*.ttvnw.net/*', 'https://*.live-video.net/*'] },
    ['blocking']
  );

  // Tanı (yalnızca debug): reklam sırasında sayfanın segment indirmelerinin süresi/durumu.
  // Yedek akışa geçişten sonra oynatmanın neden yavaş başladığını görmek için.
  const segStart = new Map();
  const anyInAd = () => { for (const c of channels.values()) if (c.inAd) return true; return false; };
  const segFilter = { urls: ['https://*.ttvnw.net/*', 'https://*.live-video.net/*'] };
  browser.webRequest.onBeforeRequest.addListener((d) => {
    if (!settings.debug || d.tabId < 0 || /\.m3u8(\?|$)/i.test(d.url) || d.url.startsWith('https://usher.')) return;
    if (!anyInAd()) return;
    segStart.set(d.requestId, Date.now());
  }, segFilter);
  const segDone = (d) => {
    const t0 = segStart.get(d.requestId);
    if (t0 === undefined) return;
    segStart.delete(d.requestId);
    let len = '';
    for (const h of d.responseHeaders || []) if (h.name.toLowerCase() === 'content-length') len = h.value;
    const u = d.url.split('?')[0];
    debug('Segment: ' + (d.error ? 'HATA ' + d.error : d.statusCode) + ' ' + (Date.now() - t0) + ' ms ' + (len ? Math.round(len / 1024) + ' KB ' : '') + u.slice(8, 30) + '…' + u.slice(-28));
  };
  browser.webRequest.onCompleted.addListener(segDone, segFilter, ['responseHeaders']);
  browser.webRequest.onErrorOccurred.addListener(segDone, segFilter);

  // Sayfanın kendi oynatma jetonu isteğini (PlaybackAccessToken) tanı ve kimlik başlıklarını
  // temizle: cihaz kimliği / integrity / oturum kimliği yerine yeni rastgele bir cihaz kimliği.
  // Testlerde kimliksiz alınan jetonlarla açılan oturumlara preroll gelmedi.
  // Gövdede canlı yayın için PlaybackAccessToken işlemi varsa kanal adını döndür (VOD'a dokunma).
  function livePlaybackLogin(body) {
    let j;
    try {
      j = JSON.parse(body);
    } catch (e) {
      return null;
    }
    for (const x of Array.isArray(j) ? j : [j]) {
      if (!x || !/PlaybackAccessToken/.test(String(x.operationName || ''))) continue;
      const v = x.variables;
      if (!v || v.isLive !== true || typeof v.login !== 'string') continue;
      const login = v.login.toLowerCase();
      if (/^[a-z0-9_]{2,25}$/.test(login)) return login;
    }
    return null;
  }

  const scrubIds = new Set();
  browser.webRequest.onBeforeRequest.addListener(
    (details) => {
      if (!settings.enabled || details.tabId < 0 || details.method !== 'POST') return;
      if (!settings.prewarmGate && !settings.tokenScrub) return;
      const raw = details.requestBody && details.requestBody.raw;
      if (!raw || !raw.length || !raw[0].bytes) return;
      let body = '';
      try {
        body = new TextDecoder('utf-8').decode(raw[0].bytes);
      } catch (e) {
        return;
      }
      if (!body.includes('PlaybackAccessToken')) return;
      // Erken ön ısıtma: sayfanın jeton isteği, usher master isteğinden ~150-400 ms önce gelir.
      // Yedek oturumları hemen aç; master geldiğinde açılış kapısı yalnızca kalan süreyi bekler.
      // (tokenScrub kapalı olsa da çalışır.)
      if (settings.prewarmGate) {
        const login = livePlaybackLogin(body);
        if (login) prewarm(login, 'jeton').catch(() => {});
      }
      if (!settings.tokenScrub) return;
      // Aynı istekte başka işlemler de varsa (toplu istek) dokunma.
      let ops = [];
      try {
        const j = JSON.parse(body);
        ops = (Array.isArray(j) ? j : [j]).map((x) => x.operationName || '');
      } catch (e) {
        return;
      }
      if (!ops.every((o) => /PlaybackAccessToken/.test(o))) return;
      if (/"isVod":\s*true/.test(body) && !/"isLive":\s*true/.test(body)) return;
      debug('Sayfanın jeton isteği gövdesi', body.slice(0, 1500));
      scrubIds.add(details.requestId);
      setTimeout(() => scrubIds.delete(details.requestId), 30000);
    },
    { urls: ['https://gql.twitch.tv/gql*'] },
    ['requestBody']
  );
  browser.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (!scrubIds.has(details.requestId)) return;
      scrubIds.delete(details.requestId);
      // Authorization korunur: giriş yapmış abone/Turbo kullanıcılarının reklamsızlık hakkı kaybolmasın.
      const drop = new Set(['device-id', 'x-device-id', 'client-integrity', 'client-session-id', 'cookie']);
      const removed = [];
      const headers = details.requestHeaders.filter((h) => {
        const n = h.name.toLowerCase();
        if (drop.has(n)) {
          removed.push(n);
          return false;
        }
        return true;
      });
      headers.push({ name: 'Device-ID', value: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('') });
      log('info', 'Sayfanın jeton isteği kimliksizleştirildi', 'silinen: ' + (removed.join(', ') || '-') + ' · başlıklar: ' + details.requestHeaders.map((h) => h.name + (/^(authorization|client-id|accept-language)$/i.test(h.name) ? '=' + h.value.slice(0, 20) : '')).join(', '));
      return { requestHeaders: headers };
    },
    { urls: ['https://gql.twitch.tv/gql*'] },
    ['blocking', 'requestHeaders']
  );

  // Eklentinin kendi isteklerini twitch.tv'den geliyormuş gibi göster.
  browser.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      if (details.tabId !== -1) return;
      if (!details.originUrl || !details.originUrl.startsWith('moz-extension://')) return;
      const headers = details.requestHeaders.filter((h) => {
        const n = h.name.toLowerCase();
        return n !== 'origin' && n !== 'referer';
      });
      headers.push({ name: 'Origin', value: 'https://www.twitch.tv' });
      headers.push({ name: 'Referer', value: 'https://www.twitch.tv/' });
      return { requestHeaders: headers };
    },
    { urls: ['https://gql.twitch.tv/*', 'https://usher.ttvnw.net/*', 'https://*.ttvnw.net/*', 'https://*.live-video.net/*'] },
    ['blocking', 'requestHeaders']
  );

  // Sayfanın GQL isteklerinden integrity başlıklarını yakala (sadece gerekirse kullanılır).
  browser.webRequest.onSendHeaders.addListener(
    (details) => {
      if (details.tabId < 0) return;
      const get = (n) => {
        const h = details.requestHeaders.find((x) => x.name.toLowerCase() === n);
        return h ? h.value : null;
      };
      T.pageHeaders.deviceId = get('x-device-id') || T.pageHeaders.deviceId;
      const integrity = get('client-integrity');
      if (!integrity) return;
      T.pageHeaders.integrity = integrity;
      T.pageHeaders.clientVersion = get('client-version') || T.pageHeaders.clientVersion;
      T.pageHeaders.sessionId = get('client-session-id') || T.pageHeaders.sessionId;
      T.pageHeaders.capturedAt = Date.now();
    },
    { urls: ['https://gql.twitch.tv/*'] },
    ['requestHeaders']
  );

  // Akış dışı reklamlar (oynatıcının ayrı bir videoda gösterdiği, ör. twitch-maf-ad):
  // Twitch sayfasından Amazon reklam sunucularına giden video/istekleri engelle.
  const lastCsaiLog = new Map();
  browser.webRequest.onBeforeRequest.addListener(
    (details) => {
      if (!settings.enabled) return;
      if (details.tabId >= 0) {
        const ts = tabStatus.get(details.tabId);
        if (ts && ts.status && ts.status.channel && isChannelDisabled(ts.status.channel)) return;
      }
      const origin = details.documentUrl || details.originUrl || '';
      if (!/^https:\/\/([a-z0-9-]+\.)?twitch\.tv\//i.test(origin)) return;
      const host = new URL(details.url).hostname;
      // media-amazon.com Twitch'te başka görseller için de kullanılabilir; sadece video/veri isteklerini kes.
      if (host.endsWith('media-amazon.com') && !['media', 'xmlhttprequest', 'object', 'other'].includes(details.type)) return;
      stats.csaiBlocked++;
      const key = host + ' ' + details.type;
      const now = Date.now();
      if (now - (lastCsaiLog.get(key) || 0) > 30000) {
        lastCsaiLog.set(key, now);
        log('info', 'Akış dışı reklam isteği engellendi: ' + host + ' (' + details.type + ')', stripQuery(details.url).slice(0, 160));
      }
      return { cancel: true };
    },
    { urls: ['https://*.amazon-adsystem.com/*', 'https://*.media-amazon.com/*'] },
    ['blocking']
  );

  browser.tabs.onRemoved.addListener((tabId) => {
    tabStatus.delete(tabId);
    tabBuffer.delete(tabId);
    lastOverlayNotice.delete(tabId);
  });

  // ---------- Popup / içerik betiği mesajları ----------
  browser.runtime.onMessage.addListener((msg, sender) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'buffer' && sender.tab) {
      tabBuffer.set(sender.tab.id, { ahead: +msg.ahead || 0, at: Date.now() });
      return;
    }
    if (msg.type === 'getStatus') {
      const tabId = msg.tabId;
      const ts = tabStatus.get(tabId);
      return Promise.resolve({
        settings,
        stats,
        tabStatus: ts ? ts.status : null,
        integrityCaptured: !!T.pageHeaders.integrity,
        version: browser.runtime.getManifest().version,
      });
    }
    if (msg.type === 'prewarm') {
      if (settings.enabled && settings.prewarmHover) prewarm(msg.channel, msg.why || 'imleç').catch(() => {});
      return;
    }
    if (msg.type === 'getLogs') {
      return Promise.resolve({ logs, stats, version: browser.runtime.getManifest().version, ua: navigator.userAgent });
    }
    if (msg.type === 'diagnose') {
      const ts = tabStatus.get(msg.tabId);
      if (!ts || !ts.status.channel) return Promise.resolve({ error: 'Bu sekmede yayın algılanmadı. Yayını açıp sayfayı yenile.', code: 'noStream' });
      return diagnose(ts.status.channel).then(
        (results) => ({ channel: ts.status.channel, results }),
        (e) => ({ error: String(e.message || e) })
      );
    }
    if (msg.type === 'clearLogs') {
      logs.length = 0;
      return browser.storage.local.set({ savedLogs: [] }).then(() => true);
    }
    if (msg.type === 'resetStats') {
      for (const k of Object.keys(stats)) stats[k] = 0;
      const zeros = Object.assign({}, stats);
      lastSavedStatsJson = JSON.stringify(zeros);
      return browser.storage.local.set({ savedStats: zeros }).then(() => true);
    }
    if (msg.type === 'contentLog' && sender.tab) {
      log('info', '[sayfa] ' + String(msg.msg).slice(0, 300));
      return;
    }
    if (msg.type === 'getTabStatus' && sender.tab) {
      const ts = tabStatus.get(sender.tab.id);
      return Promise.resolve(ts ? ts.status : null);
    }
  });

  log('info', 'Eklenti başladı v' + browser.runtime.getManifest().version);
})();
