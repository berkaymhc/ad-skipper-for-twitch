// Oynatıcının üstünde durum etiketi gösterir. Reklamsız akış bulunamayınca reklamı
// sessize alıp geri sayımlı bir perdeyle örter.
(function () {
  const BANNER_ID = 'ttv-kesintisiz-banner';
  const CURTAIN_ID = 'ttv-kesintisiz-curtain';
  const REVIEW_URL = 'https://addons.mozilla.org/addon/ad-skipper-for-twitch/reviews/';
  // Reklam arası bittikten sonra gösterilecekler:
  // Kullanıcı tıklayıp/kapatıp bitirene kadar en fazla 3 kez (5., 25., 75. perdesiz atlatmada).
  const RATE_CLEAN_THRESHOLDS = [5, 25, 75];
  const MILESTONES = [10, 50, 100, 250, 500, 1000, 2500, 5000, 10000]; // kutlama eşikleri
  // Kullanıcıya görünen metinler _locales/*/messages.json'dan gelir.
  const t = (key, subs) => browser.i18n.getMessage(key, subs) || key;

  function findPlayer() {
    return (
      document.querySelector('[data-a-target="video-player"]') ||
      document.querySelector('.video-player__container') ||
      document.querySelector('.video-player') ||
      document.querySelector('[data-test-selector="video-player__video-container"]') ||
      null
    );
  }

  function attach(el, player) {
    if (el.parentElement !== player) {
      if (getComputedStyle(player).position === 'static') player.style.position = 'relative';
      player.appendChild(el);
    }
  }

  // ---------- Küçük etiket ----------
  function getBanner() {
    const player = findPlayer();
    if (!player) return null;
    let el = document.getElementById(BANNER_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = BANNER_ID;
      Object.assign(el.style, {
        position: 'absolute',
        top: '10px',
        left: '10px',
        zIndex: '10001',
        padding: '6px 10px',
        borderRadius: '6px',
        font: '600 12px/1.3 system-ui, sans-serif',
        color: '#fff',
        background: 'rgba(20, 20, 24, 0.82)',
        border: '1px solid rgba(255,255,255,0.15)',
        pointerEvents: 'none',
        maxWidth: '70%',
        transition: 'opacity .3s',
        opacity: '0',
      });
    }
    attach(el, player);
    return el;
  }

  let hideTimer = null;
  function scheduleBannerHide(el, ms) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
    }, ms);
  }
  function showBanner(text, accent, autoHideMs) {
    const el = getBanner();
    if (!el) return;
    clearTimeout(hideTimer);
    el.style.pointerEvents = 'none';
    el.textContent = text;
    el.style.borderLeft = '4px solid ' + accent;
    el.style.opacity = '1';
    if (autoHideMs) scheduleBannerHide(el, autoHideMs);
  }
  // Reklam arası bittikten sonra küçük, 2 satırlık puan kartı: metin + kapatma + mor hap "★ Puan ver" butonu.
  function showRatingBanner(secs) {
    const el = getBanner();
    if (!el) return false;
    clearTimeout(hideTimer);
    el.textContent = '';
    el.style.borderLeft = '4px solid #9147ff';
    const top = document.createElement('div');
    top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:10px;';
    const txt = document.createElement('span');
    txt.textContent = t('bannerEnded', [String(secs)]);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.title = t('rateDismiss');
    close.setAttribute('aria-label', t('rateDismiss'));
    close.style.cssText = 'background:transparent;border:0;color:#fff;font:inherit;font-size:16px;line-height:1;margin:-4px -4px -4px 0;padding:4px;cursor:pointer;opacity:.75;';
    close.addEventListener('click', (ev) => {
      ev.stopPropagation();
      browser.storage.local.set({ rateActionDone: true }).catch(() => {});
      hideBanner();
    });
    top.append(txt, close);

    const bottom = document.createElement('div');
    bottom.style.cssText = 'margin-top:6px;';
    const link = document.createElement('a');
    link.href = REVIEW_URL;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = t('rateCta');
    link.style.cssText = 'display:inline-block;background:#9147ff;color:#fff;font-weight:700;padding:4px 10px;border-radius:999px;text-decoration:none;font-size:12px;line-height:1.3;';
    link.addEventListener('click', (ev) => {
      ev.stopPropagation();
      browser.storage.local.set({ rateActionDone: true }).catch(() => {});
      hideBanner();
    });
    bottom.appendChild(link);

    el.append(top, bottom);
    el.style.pointerEvents = 'auto';
    el.style.opacity = '1';
    scheduleBannerHide(el, 15000);
    return true;
  }
  function hideBanner() {
    clearTimeout(hideTimer);
    const el = document.getElementById(BANNER_ID);
    if (el) {
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
    }
  }

  // ---------- Perde + sessize alma ----------
  let curtainActive = false;
  let curtainEndsAt = 0;
  let curtainTimer = null;
  let weMuted = false;

  function getCurtain() {
    const player = findPlayer();
    if (!player) return null;
    let el = document.getElementById(CURTAIN_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = CURTAIN_ID;
      Object.assign(el.style, {
        position: 'absolute',
        inset: '0',
        zIndex: '10000',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px',
        background: '#0e0e10',
        color: '#efeff1',
        font: '500 15px/1.4 system-ui, sans-serif',
        textAlign: 'center',
        padding: '16px',
        pointerEvents: 'none',
      });
      const title = document.createElement('div');
      title.className = 'ttv-k-title';
      title.style.font = '700 18px/1.3 system-ui, sans-serif';
      const sub = document.createElement('div');
      sub.className = 'ttv-k-sub';
      sub.style.opacity = '0.75';
      el.append(title, sub);
    }
    attach(el, player);
    return el;
  }

  function videoEl() {
    const player = findPlayer();
    return player ? player.querySelector('video') : null;
  }

  function tickCurtain() {
    if (!curtainActive) return;
    const el = getCurtain();
    // Oynatıcı video öğesini değiştirebilir; her tikte sesi kontrol et.
    const v = videoEl();
    if (v && !v.muted) {
      v.muted = true;
      weMuted = true;
    }
    if (!el) return;
    el.querySelector('.ttv-k-title').textContent = t('curtainTitle');
    if (lingering) {
      el.querySelector('.ttv-k-sub').textContent = t('curtainBackupFound');
      return;
    }
    const left = curtainEndsAt ? Math.max(0, Math.ceil((curtainEndsAt - Date.now()) / 1000)) : 0;
    el.querySelector('.ttv-k-sub').textContent = curtainEndsAt
      ? left > 3
        ? t('curtainCountdown', [String(left)])
        : t('curtainAlmostDone')
      : t('curtainNoEstimate');
  }

  function startCurtain(endsAt) {
    curtainEndsAt = endsAt || 0;
    if (!curtainActive) {
      curtainActive = true;
      clearInterval(curtainTimer);
      curtainTimer = setInterval(tickCurtain, 400);
    }
    tickCurtain();
  }

  function stopCurtain() {
    if (!curtainActive) return;
    curtainActive = false;
    clearInterval(curtainTimer);
    const el = document.getElementById(CURTAIN_ID);
    if (el) el.remove();
    if (weMuted) {
      const v = videoEl();
      if (v) v.muted = false;
      weMuted = false;
    }
  }

  // ---------- Ekranda olanları arka plana raporla (loglarda görünsün) ----------
  let currentState = 'idle';
  let stateChangedAt = 0;
  function report(msg) {
    browser.runtime.sendMessage({ type: 'contentLog', msg }).catch(() => {});
  }
  const watched = new WeakSet();
  let lastReport = {};
  function watchVideo() {
    const v = videoEl();
    if (!v || watched.has(v)) return;
    watched.add(v);
    for (const ev of ['waiting', 'stalled', 'playing', 'error', 'emptied']) {
      v.addEventListener(ev, () => {
        // Kısa waiting↔playing geçişleri 2 sn'lik sınırlamada kaybolmasın: karşıt olay sayacı sıfırlanır.
        if (ev === 'waiting' || ev === 'stalled') lastReport.playing = 0;
        else if (ev === 'playing') {
          lastReport.waiting = 0;
          lastReport.stalled = 0;
        }
        // Sadece reklam arası ve sonrasındaki 20 sn içinde raporla
        if (currentState === 'idle' && Date.now() - stateChangedAt > 20000) return;
        const now = Date.now();
        if (now - (lastReport[ev] || 0) < 2000) return;
        lastReport[ev] = now;
        const detail = ev === 'error' && v.error ? ' kod=' + v.error.code + ' ' + (v.error.message || '') : '';
        report('video "' + ev + '"' + detail + ' (durum: ' + currentState + ', t=' + v.currentTime.toFixed(1) + ', tampon=' + bufferAhead(v) + ' sn)');
      });
    }
  }
  function bufferAhead(v) {
    try {
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime + 0.1 && v.buffered.end(i) >= v.currentTime) {
          return (v.buffered.end(i) - v.currentTime).toFixed(1);
        }
      }
    } catch (e) { /* yok say */ }
    return '0';
  }
  setInterval(watchVideo, 1000);
  // Yedek akış sırasında tampon süresini arka plana bildir: yedek arama gecikirse bayat playlist
  // ancak tampon yeterliyken tekrar verilir, azalınca hemen perdeye geçilir (video takılmasın).
  setInterval(() => {
    if (!isActive()) return;
    if (currentState !== 'backup' && currentState !== 'hide') return;
    const v = videoEl();
    if (v) browser.runtime.sendMessage({ type: 'buffer', ahead: parseFloat(bufferAhead(v)) || 0 }).catch(() => {});
  }, 1000);

  // ---------- Akış dışı reklam (ayrı video öğesi) ----------
  // Bazı reklamlar (ör. twitch-maf-ad) canlı akışın içinde değil; oynatıcı ayrı bir <video>
  // ya da iframe açıp reklamı onda oynatıyor. Ana video MSE (blob:) kullanır; doğrudan
  // http(s) kaynaklı ya da ana oynatıcı dışındaki videolar reklam sayılıp susturulur.
  const reportedEls = new WeakSet();
  // Eklenti kapatılınca gizlenen/susturulan videoların önceki durumu (geri almak için)
  const hiddenOverlayVideos = new Map();
  function restoreOverlayVideos() {
    for (const [v, prev] of hiddenOverlayVideos) {
      try {
        v.muted = prev.muted;
        if (typeof v.style.removeProperty === 'function') v.style.removeProperty('visibility');
        else v.style.visibility = '';
        if (!prev.paused && v.paused && typeof v.play === 'function') {
          const p = v.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch (e) { /* yok say */ }
    }
    hiddenOverlayVideos.clear();
  }
  let overlayAlertUntil = 0;
  function describe(el) {
    const r = el.getBoundingClientRect();
    const src = el.currentSrc || el.src || '';
    let host = '';
    try { host = src && !src.startsWith('blob:') ? new URL(src).hostname : src.slice(0, 5); } catch (e) { host = '?'; }
    return el.tagName.toLowerCase() + ' kaynak=' + (host || 'yok') + ' boyut=' + Math.round(r.width) + 'x' + Math.round(r.height) +
      (el.className && typeof el.className === 'string' ? ' sınıf=' + el.className.slice(0, 80) : '') +
      (el.dataset && el.dataset.aTarget ? ' data-a-target=' + el.dataset.aTarget : '');
  }
  function isTwitchHost(host) {
    return /(^|\.)(twitch\.tv|ttvnw\.net|jtvnw\.net|live-video\.net)$/.test(host);
  }
  function scanOverlayAds() {
    if (!isActive()) {
      restoreOverlayVideos();
      return;
    }
    const main = videoEl();
    for (const v of document.querySelectorAll('video')) {
      if (v === main) continue;
      const src = v.currentSrc || v.src || '';
      let host = '';
      try { host = src && !src.startsWith('blob:') ? new URL(src).hostname : ''; } catch (e) { /* yok say */ }
      // blob: videolar Twitch'in kendi oynatıcıları (ör. reklam sırasında küçük kutudaki canlı yayın);
      // onlara dokunmak yayını donduruyordu. Sadece Twitch dışı adresten oynayan videoları gizle.
      const suspicious = host && !isTwitchHost(host);
      if (!suspicious) {
        if (Date.now() < overlayAlertUntil && !reportedEls.has(v)) {
          reportedEls.add(v);
          report('Reklam uyarısı sırasında ikinci video (dokunulmadı): ' + describe(v));
        }
        continue;
      }
      if (!hiddenOverlayVideos.has(v)) hiddenOverlayVideos.set(v, { muted: v.muted, paused: v.paused });
      if (!v.muted) v.muted = true;
      if (!v.paused) v.pause();
      v.style.setProperty('visibility', 'hidden', 'important');
      if (!reportedEls.has(v)) {
        reportedEls.add(v);
        report('Akış dışı reklam videosu susturuldu ve gizlendi: ' + describe(v));
      }
    }
    // Uyarı sırasında oynatıcı içinde yeni iframe'leri de raporla (ne olduğunu öğrenmek için)
    if (Date.now() < overlayAlertUntil) {
      const player = findPlayer();
      if (player) {
        for (const f of player.querySelectorAll('iframe')) {
          if (reportedEls.has(f)) continue;
          reportedEls.add(f);
          report('Reklam uyarısı sırasında oynatıcıda iframe: ' + describe(f));
        }
      }
    }
  }
  setInterval(scanOverlayAds, 500);
  browser.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'ttv-overlay-ad') return;
    const first = Date.now() > overlayAlertUntil;
    overlayAlertUntil = Date.now() + 15000;
    if (first) {
      const player = findPlayer();
      const vids = document.querySelectorAll('video');
      report('Akış dışı reklam etiketi (twitch-maf-ad) geldi. Sayfadaki videolar: ' + Array.from(vids).map(describe).join(' | ') +
        (player ? ' · oynatıcıdaki iframe sayısı=' + player.querySelectorAll('iframe').length : ''));
    }
    scanOverlayAds();
  });

  // ---------- Durum ----------
  function render(status) {
    if (status && status.channel) currentChannel = String(status.channel).toLowerCase();
    const newState = status ? status.state : 'idle';
    if (newState !== currentState) {
      const v = videoEl();
      report('durum ' + currentState + ' → ' + newState + (status && status.quality ? ' (' + status.quality + ')' : '') +
        (v ? ' · video t=' + v.currentTime.toFixed(1) + ', tampon=' + bufferAhead(v) + ' sn, ' + (v.paused ? 'duraklatılmış' : 'oynuyor') + (v.muted ? ', sessiz' : '') : ' · video bulunamadı'));
      currentState = newState;
      stateChangedAt = Date.now();
    }
    renderInner(status);
  }

  // Twitch'in kendi "Reklam" etiketi oynatıcıda görünüyor mu? (Tampondaki reklam hâlâ oynuyor demek.)
  function twitchAdVisible() {
    const el = document.querySelector('[data-a-target="video-ad-label"], [data-a-target="video-ad-countdown"]');
    return !!el && el.offsetParent !== null;
  }

  // Perde kapanmak isterken tampondaki reklam hâlâ oynuyorsa perdeyi tut; reklam etiketi
  // kaybolunca kaldır. Yedek akışa geçilmişse tampondaki reklamı atlamak için ileri sar.
  let lingering = false;
  let lastSkipAt = 0;
  function releaseCurtain() {
    if (curtainActive && twitchAdVisible()) {
      if (!lingering) report('perde tutuldu: tamponda hâlâ reklam oynuyor');
      lingering = true;
      return;
    }
    lingering = false;
    stopCurtain();
  }
  setInterval(() => {
    if (!isActive()) return;
    const adUi = twitchAdVisible();
    if (lingering && !adUi) {
      lingering = false;
      report('tampondaki reklam bitti, perde kaldırıldı');
      stopCurtain();
      return;
    }
    if (!adUi) return;
    // Reklam etiketi görünüyor ama perde yok: algılanmamış bir reklam olabilir → ört.
    if (!curtainActive && isActive()) {
      report('Twitch reklam etiketi görüldü, perde açıldı (durum: ' + currentState + ')');
      lingering = currentState !== 'hide';
      startCurtain(0);
    }
    if (currentState === 'backup' && Date.now() - lastSkipAt > 3000) {
      const v = videoEl();
      const ahead = v ? bufferAhead(v) : 0;
      if (v && ahead > 3) {
        lastSkipAt = Date.now();
        const from = v.currentTime;
        try {
          v.currentTime = v.buffered.end(v.buffered.length - 1) - 1;
          report('tampondaki reklam atlandı: t=' + from.toFixed(1) + ' → ' + v.currentTime.toFixed(1));
        } catch (e) {
          /* yok say */
        }
      }
    }
  }, 500);

  // Boşluk atlatıcı: kaynak değişiminden sonra tamponda zaman boşluğu kalabiliyor; oynatma
  // boşlukta takılırken tampon dolmaya devam ediyor. Takılınca sonraki tampon aralığına atla.
  let gapLastT = -1;
  let gapStuckSince = 0;
  let gapLastJump = 0;
  let gapSnap = null;
  setInterval(() => {
    if (!isActive()) {
      gapStuckSince = 0;
      gapSnap = null;
      gapLastT = -1;
      return;
    }
    const v = videoEl();
    if (!v || v.paused || v.seeking) {
      gapStuckSince = 0;
      gapSnap = null;
      return;
    }
    const t = v.currentTime;
    if (Math.abs(t - gapLastT) > 0.05) {
      gapLastT = t;
      gapStuckSince = 0;
      gapSnap = null;
      return;
    }
    const b = v.buffered;
    const isDisjointOther = (i) => t < b.start(i) - 0.5 || t > b.end(i) + 2.0;
    if (!gapStuckSince) {
      gapStuckSince = Date.now();
      gapSnap = [];
      for (let i = 0; i < b.length; i++) {
        if (isDisjointOther(i)) gapSnap.push({ start: b.start(i), end: b.end(i) });
      }
    }
    if (Date.now() - gapStuckSince < 1500 || Date.now() - gapLastJump < 3000) return;
    const ranges = [];
    for (let i = 0; i < b.length; i++) ranges.push(b.start(i).toFixed(2) + '-' + b.end(i).toFixed(2));
    // Oynatma noktasından sonra başlayan ilk aralık
    let target = null;
    for (let i = 0; i < b.length; i++) {
      if (b.start(i) > t + 0.01 && b.end(i) - b.start(i) > 0.5) {
        target = b.start(i) + 0.1;
        break;
      }
    }
    // Ya da oynatma noktası bir aralığın içindeyse ama ilerlemiyorsa (kod çözücü takıldı) biraz ileri it
    if (target === null) {
      for (let i = 0; i < b.length; i++) {
        if (t >= b.start(i) && b.end(i) - t > 1.5) {
          target = Math.min(t + 0.4, b.end(i) - 0.5);
          break;
        }
      }
    }
    // Yüksek PTS adasında mahsur kalma: oynatma 4+ sn donukken başka bir zaman aralığı aktif büyüyorsa oraya geç
    if (target === null && Date.now() - gapStuckSince >= 4000) {
      for (let i = 0; i < b.length; i++) {
        if (!isDisjointOther(i)) continue;
        const prev = gapSnap && gapSnap.find((r) => Math.abs(r.start - b.start(i)) < 1.0);
        if ((prev ? b.end(i) - prev.end > 0.5 : true) && b.end(i) - b.start(i) > 1.0) {
          target = Math.max(b.start(i) + 0.1, b.end(i) - 2.0);
          break;
        }
      }
    }
    if (target === null) return;
    gapLastJump = Date.now();
    gapStuckSince = 0;
    gapSnap = null;
    report('oynatma takıldı (t=' + t.toFixed(2) + ', aralıklar: ' + ranges.join(' ') + ') → ' + target.toFixed(2) + ' noktasına atlandı');
    try {
      v.currentTime = target;
    } catch (e) {
      /* yok say */
    }
  }, 500);

  let pageEnabled = true;
  let pageShowBanner = true;
  let disabledChannels = new Set();
  let currentChannel = '';
  function isActive() {
    return pageEnabled && (!currentChannel || !disabledChannels.has(currentChannel)) && currentState !== 'whitelisted';
  }
  function deactivateUi() {
    lingering = false;
    stopCurtain();
    hideBanner();
    restoreOverlayVideos();
    gapStuckSince = 0;
    gapSnap = null;
    gapLastT = -1;
  }
  browser.storage.local.get({ enabled: true, showBanner: true, disabledChannels: [] }).then((r) => {
    pageEnabled = r.enabled !== false;
    pageShowBanner = r.showBanner !== false;
    disabledChannels = new Set(Array.isArray(r.disabledChannels) ? r.disabledChannels.map((ch) => String(ch).toLowerCase()) : []);
    if (!isActive()) deactivateUi();
  });
  browser.storage.onChanged.addListener((c) => {
    if (c.enabled) pageEnabled = c.enabled.newValue;
    if (c.showBanner) {
      pageShowBanner = c.showBanner.newValue;
      if (!pageShowBanner) hideBanner();
    }
    if (c.disabledChannels) {
      disabledChannels = new Set(Array.isArray(c.disabledChannels.newValue) ? c.disabledChannels.newValue.map((ch) => String(ch).toLowerCase()) : []);
    }
    if (!isActive()) deactivateUi();
  });

  function milestoneText(count, adSeconds) {
    const mins = Math.round((Number(adSeconds) || 0) / 60);
    return mins >= 1 ? t('bannerMilestone', [String(count), String(mins)]) : t('bannerMilestoneShort', [String(count)]);
  }

  // Reklam arası bittikten sonraki tek seferlik etkileşimler:
  //  1) Yeterince perdesiz atlatma olduysa bir kez puan isteği (banner'da "★ Puan ver").
  //  2) 10/50/100... gibi eşiklerde kısa kutlama ("~5 dk reklam izlemedin").
  // Aynı reklam bitişi tekrar gelse de (durum yenilemesi, sayfa yeniden yükleme) yalnızca bir kez işlenir.
  const seenAdEnds = new Set();
  async function maybeShowEngagement(status) {
    if (!pageShowBanner || !isActive()) return;
    const adId = status.adId;
    if (!adId || seenAdEnds.has(adId)) return;
    if (status.endedAt && Date.now() - status.endedAt > 15000) return; // eski durumun tekrarı
    seenAdEnds.add(adId);
    if (seenAdEnds.size > 50) seenAdEnds.delete(seenAdEnds.values().next().value);

    // Puan isteği yalnızca reklamı hiç perde çıkmadan atlatabildiğimiz anlarda: kullanıcı değeri yeni görmüş olur.
    // Tıklanıp kapatılmadıysa en fazla 3 kez (5., 25., 75. perdesiz atlatmada) gösterilir.
    let nudgeShown = false;
    if (status.clean) {
      let stored = { rateActionDone: false, rateBannerShows: 0, rateNudgeSeen: false };
      try {
        stored = await browser.storage.local.get({ rateActionDone: false, rateBannerShows: 0, rateNudgeSeen: false });
      } catch (e) {
        /* yok say */
      }
      if (!stored.rateActionDone) {
        const shows = Number(stored.rateBannerShows) || (stored.rateNudgeSeen ? 1 : 0);
        const nextThreshold = RATE_CLEAN_THRESHOLDS[shows];
        if (nextThreshold && Number(status.cleanAdBreaks) >= nextThreshold) {
          if (!pageShowBanner || !isActive() || currentState !== 'idle') return;
          try {
            await browser.storage.local.set({ rateBannerShows: shows + 1, rateNudgeSeen: true });
          } catch (e) {
            /* yok say: yine de göster */
          }
          if (showRatingBanner(Number(status.endedAfter))) nudgeShown = true;
        }
      }
    }
    if (nudgeShown) return;

    const n = Number(status.adBreaks);
    if (MILESTONES.includes(n)) {
      showBanner(milestoneText(n, status.adSeconds), '#f5a623', 6000);
    }
  }

  function renderInner(status) {
    if (!isActive() || (status && status.state === 'whitelisted')) {
      deactivateUi();
      return;
    }
    if (!status) {
      releaseCurtain();
      return hideBanner();
    }
    if (status.state === 'hide') {
      lingering = false;
      hideBanner();
      startCurtain(status.endsAt);
      return;
    }
    releaseCurtain();
    if (!pageShowBanner) {
      hideBanner();
      return;
    }
    if (status.state === 'backup') {
      showBanner(t('bannerBackup', [String(status.quality)]), '#3ddc84');
    } else if (status.state === 'idle' && status.endedAfter) {
      showBanner(t('bannerEnded', [String(status.endedAfter)]), '#9147ff', 3000);
      maybeShowEngagement(status);
    } else {
      hideBanner();
    }
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'ttv-status') render(msg.status);
    else if (msg.type === 'ttv-preview-rate-banner') showRatingBanner(30);
  });

  // Güvenlik ağı: "bitti" mesajı kaçarsa perde takılı kalmasın.
  setInterval(() => {
    if (curtainActive && curtainEndsAt && Date.now() > curtainEndsAt + 20000) {
      browser.runtime.sendMessage({ type: 'getTabStatus' }).then((s) => render(s)).catch(() => stopCurtain());
    }
  }, 5000);
})();

// ---------- Ön ısıtma: imleç bir kanal bağlantısına gelince ----------
// Kanal açılmadan önce arka planda yedek oturumlar açılır; açılış reklamı gelirse bunlardan
// birine anında geçilebilir.
(function () {
  if (window.top !== window) return;
  const RESERVED = new Set([
    'directory', 'videos', 'settings', 'search', 'p', 'downloads', 'jobs', 'turbo', 'prime', 'subscriptions',
    'inventory', 'wallet', 'drops', 'friends', 'messages', 'privacy', 'legal', 'store', 'bits', 'login', 'signup',
    'following', 'browse', 'moderator', 'u', 'popout', 'embed', 'clip', 'clips', 'collections', 'team', 'event',
  ]);
  let timer = null;
  let lastSent = '';
  let lastSentAt = 0;
  function channelFromLink(a) {
    if (!a || !a.getAttribute) return null;
    const href = a.getAttribute('href') || '';
    const m = /^(?:https:\/\/(?:www|m)\.twitch\.tv)?\/([A-Za-z0-9_]{2,25})\/?$/.exec(href);
    if (!m) return null;
    const name = m[1].toLowerCase();
    if (RESERVED.has(name)) return null;
    if (location.pathname.replace(/\//g, '').toLowerCase() === name) return null; // zaten bu kanaldayız
    return name;
  }
  document.addEventListener(
    'mouseover',
    (e) => {
      const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      const name = channelFromLink(a);
      clearTimeout(timer);
      if (!name) return;
      timer = setTimeout(() => {
        if (name === lastSent && Date.now() - lastSentAt < 60000) return;
        lastSent = name;
        lastSentAt = Date.now();
        browser.runtime.sendMessage({ type: 'prewarm', channel: name, why: 'imleç' }).catch(() => {});
      }, 120);
    },
    { passive: true, capture: true }
  );
})();
