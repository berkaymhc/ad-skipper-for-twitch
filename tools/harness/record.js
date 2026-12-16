// Tanıtım videosu kaydı: AYNI kanal(lar) aynı anda iki Firefox'ta (eklentisiz + eklentili) açılır.
// Yayıncı reklam arası (midroll) verdiğinde reklam iki tarafa da aynı anda gelir; o bölüm iki
// taraftan da kare kare (ekran görüntüsü) diske yazılır. Sonra tools/harness/make-video.ps1 ile birleştirilir.
//
//   node record.js --top 3 --minutes 60 [--max 2] [--tag rec1] [--fps 6]
//   node record.js --channels a,b --minutes 60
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
const OUT = path.join(__dirname, 'out', args.tag || 'rec_' + new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(OUT, { recursive: true });
const minutes = parseFloat(args.minutes || '60');
const MAX_EVENTS = parseInt(args.max || '2', 10);
const MIN_GAP = 1000 / parseFloat(args.fps || '8');
const PRE_MS = 12000; // reklamdan önce tutulacak tampon
const POST_MS = 15000; // reklam bittikten sonra kayda devam
const IGNORE_OPEN_MS = parseInt(args.ignoreopen || '100', 10) * 1000; // açılış reklamlarını (preroll) sayma
const EXT_ID = 'ttv-kesintisiz@ttv-kesintisiz';
const UUID = '7d1c3f2a-5b6e-4c8d-9a0f-123456789abc';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(...a) {
  const line = '[' + new Date().toISOString().slice(11, 19) + '] ' + a.join(' ');
  console.log(line);
  fs.appendFileSync(path.join(OUT, 'record.log'), line + '\n');
}

function buildXpi() {
  const xpi = path.join(OUT, 'ext.zip');
  if (fs.existsSync(xpi)) fs.unlinkSync(xpi);
  execFileSync('C:\\Windows\\System32\\tar.exe', ['-a', '-c', '-f', xpi, 'manifest.json', 'src', 'popup', 'icons', '_locales'], { cwd: ROOT });
  return xpi;
}

async function topChannels(n) {
  const r = await fetch('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { 'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko' },
    body: JSON.stringify({ query: 'query{streams(first:30){edges{node{broadcaster{login}}}}}' }),
  });
  const j = await r.json();
  return j.data.streams.edges.map((e) => e.node.broadcaster && e.node.broadcaster.login).filter(Boolean).slice(0, n);
}

const PROBE = `
const v = [...document.querySelectorAll('video')].sort((a,b)=>(b.clientWidth*b.clientHeight)-(a.clientWidth*a.clientHeight))[0];
const q = (s) => document.querySelector(s);
const vis = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
const curtain = q('#ttv-kesintisiz-curtain');
const banner = q('#ttv-kesintisiz-banner');
const adSel = ['[data-a-target="video-ad-label"]','[data-a-target="video-ad-countdown"]','[data-test-selector="sad-overlay"]','.video-ad-label','[class*="AdLabel"]'];
const adUi = adSel.filter((s)=>vis(q(s)));
const player = q('[data-a-target="video-player"]');
let adText = '';
if (player) { let t = player.innerText || ''; for (const x of [curtain, banner]) if (x && x.innerText) t = t.split(x.innerText).join(''); const m = /(Reklam|Ad )[^\\n]{0,40}/.exec(t); if (m) adText = m[0]; }
const r = player ? player.getBoundingClientRect() : null;
// Reklam sırasında ayrıca açılan küçük/ikincil videolar (resim-içinde-resim reklam vb.)
const extra = [...document.querySelectorAll('video')].filter(x=>x!==v && x.clientWidth>40).map(x=>{const b=x.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(Math.round);});
return {
  ad: adUi.length > 0 || !!adText,
  adText,
  curtain: vis(curtain) && curtain.style.opacity !== '0',
  banner: banner && banner.style.opacity !== '0' ? banner.textContent.slice(0,80) : '',
  rect: r ? [r.x, r.y, r.width, r.height].map(Math.round) : null,
  extra,
  dpr: devicePixelRatio,
};`;

async function makeDriver(useExt) {
  const opts = new firefox.Options();
  opts.setBinary('C:\\Program Files\\Mozilla Firefox\\firefox.exe');
  if (!args.headful) opts.addArguments('-headless');
  opts.addArguments('-width=1280', '-height=800');
  opts.setPreference('extensions.webextensions.uuids', JSON.stringify({ [EXT_ID]: UUID }));
  opts.setPreference('media.autoplay.default', 0);
  opts.setPreference('media.autoplay.blocking_policy', 0);
  opts.setPreference('media.volume_scale', '0.0');
  opts.setPreference('intl.accept_languages', 'tr-TR, tr, en-US, en');
  const service = new firefox.ServiceBuilder(path.join(__dirname, 'bin', 'geckodriver.exe')).addArguments('--allow-system-access');
  const d = await new Builder().forBrowser('firefox').setFirefoxOptions(opts).setFirefoxService(service).build();
  if (useExt) await d.installAddon(buildXpi(), true);
  await d.get('https://www.twitch.tv/robots.txt');
  await d.executeScript("localStorage.setItem('video-quality', JSON.stringify({default:arguments[0]})); localStorage.setItem('s-qs-ts', String(Date.now()));", args.quality || '720p60');
  return d;
}

// side: 'noext' | 'ext'
const sides = {};
const events = {}; // ch -> {id, start, lastBad, dir, frames:{noext,ext}}
let eventCount = 0;
let done = false;

function chState(ch) {
  const a = sides.noext.last[ch];
  const b = sides.ext.last[ch];
  // Eklentisiz tarafta Twitch reklam arayüzü ya da eklentili tarafta perde/şerit/reklam arayüzü
  return !!((a && a.ad) || (b && (b.ad || b.curtain || /reklam|ad/i.test(b.banner || ''))));
}

async function sideLoop(name) {
  const s = sides[name];
  const lastShot = {};
  while (!done) {
    const active = Object.keys(events);
    const list = active.length ? active : s.channels;
    for (const ch of list) {
      if (done) break;
      const wait = MIN_GAP - (Date.now() - (lastShot[ch] || 0));
      if (active.length && wait > 0) await sleep(wait);
      lastShot[ch] = Date.now();
      let st, png;
      try {
        await s.d.switchTo().window(s.win[ch]);
        st = await s.d.executeScript(PROBE);
        png = await s.d.takeScreenshot();
      } catch (e) {
        log(name, ch, 'kare alınamadı:', e.message.slice(0, 100));
        await sleep(500);
        continue;
      }
      const ts = Date.now();
      s.last[ch] = st;
      const fr = { ts, st, png };
      const ev = events[ch];
      if (ev) writeFrame(ev, name, fr);
      else {
        const buf = (s.buf[ch] = s.buf[ch] || []);
        buf.push(fr);
        while (buf.length && ts - buf[0].ts > PRE_MS) buf.shift();
      }
      updateEvent(ch);
      if (!active.length && Date.now() % 30000 < 400) { /* nabız */ }
    }
    if (!active.length) await sleep(300);
  }
}

function writeFrame(ev, name, fr) {
  const dir = path.join(ev.dir, name);
  fs.mkdirSync(dir, { recursive: true });
  const f = String(fr.ts) + '.png';
  fs.writeFileSync(path.join(dir, f), fr.png, 'base64');
  fs.appendFileSync(path.join(dir, 'frames.jsonl'), JSON.stringify({ f, ts: fr.ts, ...fr.st }) + '\n');
}

const T0 = Date.now();
function updateEvent(ch) {
  const now = Date.now();
  // --testevent: kayıt hattını denemek için 40. saniyede 20 sn sahte reklam
  const bad = chState(ch) || (!!args.testevent && now - T0 > 40000 && now - T0 < 60000);
  let ev = events[ch];
  if (!ev && bad) {
    if (now - sides.noext.openedAt[ch] < IGNORE_OPEN_MS || now - sides.ext.openedAt[ch] < IGNORE_OPEN_MS) return;
    if (eventCount >= MAX_EVENTS) return;
    eventCount++;
    ev = events[ch] = { id: eventCount, ch, start: now, lastBad: now, dir: path.join(OUT, 'ev' + eventCount + '_' + ch) };
    log('REKLAM BAŞLADI', ch, 'noext=', JSON.stringify(sides.noext.last[ch]), 'ext=', JSON.stringify(sides.ext.last[ch]));
    for (const n of ['noext', 'ext']) {
      for (const fr of sides[n].buf[ch] || []) writeFrame(ev, n, fr);
      sides[n].buf[ch] = [];
    }
  } else if (ev) {
    if (bad) ev.lastBad = now;
    if (now - ev.lastBad > POST_MS || now - ev.start > 6 * 60000) {
      log('REKLAM BİTTİ', ch, 'süre', Math.round((ev.lastBad - ev.start) / 1000) + 's');
      delete events[ch];
      if (eventCount >= MAX_EVENTS && !Object.keys(events).length) done = true;
    }
  }
}

async function gateLoop() {
  while (!done) {
    await sleep(15000);
    if (Object.keys(events).length) continue;
    for (const n of ['noext', 'ext']) {
      const s = sides[n];
      for (const ch of s.channels) {
        try {
          await s.d.switchTo().window(s.win[ch]);
          for (const sel of ['[data-a-target="content-classification-gate-overlay-start-watching-button"]', '[data-a-target="player-overlay-mature-accept"]', '[data-a-target="consent-banner-accept"]']) {
            for (const el of await s.d.findElements(By.css(sel))) await el.click().catch(() => {});
          }
          await s.d.executeScript("const v=document.querySelector('video'); if(v && v.paused){ v.muted=true; v.play().catch(()=>{}); }");
        } catch (e) { /* yok say */ }
      }
    }
  }
}

// --zap: kanalı iki tarafta aynı anda aç, açılıştan itibaren kaydet. Eklentisiz taraf reklam
// gösterirse kaydı tut (reklam bitip 10 sn geçene kadar), göstermezse sil ve sonraki kanala geç.
async function zapMain() {
  const pool = await topChannels(30);
  log('Zap havuzu:', pool.join(', '));
  const [dNo, dExt] = await Promise.all([makeDriver(false), makeDriver(true)]);
  const D = { noext: dNo, ext: dExt };
  const stopAt = Date.now() + minutes * 60000;
  let kept = 0;
  let n = 0;
  while (pool.length && kept < MAX_EVENTS && Date.now() < stopAt) {
    const ch = pool.shift();
    n++;
    const dir = path.join(OUT, 'z' + n + '_' + ch);
    const ev = { dir };
    await Promise.all(['noext', 'ext'].map((k) => D[k].get('https://www.twitch.tv/' + ch).catch(() => {})));
    const t0 = Date.now();
    let adSeen = 0;
    let adLast = 0;
    let extAd = false;
    const loop = async (k) => {
      for (;;) {
        const now = Date.now();
        if (now - t0 > 45000 && !adSeen) return;
        if (adSeen && now - adLast > 10000) return;
        if (now - t0 > 180000) return;
        const t = Date.now();
        try {
          const st = await D[k].executeScript(PROBE);
          const png = await D[k].takeScreenshot();
          writeFrame(ev, k, { ts: Date.now(), st, png });
          if (k === 'noext' && st.ad) { if (!adSeen) log('  reklam görüldü:', ch, st.adText); adSeen = adSeen || Date.now(); adLast = Date.now(); }
          if (k === 'ext' && (st.ad || st.curtain || /Reklam/.test(st.banner || ''))) { extAd = true; if (!adSeen) adLast = Date.now(); }
        } catch (e) { await sleep(300); }
        const w = MIN_GAP - (Date.now() - t);
        if (w > 0) await sleep(w);
      }
    };
    await Promise.all([loop('noext'), loop('ext')]);
    if (adSeen) {
      kept++;
      log('TUTULDU', ch, 'reklam süresi ~' + Math.round((adLast - adSeen) / 1000) + 's', 'eklentili taraf reklam arası gördü:', extAd);
    } else {
      fs.rmSync(dir, { recursive: true, force: true });
      log('reklam yok:', ch, extAd ? '(eklentili taraf reklam arası gördü)' : '');
    }
  }
  log('BİTTİ. denenen kanal:', n, '· tutulan:', kept);
  await Promise.all([dNo.quit(), dExt.quit()]).catch(() => {});
}

async function main() {
  if (args.zap) return zapMain();
  const channels = args.channels ? String(args.channels).split(',') : await topChannels(parseInt(args.top || '3', 10));
  log('Kanallar:', channels.join(', '), '· süre', minutes, 'dk · çıktı', OUT);
  const [dNo, dExt] = await Promise.all([makeDriver(false), makeDriver(true)]);
  sides.noext = { d: dNo, channels, win: {}, last: {}, buf: {}, openedAt: {} };
  sides.ext = { d: dExt, channels, win: {}, last: {}, buf: {}, openedAt: {} };
  // Aynı kanalı iki tarafta aynı anda aç
  for (const ch of channels) {
    await Promise.all(['noext', 'ext'].map(async (n) => {
      const s = sides[n];
      await s.d.switchTo().newWindow('window');
      await s.d.manage().window().setRect({ width: 1280, height: 800 }).catch(() => {});
      s.win[ch] = await s.d.getWindowHandle();
      s.openedAt[ch] = Date.now();
      await s.d.get('https://www.twitch.tv/' + ch);
    }));
    log('Açıldı:', ch);
    await sleep(2000);
  }
  const stopAt = Date.now() + minutes * 60000;
  const timer = setInterval(() => {
    if (Date.now() > stopAt && !Object.keys(events).length) done = true;
  }, 1000);
  await Promise.all([sideLoop('noext'), sideLoop('ext'), gateLoop()]);
  clearInterval(timer);
  log('BİTTİ. kaydedilen reklam arası:', eventCount);
  await Promise.all([dNo.quit(), dExt.quit()]).catch(() => {});
}

main().catch((e) => {
  log('HATA:', e.stack || e);
  process.exit(1);
});
