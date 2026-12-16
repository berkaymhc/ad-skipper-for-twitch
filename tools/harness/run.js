// Otomatik test düzeneği (v2).
// Eklentiyi geçici olarak yüklenmiş ayrı bir Firefox profili açar, Twitch kanallarını izler,
// eklenti loglarını ve sayfadaki gerçek durumu (video ilerliyor mu, Twitch reklam arayüzü,
// perde) kaydeder, olaylarda ekran görüntüsü alır.
//
// Kullanım:
//   node run.js --channels a,b --minutes 30 [--headless] [--tag ad]
//   node run.js --zap 75 --minutes 60 --headless     (popüler kanallar arasında gezer → preroll avı)
//   node run.js --top 3 --minutes 120 --headless     (en popüler 3 kanalı uzun süre izler → midroll)
//   --noext  eklentisiz çalıştırır (karşılaştırma için)
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

// Geçici Firefox profilleri C: yerine D: üzerinde (tools/harness/tmp) dursun; zorla kapatılan
// eski koşulardan kalanlar her başlangıçta silinir (aynı anda çalışan başka koşu yoksa).
const TMP_DIR = path.join(__dirname, 'tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });
process.env.TMP = TMP_DIR;
process.env.TEMP = TMP_DIR;
process.env.TMPDIR = TMP_DIR;
for (const n of fs.readdirSync(TMP_DIR)) {
  const full = path.join(TMP_DIR, n);
  try {
    if (Date.now() - fs.statSync(full).mtimeMs > 2 * 3600 * 1000) fs.rmSync(full, { recursive: true, force: true });
  } catch (e) { /* kullanımda olabilir */ }
}
const { Builder, By } = require('selenium-webdriver');
const firefox = require('selenium-webdriver/firefox');

const args = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (a.startsWith('--')) args[a.slice(2)] = arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true;
});
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, 'out', args.tag || new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(OUT, { recursive: true });
const minutes = parseFloat(args.minutes || '10');
const EXT_ID = 'ttv-kesintisiz@ttv-kesintisiz';
const UUID = '7d1c3f2a-5b6e-4c8d-9a0f-123456789abc';
const POPUP = 'moz-extension://' + UUID + '/popup/popup.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(...a) {
  const line = '[' + new Date().toISOString().slice(11, 19) + '] ' + a.join(' ');
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'harness.log'), line + '\n');
}

function buildXpi() {
  const xpi = path.join(OUT, 'ext.zip');
  if (fs.existsSync(xpi)) fs.unlinkSync(xpi);
  execFileSync('C:\\Windows\\System32\\tar.exe', ['-a', '-c', '-f', xpi, 'manifest.json', 'src', 'popup', 'icons', '_locales'], { cwd: ROOT });
  return xpi;
}

async function gql(query) {
  const r = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { 'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko' },
    body: JSON.stringify({ query }),
  });
  return r.json();
}

async function topChannels(n) {
  // GQL tek sayfada en fazla 30 veriyor (ikinci sayfa integrity istiyor). 30'dan fazlası için
  // popüler kategorilerin en çok izlenen yayınlarıyla tamamla.
  const out = [];
  const add = (login) => { if (login && !out.includes(login)) out.push(login); };
  const j = await gql('query{streams(first:30){edges{node{broadcaster{login}}}}}');
  for (const e of (j.data && j.data.streams && j.data.streams.edges) || []) add(e.node.broadcaster && e.node.broadcaster.login);
  if (out.length < n) {
    const g = await gql('query{games(first:20){edges{node{streams(first:10){edges{node{broadcaster{login}}}}}}}}');
    const games = (g.data && g.data.games && g.data.games.edges) || [];
    // Kategorileri sırayla harmanla (önce her kategorinin 1. yayını, sonra 2. ...)
    for (let k = 0; k < 10; k++) for (const ge of games) {
      const st = (ge.node.streams && ge.node.streams.edges) || [];
      if (st[k]) add(st[k].node.broadcaster && st[k].node.broadcaster.login);
    }
  }
  return out.slice(0, n);
}

// Sayfada çalışır: oynatıcının gerçek durumu
const PAGE_PROBE = `
const v = [...document.querySelectorAll('video')].sort((a,b)=>(b.clientWidth*b.clientHeight)-(a.clientWidth*a.clientHeight))[0];
const q = (s) => document.querySelector(s);
const vis = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
const curtain = q('#ttv-kesintisiz-curtain');
const banner = q('#ttv-kesintisiz-banner');
const adSel = ['[data-a-target="video-ad-label"]','[data-a-target="video-ad-countdown"]','[data-test-selector="sad-overlay"]','.video-ad-label','[class*="AdLabel"]'];
let adUi = adSel.filter((s)=>vis(q(s)));
const player = q('[data-a-target="video-player"]');
let adText = '';
if (player) { let t = player.innerText || ''; for (const x of [curtain, banner]) if (x && x.innerText) t = t.split(x.innerText).join(''); const m = /(Reklam|Ad )[^\\n]{0,40}|\\b\\d:\\d\\d\\b[^\\n]{0,10}/.exec(t); if (m) adText = m[0]; }
const offline = !!q('[data-a-target="player-overlay-content-gate"], [data-a-target="player-state-offline"], .offline-recommendations-video-player') || /çevrimdışı|offline/i.test((player && player.innerText) || '');
const err = q('[data-a-target="player-overlay-content-gate"] p, .content-overlay-gate__allow-pointers p');
return {
  t: v ? +v.currentTime.toFixed(2) : null,
  paused: v ? v.paused : null,
  rs: v ? v.readyState : null,
  muted: v ? v.muted : null,
  buf: v && v.buffered.length ? +(v.buffered.end(v.buffered.length-1) - v.currentTime).toFixed(1) : 0,
  videos: document.querySelectorAll('video').length,
  iframes: [...document.querySelectorAll('iframe')].filter(f=>vis(f)).map(f=>(f.src||'').slice(0,60)),
  curtain: vis(curtain) && curtain.style.opacity !== '0',
  banner: banner && banner.style.opacity !== '0' ? banner.textContent.slice(0,80) : '',
  adUi, adText, offline, err: err ? err.textContent.slice(0,120) : '',
  url: location.pathname,
};`;

async function main() {
  const useExt = !args.noext;
  const opts = new firefox.Options();
  opts.setBinary('C:\\Program Files\\Mozilla Firefox\\firefox.exe');
  if (args.headless) opts.addArguments('-headless');
  opts.addArguments('-width=1400', '-height=900');
  opts.setPreference('extensions.webextensions.uuids', JSON.stringify({ [EXT_ID]: UUID }));
  opts.setPreference('media.autoplay.default', 0);
  opts.setPreference('media.autoplay.blocking_policy', 0);
  opts.setPreference('media.volume_scale', '0.0');
  opts.setPreference('dom.min_background_timeout_value', 1000);
  opts.setPreference('intl.accept_languages', 'tr-TR, tr, en-US, en');
  const service = new firefox.ServiceBuilder(path.join(__dirname, 'bin', 'geckodriver.exe')).addArguments('--allow-system-access');
  const driver = await new Builder().forBrowser('firefox').setFirefoxOptions(opts).setFirefoxService(service).build();
  let popupHandle = null;
  if (useExt) {
    await driver.installAddon(buildXpi(), true);
    const before = await driver.getAllWindowHandles();
    await driver.setContext('chrome');
    await driver.executeScript(
      'gBrowser.selectedTab = gBrowser.addTab(arguments[0], {triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});',
      POPUP
    );
    await driver.setContext('content');
    await sleep(1500);
    popupHandle = (await driver.getAllWindowHandles()).find((h) => !before.includes(h));
    await driver.switchTo().window(popupHandle);
    if (args.settings) {
      await driver.executeAsyncScript(
        'const done = arguments[arguments.length-1]; browser.storage.local.set(JSON.parse(arguments[0])).then(()=>done(true));',
        args.settings
      );
    }
  }

  let channels;
  let zapList = [];
  if (args.zap) {
    zapList = await topChannels(parseInt(args.pool || '30', 10));
    if (args.skip) zapList = zapList.slice(parseInt(args.skip, 10));
    if (args.every) zapList = zapList.filter((_, i) => i % parseInt(args.every, 10) === parseInt(args.offset || '0', 10));
    channels = [zapList.shift()];
  } else if (args.top) {
    channels = await topChannels(parseInt(args.top, 10));
  } else {
    channels = String(args.channels || 'zackrawrr').split(',').filter(Boolean);
  }
  log('Başladı. eklenti:', useExt, '· kanallar:', channels.join(', '), args.zap ? '· zap ' + args.zap + 's' : '', '· süre:', minutes, 'dk · çıktı:', OUT);

  // Bant genişliği: test tarayıcıları en düşük kalitede oynatsın (--hq ile kapatılır), böylece aynı
  // anda çok sayıda test çalışabilir. Twitch oynatıcısı kaliteyi localStorage'dan okur.
  if (!args.hq) {
    // Eklenti penceresine dokunmamak için ayrı sekmede ayarla, sonra kapat.
    const back = await driver.getWindowHandle();
    await driver.switchTo().newWindow('tab');
    await driver.get('https://www.twitch.tv/robots.txt');
    await driver.executeScript("localStorage.setItem('video-quality', JSON.stringify({default:'160p30'})); localStorage.setItem('s-qs-ts', String(Date.now()));").catch(() => {});
    await driver.close();
    await driver.switchTo().window(back);
  }

  const tabs = {};
  for (let i = 0; i < channels.length; i++) {
    await driver.switchTo().newWindow('tab');
    await driver.get('https://www.twitch.tv/' + channels[i]);
    tabs[i] = { handle: await driver.getWindowHandle(), ch: channels[i], openedAt: Date.now(), last: null, episode: null };
    log('Açıldı:', channels[i]);
    await sleep(2500);
  }

  const shotPlan = [];
  const summary = { opened: channels.length, episodes: [] };
  let lastT = '';
  const end = Date.now() + minutes * 60000;
  let tick = 0;

  async function shot(slot, label) {
    const tb = tabs[slot];
    try {
      await driver.switchTo().window(tb.handle);
      const f = path.join(OUT, new Date().toISOString().slice(11, 19).replace(/:/g, '') + '_' + tb.ch + '_' + label + '.png');
      fs.writeFileSync(f, await driver.takeScreenshot(), 'base64');
      log('  ekran:', path.basename(f));
    } catch (e) {
      log('  ekran alınamadı:', e.message);
    }
  }

  while (Date.now() < end) {
    tick++;
    // 1) Eklenti logları
    if (popupHandle) {
      await driver.switchTo().window(popupHandle);
      let r = { logs: [] };
      try {
        r = await driver.executeAsyncScript(
          "const done = arguments[arguments.length-1]; browser.runtime.sendMessage({type:'getLogs'}).then(done, e=>done({logs:[], err:String(e)}));"
        );
      } catch (e) { /* yok say */ }
      const fresh = (r.logs || []).filter((l) => l.t > lastT);
      if (fresh.length) lastT = fresh[fresh.length - 1].t;
      for (const l of fresh) {
        const body = l.msg + (l.data !== undefined ? ' ' + (typeof l.data === 'string' ? l.data : JSON.stringify(l.data)) : '');
        fs.appendFileSync(path.join(OUT, 'ext.log'), l.t + ' [' + l.level + '] ' + body + '\n');
        if (l.level === 'debug') continue;
        if (/Akış dışı reklam isteği engellendi/.test(l.msg)) continue;
        log('EXT ' + l.t.slice(11, 19) + ' ' + body.slice(0, 300));
        if (/twitch-maf-ad|İkincil oynatıcı|Reklam başladı/.test(body)) {
          const m = /: ([a-z0-9_]+)(?: |$)/i.exec(l.msg);
          const slots = Object.keys(tabs).filter((k) => m && tabs[k].ch === m[1].toLowerCase());
          const label = /maf/.test(body) ? 'maf' : /İkincil/.test(body) ? 'ikincil' : 'reklam';
          for (const s of slots) for (const d of [1000, 6000, 15000, 30000, 50000, 70000]) shotPlan.push({ at: Date.now() + d, slot: s, label: label + d / 1000 });
        }
      }
    }

    // 2) Sayfa durumu
    for (const slot of Object.keys(tabs)) {
      const tb = tabs[slot];
      let st;
      try {
        await driver.switchTo().window(tb.handle);
        st = await driver.executeScript(PAGE_PROBE);
      } catch (e) {
        continue;
      }
      st.at = Date.now();
      fs.appendFileSync(path.join(OUT, 'page.jsonl'), JSON.stringify({ ch: tb.ch, ...st }) + '\n');
      const prev = tb.last;
      const advancing = prev && st.t != null && prev.t != null && st.t > prev.t + 0.5;
      const twitchAd = st.adUi.length > 0 || /Reklam|Ad \d/.test(st.adText);
      const bad = twitchAd || st.curtain || st.offline || !!st.err;
      if (bad && !tb.episode) {
        tb.episode = { ch: tb.ch, start: st.at, sinceOpen: Math.round((st.at - tb.openedAt) / 1000), twitchAd, curtain: st.curtain, offline: st.offline, err: st.err, frozen: 0, adText: st.adText, adUi: st.adUi };
        log('BÖLÜM BAŞLADI', tb.ch, JSON.stringify({ twitchAd, curtain: st.curtain, offline: st.offline, err: st.err, adUi: st.adUi, adText: st.adText, banner: st.banner, açılıştanSn: tb.episode.sinceOpen }));
        for (const d of [0, 8000, 20000]) shotPlan.push({ at: Date.now() + d, slot, label: 'bolum' + d / 1000 });
      } else if (tb.episode) {
        const e = tb.episode;
        e.twitchAd = e.twitchAd || twitchAd;
        e.curtain = e.curtain || st.curtain;
        e.offline = e.offline || st.offline;
        if (!advancing) e.frozen++;
        if (!bad) {
          e.dur = Math.round((st.at - e.start) / 1000);
          log('BÖLÜM BİTTİ', tb.ch, JSON.stringify(e));
          summary.episodes.push(e);
          tb.episode = null;
          for (const d of [1000, 5000, 10000]) shotPlan.push({ at: Date.now() + d, slot, label: 'sonra' + d / 1000 });
          tb.holdUntil = Date.now() + 12000;
        }
      }
      if (prev && !advancing && !bad && st.t != null && !st.paused) {
        tb.frozenTicks = (tb.frozenTicks || 0) + 1;
        if (tb.frozenTicks === 3) {
          log('DONMA', tb.ch, JSON.stringify(st));
          shotPlan.push({ at: Date.now(), slot, label: 'donma' });
        }
      } else tb.frozenTicks = 0;
      if (tick % 20 === 0) log('durum', tb.ch, 't=' + st.t, 'buf=' + st.buf, 'rs=' + st.rs, st.banner ? 'etiket="' + st.banner + '"' : '');
      tb.last = st;

      if (tick % 4 === 1) {
        for (const sel of [
          '[data-a-target="content-classification-gate-overlay-start-watching-button"]',
          '[data-a-target="player-overlay-mature-accept"]',
          '[data-a-target="consent-banner-accept"]',
        ]) {
          for (const el of await driver.findElements(By.css(sel))) {
            await el.click().catch(() => {});
            log('engel geçildi:', tb.ch, sel);
          }
        }
        await driver.executeScript("const v=document.querySelector('video'); if(v && v.paused){ v.muted=true; v.play().catch(()=>{}); }").catch(() => {});
      }

      if (args.zap && zapList.length) {
        const age = (Date.now() - tb.openedAt) / 1000;
        if (age > parseFloat(args.zap) && (!tb.episode || age > 150) && Date.now() > (tb.holdUntil || 0)) {
          if (tb.episode) {
            log('BÖLÜM KESİLDİ (zap)', tb.ch, JSON.stringify(tb.episode));
            summary.episodes.push({ ...tb.episode, cut: true });
            tb.episode = null;
          }
          tb.ch = zapList.shift();
          if (args.prewarm && popupHandle) {
            // İmleç bağlantıya gelmiş gibi: kanalı önceden ısıt, sonra aç
            await driver.switchTo().window(popupHandle);
            await driver.executeScript("browser.runtime.sendMessage({type:'prewarm', channel: arguments[0], why: 'test'})", tb.ch);
            await sleep(parseFloat(args.prewarm) * 1000);
            await driver.switchTo().window(tb.handle);
          }
          tb.openedAt = Date.now();
          tb.last = null;
          summary.opened++;
          await driver.get('https://www.twitch.tv/' + tb.ch);
          log('Zap →', tb.ch, '(kalan ' + zapList.length + ')');
        }
      }
    }

    for (const s of shotPlan.filter((x) => x.at <= Date.now())) {
      shotPlan.splice(shotPlan.indexOf(s), 1);
      if (tabs[s.slot]) await shot(s.slot, s.label);
    }
    if (args.zap && !zapList.length && Object.values(tabs).every((t) => (Date.now() - t.openedAt) / 1000 > parseFloat(args.zap))) break;
    await sleep(2000);
  }

  for (const slot of Object.keys(tabs)) await shot(slot, 'son');
  if (popupHandle) {
    await driver.switchTo().window(popupHandle);
    const all = await driver.executeAsyncScript("const done = arguments[arguments.length-1]; browser.runtime.sendMessage({type:'getLogs'}).then(done);");
    fs.writeFileSync(path.join(OUT, 'ext-final.json'), JSON.stringify(all, null, 1));
    summary.stats = all.stats;
  }
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
  log('BİTTİ. açılan kanal:', summary.opened, '· bölüm:', summary.episodes.length, '· istatistik:', JSON.stringify(summary.stats || {}));
  await driver.quit();
}

main().catch((e) => {
  log('HATA:', e.stack || e);
  process.exit(1);
});
