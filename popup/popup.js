(async function () {
  const $ = (id) => document.getElementById(id);
  const t = (key, subs) => browser.i18n.getMessage(key, subs) || key;

  // Statik metinler: data-i18n="anahtar" -> textContent
  document.documentElement.lang = browser.i18n.getUILanguage();
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);

  const SETTING_KEYS = ['enabled', 'showBanner', 'prewarmHover', 'debug'];
  let currentChannel = '';

  // Geliştirici / test araçları yalnızca eklenti geçici olarak yüklendiğinde görünür.
  let isDevInstall = false;
  try {
    if (browser.management && typeof browser.management.getSelf === 'function') {
      const selfInfo = await browser.management.getSelf();
      isDevInstall = !!(selfInfo && selfInfo.installType === 'development');
    }
  } catch (e) {
    isDevInstall = false;
  }
  $('debugRow').hidden = !isDevInstall;

  // Puan hatırlatıcısı: banner açıkken oynatıcıda reklam sonrası bir kez sorulur;
  // bu kart, banner'ı hiç görmemiş kullanıcılar için yedektir. İkisi de aynı bayrağı kullanır.
  const RATE_AFTER_AD_BREAKS = 5;
  const SUPPORT_AFTER_AD_BREAKS = 50;
  const initFlags = await browser.storage.local.get({ rateNudgeSeen: false, supportNudgeSeen: false });
  let rateNudgeSeen = !!initFlags.rateNudgeSeen;
  let supportNudgeSeen = !!initFlags.supportNudgeSeen;
  let rateCardOpen = false; // kart şu an açık mı? (gerçek ya da önizleme)
  let ratePreview = false;
  let supportCardOpen = false;
  let supportPreview = false;
  let lastAdBreaks = 0;
  let lastCleanAdBreaks = 0;
  let lastAdSeconds = 0;
  let lastShowBanner = true;

  browser.storage.onChanged.addListener((c) => {
    if (c.rateNudgeSeen) {
      rateNudgeSeen = !!c.rateNudgeSeen.newValue;
      updateRatePrompt();
    }
    if (c.supportNudgeSeen) {
      supportNudgeSeen = !!c.supportNudgeSeen.newValue;
      updateSupportPrompt();
    }
  });

  function updateRatePrompt() {
    if (!rateCardOpen && !ratePreview && !rateNudgeSeen && !lastShowBanner && lastCleanAdBreaks >= RATE_AFTER_AD_BREAKS) {
      // İlk gösterimde "gösterildi" işaretlenir: bir daha asla (sessizce kapansa bile) gösterilmez.
      rateCardOpen = true;
      rateNudgeSeen = true;
      browser.storage.local.set({ rateNudgeSeen: true }).catch(() => {});
    }
    $('ratePrompt').hidden = !(rateCardOpen || ratePreview);
  }

  function updateSupportPrompt() {
    if (!$('ratePrompt').hidden && !supportPreview) {
      $('supportPrompt').hidden = true;
      return;
    }
    if (!supportCardOpen && !supportPreview && !supportNudgeSeen && lastAdBreaks >= SUPPORT_AFTER_AD_BREAKS) {
      supportCardOpen = true;
      supportNudgeSeen = true;
      browser.storage.local.set({ supportNudgeSeen: true }).catch(() => {});
    }
    const visible = supportCardOpen || supportPreview;
    $('supportPrompt').hidden = !visible;
    if (visible) {
      const count = supportPreview ? Math.max(lastAdBreaks, SUPPORT_AFTER_AD_BREAKS) : lastAdBreaks;
      const mins = Math.round(lastAdSeconds / 60);
      const displayMins = supportPreview && mins < 1 ? 25 : mins;
      $('supportNudgeTitle').textContent = t('supportNudgeTitle', [String(count)]);
      $('supportNudgeText').textContent = displayMins >= 1
        ? t('supportNudgeText', [String(displayMins)])
        : t('supportNudgeTextShort');
    }
  }

  // Devre dışı kanallar listesi (aç/kapa durumu yenilemelerde korunur).
  let blockedOpen = false;
  let blockedSig = '';
  function applyBlockedUi() {
    $('blockedToggle').setAttribute('aria-expanded', blockedOpen ? 'true' : 'false');
    $('blockedList').hidden = !blockedOpen;
  }
  function renderBlockedChannels(list) {
    const arr = list || [];
    $('blockedSection').hidden = arr.length === 0;
    if (!arr.length) {
      blockedOpen = false;
      if (blockedSig !== '') {
        blockedSig = '';
        $('blockedList').textContent = '';
      }
      applyBlockedUi();
      return;
    }
    $('blockedLabel').textContent = t('disabledListTitle', [String(arr.length)]);
    const sig = arr.join('\n');
    if (sig !== blockedSig) {
      blockedSig = sig;
      const ul = $('blockedList');
      ul.textContent = '';
      for (const ch of arr) {
        const li = document.createElement('li');
        li.className = 'blocked-item';
        const name = document.createElement('span');
        name.className = 'blocked-name';
        name.textContent = ch;
        name.title = ch;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'blocked-remove';
        btn.textContent = t('btnRemoveChannel');
        const label = t('btnRemoveChannelTitle', [ch]);
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.addEventListener('click', async () => {
          try {
            const stored = await browser.storage.local.get({ disabledChannels: [] });
            const next = (Array.isArray(stored.disabledChannels) ? stored.disabledChannels : [])
              .map((c) => String(c).toLowerCase())
              .filter((c) => c && c !== ch);
            await browser.storage.local.set({ disabledChannels: Array.from(new Set(next)) });
            refresh();
          } catch (err) {
            $('msg').textContent = String(err && err.message ? err.message : err);
          }
        });
        li.append(name, btn);
        ul.append(li);
      }
    }
    applyBlockedUi();
  }

  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const tabId = tab ? tab.id : -1;

  async function refresh() {
    try {
      const s = await browser.runtime.sendMessage({ type: 'getStatus', tabId });
      const manifestVersion = browser.runtime.getManifest().version;
      if (!s || s.version !== manifestVersion) {
        currentChannel = '';
        $('channelRow').hidden = true;
        $('status').className = 'status idle';
        $('status').textContent = t('statusStaleBackground');
        return;
      }
      $('version').textContent = 'v' + s.version;
      for (const k of SETTING_KEYS) $(k).checked = !!s.settings[k];
      const showDevTools = isDevInstall && !!s.settings.debug;
      $('diagnose').hidden = !showDevTools; // teşhis çok sayıda istek atar: yalnızca geçici kurulum + hata ayıklamada
      $('diagResult').hidden = !showDevTools;
      $('previewRate').hidden = !showDevTools; // hatırlatıcıyı beklemeden görmek için (yalnızca geçici kurulum + hata ayıklamada)
      $('previewSupport').hidden = !showDevTools; // destek kartını beklemeden görmek için (yalnızca geçici kurulum + hata ayıklamada)

      const st = s.tabStatus;
      const box = $('status');
      box.className = 'status ' + (st ? st.state : 'idle');
      if (!s.settings.enabled) box.textContent = t('statusOff');
      else if (!st) box.textContent = t('statusNoStream');
      else if (st.state === 'whitelisted') box.textContent = t('statusWhitelisted', [String(st.channel)]);
      else if (st.state === 'backup') box.textContent = t('statusBackup', [String(st.quality), String(st.source)]);
      else if (st.state === 'hide') box.textContent = t('statusHide');
      else box.textContent = st.endedAfter
        ? t('statusWatchingLastAd', [String(st.channel), String(st.endedAfter)])
        : t('statusWatching', [String(st.channel)]);

      const disabledAll = Array.isArray(s.settings.disabledChannels)
        ? Array.from(new Set(s.settings.disabledChannels.map((c) => String(c).toLowerCase()).filter(Boolean)))
        : [];
      renderBlockedChannels(disabledAll);

      const channelRow = $('channelRow');
      if (s.settings.enabled && st && st.channel) {
        currentChannel = String(st.channel).toLowerCase();
        $('channelDisabledLabel').textContent = t('optDisableChannel', [String(st.channel)]);
        $('channelDisabled').checked = disabledAll.includes(currentChannel);
        channelRow.hidden = false;
      } else {
        currentChannel = '';
        channelRow.hidden = true;
      }

      const labels = {
        adBreaks: 'statAdBreaks',
        backupPolls: 'statBackupPolls',
        hidePolls: 'statHidePolls',
        mafSeen: 'statMafSeen',
        csaiBlocked: 'statCsaiBlocked',
        playlistsSeen: 'statPlaylistsSeen',
      };
      $('stats').textContent = '';
      for (const [k, labelKey] of Object.entries(labels)) {
        const dt = document.createElement('dt');
        dt.textContent = t(labelKey);
        const dd = document.createElement('dd');
        dd.textContent = s.stats[k];
        $('stats').append(dt, dd);
      }
      lastShowBanner = !!s.settings.showBanner;
      lastAdBreaks = Number(s.stats.adBreaks) || 0;
      const cleanBreaks = Number(s.stats.cleanAdBreaks) || 0;
      lastCleanAdBreaks = cleanBreaks;
      lastAdSeconds = Number(s.stats.adSeconds) || 0;
      updateRatePrompt();
      updateSupportPrompt();

      // Kullanıcının kazandığı süre/değer özeti (veri yoksa görünmez).
      const savedMins = Math.round(lastAdSeconds / 60);
      $('valueSummary').hidden = lastAdBreaks <= 0;
      if (lastAdBreaks > 0) {
        $('valueTitle').textContent = t('valueTitle', [String(lastAdBreaks)]);
        const parts = [];
        if (cleanBreaks > 0) parts.push(t('valueClean', [String(cleanBreaks)]));
        if (savedMins >= 1) parts.push(t('valueTime', [String(savedMins)]));
        $('valueDetail').textContent = parts.join(' · ');
        $('valueDetail').hidden = parts.length === 0;
      }
    } catch (e) {
      currentChannel = '';
      $('channelRow').hidden = true;
      $('status').className = 'status idle';
      $('status').textContent = t('diagNoResponse');
    }
  }

  for (const k of SETTING_KEYS) {
    $(k).addEventListener('change', async (e) => {
      try {
        await browser.storage.local.set({ [k]: e.target.checked });
        refresh();
      } catch (err) {
        $('msg').textContent = String(err && err.message ? err.message : err);
      }
    });
  }

  $('channelDisabled').addEventListener('change', async (e) => {
    if (!currentChannel) return;
    try {
      const stored = await browser.storage.local.get({ disabledChannels: [] });
      const set = new Set(
        (Array.isArray(stored.disabledChannels) ? stored.disabledChannels : [])
          .map((c) => String(c).toLowerCase())
      );
      if (e.target.checked) set.add(currentChannel);
      else set.delete(currentChannel);
      await browser.storage.local.set({ disabledChannels: Array.from(set) });
      refresh();
    } catch (err) {
      $('msg').textContent = String(err && err.message ? err.message : err);
    }
  });

  $('blockedToggle').addEventListener('click', () => {
    blockedOpen = !blockedOpen;
    applyBlockedUi();
  });

  $('copyLogs').addEventListener('click', async () => {
    try {
      const r = await browser.runtime.sendMessage({ type: 'getLogs' });
      if (!r || !Array.isArray(r.logs)) {
        $('msg').textContent = t('diagNoResponse');
        return;
      }
      const lines = [
        t('extensionName') + ' v' + r.version,
        r.ua,
        t('logStatsLabel') + ': ' + JSON.stringify(r.stats),
        '',
        ...r.logs.map((l) => l.t + ' [' + l.level + '] ' + l.msg + (l.data !== undefined ? ' ' + (typeof l.data === 'string' ? l.data : JSON.stringify(l.data)) : '')),
      ];
      await navigator.clipboard.writeText(lines.join('\n'));
      $('msg').textContent = t('msgLogsCopied', [String(r.logs.length)]);
    } catch (e) {
      $('msg').textContent = t('diagError', [String(e && e.message ? e.message : e)]);
    }
  });

  $('diagnose').addEventListener('click', async () => {
    const btn = $('diagnose');
    const out = $('diagResult');
    btn.disabled = true;
    btn.textContent = t('btnDiagnoseRunning');
    out.textContent = '';
    try {
      const r = await browser.runtime.sendMessage({ type: 'diagnose', tabId });
      if (!r) {
        out.textContent = t('diagNoResponse');
      } else if (r.error) {
        out.textContent = r.code === 'noStream' ? t('diagNoStream') : r.error;
      } else {
        for (const res of r.results) {
          const line = document.createElement('div');
          line.className = !res.ok ? 'err' : res.ads ? 'bad' : 'ok';
          line.textContent = (!res.ok ? '⚠ ' : res.ads ? '✗ ' : '✓ ') + res.text;
          out.append(line);
        }
      }
    } catch (e) {
      out.textContent = t('diagError', [String(e)]);
    }
    btn.disabled = false;
    btn.textContent = t('btnDiagnose');
  });

  // Yanlışlıkla silmeyi önlemek için iki tıklama gerekir.
  let clearArmedUntil = 0;
  let clearResetTimer = null;
  $('clearLogs').addEventListener('click', async () => {
    if (Date.now() > clearArmedUntil) {
      clearArmedUntil = Date.now() + 3000;
      $('clearLogs').textContent = t('btnClearConfirm');
      $('msg').textContent = t('msgClearConfirm');
      clearTimeout(clearResetTimer);
      clearResetTimer = setTimeout(() => {
        $('clearLogs').textContent = t('btnClearLogs');
        $('msg').textContent = '';
      }, 3000);
      return;
    }
    clearArmedUntil = 0;
    clearTimeout(clearResetTimer);
    try {
      await browser.runtime.sendMessage({ type: 'clearLogs' });
      $('clearLogs').textContent = t('btnClearLogs');
      $('msg').textContent = t('msgLogsCleared');
    } catch (e) {
      $('clearLogs').textContent = t('btnClearLogs');
      $('msg').textContent = t('diagError', [String(e && e.message ? e.message : e)]);
    }
  });

  // İstatistikleri sıfırlama: yanlışlıkla silmemek için iki tıklama gerekir.
  let statsArmedUntil = 0;
  let statsResetTimer = null;
  $('resetStats').addEventListener('click', async () => {
    if (Date.now() > statsArmedUntil) {
      statsArmedUntil = Date.now() + 3000;
      $('resetStats').textContent = t('btnClearConfirm');
      $('msg').textContent = t('msgClearConfirm');
      clearTimeout(statsResetTimer);
      statsResetTimer = setTimeout(() => {
        $('resetStats').textContent = t('btnResetStats');
        $('msg').textContent = '';
      }, 3000);
      return;
    }
    statsArmedUntil = 0;
    clearTimeout(statsResetTimer);
    try {
      await browser.runtime.sendMessage({ type: 'resetStats' });
      $('resetStats').textContent = t('btnResetStats');
      $('msg').textContent = t('msgStatsReset');
      refresh();
    } catch (e) {
      $('resetStats').textContent = t('btnResetStats');
      $('msg').textContent = t('diagError', [String(e && e.message ? e.message : e)]);
    }
  });

  // Puan hatırlatıcısı: "Gerek yok" ya da bağlantıya tıklama kartı kapatır.
  // Gerçek kart açıldığı anda "gösterildi" işaretlendiği için bir daha çıkmaz; önizleme kalıcı değildir.
  function finishRatePrompt() {
    if (ratePreview) {
      ratePreview = false;
      updateRatePrompt();
      updateSupportPrompt();
      return;
    }
    rateCardOpen = false;
    updateRatePrompt();
    updateSupportPrompt();
  }
  $('rateDismiss').addEventListener('click', finishRatePrompt);
  $('rateLink').addEventListener('click', finishRatePrompt);
  $('previewRate').addEventListener('click', () => {
    ratePreview = true;
    updateRatePrompt();
    $('ratePrompt').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  function finishSupportPrompt() {
    if (supportPreview) {
      supportPreview = false;
      updateSupportPrompt();
      return;
    }
    supportCardOpen = false;
    updateSupportPrompt();
  }
  $('supportNudgeDismiss').addEventListener('click', finishSupportPrompt);
  $('supportNudgeLink').addEventListener('click', finishSupportPrompt);
  $('previewSupport').addEventListener('click', () => {
    supportPreview = true;
    updateSupportPrompt();
    $('supportPrompt').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  refresh();
  setInterval(refresh, 1500);

  // Geliştiriciye destek: kripto cüzdan adresini panoya kopyala
  const WALLETS = {
    ETH: '0x6202478693C1D842A6e5E6d2c01Ab985d12Fc91B',
    SOL: 'tFpP7tZUt6zb7YZPpQ11kXNmsc5YzpMXmahGMvCHhqS',
    TRX: 'TJJQLZ3k8eu8VPZUhnTjDqB7Qer4AqxH6A',
  };
  for (const btn of document.querySelectorAll('.crypto-btn')) {
    const coin = btn.dataset.coin;
    btn.title = t('supportCopyTitle', [coin + (btn.dataset.network ? ' (' + btn.dataset.network + ')' : '')]);
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(WALLETS[coin]);
        btn.classList.add('copied');
        btn.textContent = t('supportCopied');
        setTimeout(() => {
          btn.classList.remove('copied');
          btn.textContent = coin;
        }, 1800);
      } catch (e) {
        $('msg').textContent = WALLETS[coin];
      }
    });
  }
})();
