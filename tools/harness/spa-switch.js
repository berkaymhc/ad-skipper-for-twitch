// Sayfa yenilemeden kanal geçişi (SPA) testi: soldaki kenar çubuğundan başka kanala tıklar,
// oynatıcının yeni kanala gerçekten geçip geçmediğini ölçer.
//   node spa-switch.js --tag spaExt --switches 6 [--noext] [--headless] [--wait 25]
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const TMP_DIR = path.join(__dirname, 'tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });
process.env.TMP = TMP_DIR;
process.env.TEMP = TMP_DIR;
process.env.TMPDIR = TMP_DIR;
const { Builder, By } = require('selenium-webdriver');
const firefox = require('selenium-webdriver/firefox');

const args = {};
process.argv.slice(2).forEach((a, i, arr) => {
  if (a.startsWith('--')) args[a.slice(2)] = arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : true;
});
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(__dirname, 'out', args.tag || 'spa-' + Date.now());
fs.mkdirSync(OUT, { recursive: true });
const EXT_ID = 'ttv-kesintisiz@ttv-kesintisiz';
const UUID = '7d1c3f2a-5b6e-4c8d-9a0f-123456789abc';
const POPUP = 'moz-extension://' + UUID + '/popup/popup.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => {
  const line = '[' + new Date().toISOString().slice(11, 19) + '] ' + a.join(' ');
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'harness.log'), line + '\n');
};

const PROBE = `
const v = [...document.querySelectorAll('video')].sort((a,b)=>(b.clientWidth*b.clientHeight)-(a.clientWidth*a.clientHeight))[0];
const h = document.querySelector('[data-a-target="stream-title"]') || document.querySelector('h1');
return { url: location.pathname, t: v ? +v.currentTime.toFixed(2) : null, paused: v ? v.paused : null, rs: v ? v.readyState : null,
  src: v ? (v.currentSrc || v.src || '').slice(-12) : '', buf: v && v.buffered.length ? +(v.buffered.end(v.buffered.length-1) - v.currentTime).toFixed(1) : 0,
  name: (document.querySelector('h1') || {}).textContent || '', curtain: !!document.querySelector('#ttv-kesintisiz-curtain'),
  muted: v ? v.muted : null, vol: v ? +v.volume.toFixed(2) : null,
  btn: (document.querySelector('[data-a-target="player-play-pause-button"]') || {getAttribute(){return ''}}).getAttribute('data-a-player-state') || '',
  overlayPlay: !!document.querySelector('[data-a-target="player-overlay-play-button"], .player-overlay-background button[aria-label*="Oynat"], button[aria-label="Play"]'),
  ev: (window.__ttvEv || []).slice(-6).join(',') };`;
const HOOK = `if (!window.__ttvHook) { window.__ttvHook = 1; window.__ttvEv = [];
  const P = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { const r = P.apply(this, arguments);
    if (r && r.catch) r.catch((e) => window.__ttvEv.push('playRed:' + e.name + '@' + (performance.now()/1000).toFixed(1)));
    window.__ttvEv.push('play' + (this.muted ? 'M' : 'S') + '@' + (performance.now()/1000).toFixed(1)); return r; }; }`;

async function main() {
  const useExt = !args.noext;
  const opts = new firefox.Options();
  opts.setBinary('C:\\Program Files\\Mozilla Firefox\\firefox.exe');
  if (args.headless) opts.addArguments('-headless');
  opts.addArguments('-width=1400', '-height=900');
  opts.setPreference('extensions.webextensions.uuids', JSON.stringify({ [EXT_ID]: UUID }));
  // --realAutoplay: Firefox'un varsayılan otomatik oynatma engeli (sesli otomatik oynatma engellenir)
  if (!args.realAutoplay) {
    opts.setPreference('media.autoplay.default', 0);
    opts.setPreference('media.autoplay.blocking_policy', 0);
  }
  opts.setPreference('media.volume_scale', '0.0');
  opts.setPreference('intl.accept_languages', 'tr-TR, tr, en-US, en');
  const service = new firefox.ServiceBuilder(path.join(__dirname, 'bin', 'geckodriver.exe')).addArguments('--allow-system-access');
  const driver = await new Builder().forBrowser('firefox').setFirefoxOptions(opts).setFirefoxService(service).build();
  let popup = null;
  try {
    if (useExt) {
      const xpi = path.join(OUT, 'ext.zip');
      if (fs.existsSync(xpi)) fs.unlinkSync(xpi);
      execFileSync('C:\\Windows\\System32\\tar.exe', ['-a', '-c', '-f', xpi, 'manifest.json', 'src', 'popup', 'icons', '_locales'], { cwd: ROOT });
      await driver.installAddon(xpi, true);
      const before = await driver.getAllWindowHandles();
      await driver.setContext('chrome');
      await driver.executeScript(
        'gBrowser.selectedTab = gBrowser.addTab(arguments[0], {triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});',
        POPUP
      );
      await driver.setContext('content');
      await sleep(1500);
      popup = (await driver.getAllWindowHandles()).find((h) => !before.includes(h));
      await driver.switchTo().window(popup);
      await driver.executeAsyncScript("const d=arguments[arguments.length-1]; browser.storage.local.set({debug:true}).then(()=>d(true));");
    }
    await driver.switchTo().newWindow('tab');
    await driver.get('https://www.twitch.tv/robots.txt');
    await driver.executeScript("localStorage.setItem('video-quality', JSON.stringify({default:'160p30'}));").catch(() => {});
    if (args.sound) {
      // Kullanıcı daha önce sesi açmış gibi: Twitch sesi açık başlatmaya çalışır (otomatik oynatma engeline takılabilir)
      await driver.executeScript("localStorage.setItem('video-muted', JSON.stringify({default:false})); localStorage.setItem('volume', '0.5');").catch(() => {});
    }
    // Doğrudan yükleme (F5 / adres çubuğu) testleri: sayfada hiç kullanıcı etkileşimi yok
    const direct = [];
    const loads = (args.loads || '').split(',').filter(Boolean);
    for (const ch of loads) {
      const t0 = Date.now();
      await driver.get('https://www.twitch.tv/' + ch);
      let firstPlayMs = null;
      let p = null;
      for (let i = 0; i < 20; i++) {
        await sleep(1000);
        p = await driver.executeScript(PROBE);
        if (firstPlayMs === null && p.t > 1 && !p.paused) firstPlayMs = Date.now() - t0;
      }
      direct.push({ ch, firstPlayMs, last: p });
      log('DOĞRUDAN ' + ch + ' ' + (firstPlayMs !== null ? 'OYNADI ' + firstPlayMs + ' ms' : 'OYNAMADI'), JSON.stringify(p));
      if (firstPlayMs === null) fs.writeFileSync(path.join(OUT, 'direct_' + ch + '.png'), await driver.takeScreenshot(), 'base64');
    }
    const start = args.channel || 'zackrawrr';
    await driver.get('https://www.twitch.tv/' + start);
    const page = await driver.getWindowHandle();
    await driver.executeScript(HOOK).catch(() => {});
    log('Açıldı', start, 'eklenti=' + useExt);
    await sleep(parseInt(args.wait || '30', 10) * 1000);
    const results = [];
    const visited = new Set([start]);
    for (let s = 0; s < parseInt(args.switches || '6', 10); s++) {
      await driver.switchTo().window(page);
      const before = await driver.executeScript(PROBE);
      const links = await driver.findElements(By.css('a[data-a-id^="followed-channel-"], a[data-test-selector="recommended-channel"], .side-nav-card__link, a[data-a-target="side-nav-card"]'));
      let target = null;
      let targetName = '';
      for (const l of links) {
        const href = (await l.getAttribute('href').catch(() => '')) || '';
        const m = /twitch\.tv\/([A-Za-z0-9_]+)\/?$/.exec(href) || /^\/([A-Za-z0-9_]+)\/?$/.exec(href);
        if (!m || visited.has(m[1].toLowerCase())) continue;
        if (!(await l.isDisplayed().catch(() => false))) continue;
        target = l;
        targetName = m[1].toLowerCase();
        break;
      }
      if (!target) {
        log('Kenar çubuğunda tıklanacak kanal bulunamadı (' + links.length + ' bağlantı)');
        break;
      }
      visited.add(targetName);
      await driver.actions().move({ origin: target }).perform();
      await sleep(700);
      const clickedAt = Date.now();
      await target.click();
      log('Tıklandı →', targetName, '· önce t=' + before.t + ' src=' + before.src);
      let ok = false;
      let lastT = null;
      let advanceSince = 0;
      const samples = [];
      for (let i = 0; i < 25; i++) {
        await sleep(1000);
        const p = await driver.executeScript(PROBE);
        samples.push(p);
        const onNew = p.url.toLowerCase().includes(targetName) && p.src !== before.src;
        if (onNew && lastT !== null && p.t > lastT + 0.3 && !p.paused) {
          if (!advanceSince) advanceSince = Date.now();
          if (Date.now() - advanceSince >= 2500) {
            ok = true;
            break;
          }
        } else advanceSince = 0;
        lastT = p.t;
      }
      const last = samples[samples.length - 1];
      const res = { to: targetName, ok, firstSample: samples[0], ms: ok ? Date.now() - clickedAt - 2500 : null, last };
      results.push(res);
      log((ok ? 'TAMAM ' : 'TAKILDI ') + targetName + (ok ? ' ' + res.ms + ' ms' : ''), JSON.stringify(last));
      if (!ok) fs.writeFileSync(path.join(OUT, 'stuck_' + s + '_' + targetName + '.png'), await driver.takeScreenshot(), 'base64');
      await sleep(8000);
    }
    fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ direct, results }, null, 2));
    log('Özet: ' + results.filter((r) => r.ok).length + '/' + results.length + ' geçiş tamam');
  } finally {
    if (popup) {
      try {
        await driver.switchTo().window(popup);
        const r = await driver.executeAsyncScript("const d=arguments[arguments.length-1]; browser.runtime.sendMessage({type:'getLogs'}).then(d, e=>d({logs:[]}));");
        fs.writeFileSync(
          path.join(OUT, 'ext.log'),
          (r.logs || []).map((l) => l.t + ' [' + l.level + '] ' + l.msg + (l.data !== undefined ? ' ' + (typeof l.data === 'string' ? l.data : JSON.stringify(l.data)) : '')).join('\n')
        );
      } catch (e) {
        log('log alınamadı', e.message);
      }
    }
    await driver.quit().catch(() => {});
  }
}
main().catch((e) => {
  log('HATA', e.stack || e);
  process.exit(1);
});
