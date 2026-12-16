// Sanal sıra (vSeq) üzerinden kaynak birleştirme (splice). Saf fonksiyonlar; Node testlerinde de çalışır.
//
// Oynatıcıya her zaman TEK bir zaman çizelgesi gösteririz: ana akış (native) ile yedek akışlar
// arasındaki her geçiş yeni bir "epoch"tur ve sanal sıra numaraları (vSeq) hiç geri gitmez.
// Değişmezler (I1–I10):
//  I1  vo.firstV asla azalmaz; bir playlist içinde vSeq ardışıktır.
//  I2  (variantKey, vSeq) bir epoch içinde bir kez bir adrese eşlendiyse hep o adrestir.
//  I3  dsn(v) - dsn(v-1) ∈ {0,1}; 1 ise tl.disc içinde ve v'den önce #EXT-X-DISCONTINUITY yazılır.
//  I4  Başlık DISCONTINUITY-SEQUENCE = dsnAt(firstV) - (disc.has(firstV) ? 1 : 0).
//  I5  Kaynak değişimi startV'yi disc'e ekler; fMP4 ise MAP, DISCONTINUITY'nin hemen ardından gelir.
//  I6  fMP4'te ilk yazılan segment kendi geçerli MAP'ini taşır.
//  I7  Yeni epoch startV = tl.lastAdvV + 1 (PREFETCH ile duyurulan numaralar yeniden kullanılmaz).
//  I8  PREFETCH yalnız identity (native) epoch'ta, allowPrefetch açıkken ve reklam etiketi yokken yazılır.
//  I9  TARGETDURATION vo başına sabit; tl.version azalmaz, MAP varsa >= 6.
//  I10 TWITCH-LIVE-SEQUENCE - MEDIA-SEQUENCE oturum boyunca sabit (tl.liveDelta).
(function (root) {
  const TAG_DISC = '#EXT-X-DISCONTINUITY';
  const TAG_MAP = '#EXT-X-MAP';
  const TAG_PREFETCH = '#EXT-X-TWITCH-PREFETCH';
  const TAG_LIVE_SEQ = '#EXT-X-TWITCH-LIVE-SEQUENCE:';
  const TAG_ELAPSED = '#EXT-X-TWITCH-ELAPSED-SECS:';
  const KEEP_ENTRIES = 256; // dsnAt / disc en fazla bu kadar kayıt tutar
  const KEEP_URIS = 1024; // epoch başına adres notu

  function getM3U8(opts) {
    if (opts && opts.m3u8) return opts.m3u8;
    if (root.TTV_M3U8) return root.TTV_M3U8;
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') return require('./m3u8.js');
    throw new Error('TTV_M3U8 bulunamadı');
  }

  function createTimeline() {
    return {
      epoch: null,
      lastV: -1,
      lastAdvV: -1,
      lastAdvEndPdt: NaN,
      dsnAt: new Map(),
      disc: new Set(),
      liveDelta: null,
      elapsedRef: null,
      version: 3,
      lastHeaderDateranges: [],
    };
  }

  function createVariantOut() {
    return { firstV: -1, lastV: -1, td: 0, lastText: null, lastAt: 0 };
  }

  function nominalDuration(parsed) {
    const live = [];
    for (const s of parsed.segments) {
      if (s.duration > 0 && (s.title === 'live' || s.title === '')) live.push(s.duration);
    }
    if (live.length) {
      live.sort((a, b) => a - b);
      const m = live.length >> 1;
      return live.length % 2 ? live[m] : (live[m - 1] + live[m]) / 2;
    }
    return parsed.targetDuration || 2;
  }

  // idx dahil, baştan idx'e kadarki son #EXT-X-MAP etiketi.
  function effectiveMap(parsed, idx) {
    const segs = parsed.segments;
    for (let i = Math.min(idx, segs.length - 1); i >= 0; i--) {
      const tags = segs[i].tags;
      for (let j = tags.length - 1; j >= 0; j--) if (tags[j].startsWith(TAG_MAP)) return tags[j];
    }
    return null;
  }

  function containerOf(parsed) {
    let ts = false;
    for (const s of parsed.segments) {
      if (s.tags.some((t) => t.startsWith(TAG_MAP)) || /\.(mp4|m4s)(\?|$)/i.test(s.uri)) return 'fmp4';
      if (/\.ts(\?|$)/i.test(s.uri)) ts = true;
    }
    return ts ? 'ts' : 'unknown';
  }

  function headerValue(header, prefix) {
    for (const h of header) if (h.startsWith(prefix)) return h.slice(prefix.length);
    return null;
  }

  function segDur(parsed, i, D) {
    const d = parsed.segments[i].duration;
    return d > 0 ? d : D;
  }

  // i. segmentin başlangıç zamanı (PDT yoksa en yakın PDT'den süre toplayarak).
  function pdtAt(parsed, i, D) {
    const segs = parsed.segments;
    if (i < 0 || i >= segs.length) return NaN;
    if (!isNaN(segs[i].pdt)) return segs[i].pdt;
    let acc = 0;
    for (let j = i - 1; j >= 0; j--) {
      acc += segDur(parsed, j, D) * 1000;
      if (!isNaN(segs[j].pdt)) return segs[j].pdt + acc;
    }
    acc = 0;
    for (let j = i + 1; j < segs.length; j++) {
      acc += segDur(parsed, j - 1, D) * 1000;
      if (!isNaN(segs[j].pdt)) return segs[j].pdt - acc;
    }
    return NaN;
  }

  function endPdtAt(parsed, i, D) {
    return pdtAt(parsed, i, D) + segDur(parsed, i, D) * 1000;
  }

  function dsnBefore(tl, v, fallback) {
    const d = tl.dsnAt.get(v - 1);
    if (d !== undefined) return d;
    let best = -Infinity;
    let val = fallback;
    for (const [k, x] of tl.dsnAt) {
      if (k < v && k > best) {
        best = k;
        val = x;
      }
    }
    return val;
  }

  function prune(tl, ep) {
    while (tl.dsnAt.size > KEEP_ENTRIES) tl.dsnAt.delete(tl.dsnAt.keys().next().value);
    while (tl.disc.size > KEEP_ENTRIES) tl.disc.delete(tl.disc.keys().next().value);
    if (ep) while (ep.uri.size > KEEP_URIS) ep.uri.delete(ep.uri.keys().next().value);
  }

  function hasUriConflict(ep, variantKey, base, segs) {
    for (let i = 0; i < segs.length; i++) {
      const u = ep.uri.get(variantKey + '|' + (base + i));
      if (u !== undefined && u !== segs[i].uri) return true;
    }
    return false;
  }

  function dateRangeId(line) {
    const m = /(?:^|[:,])ID="([^"]*)"/.exec(line);
    return m ? m[1] : line;
  }

  // Bir adım: kaynağı (native/backup) sanal zaman çizelgesine yerleştirip oynatıcıya gidecek metni üretir.
  // Dönüş: { text, firstV, lastV, switched, pending, ... }. text === null "kaynağı olduğu gibi ilet" demektir
  // (yalnızca temiz identity modunda). pending === true: önceki metni (vo.lastText) tekrar gönder, bekle.
  function spliceStep(tl, vo, src, parsed, cfg, opts) {
    opts = opts || {};
    cfg = cfg || {};
    const M3 = getM3U8(opts);
    const adCfg = { adSignifiers: cfg.adSignifiers || [], knownNonAdSignifiers: cfg.knownNonAdSignifiers || [] };
    const isAd = (l) => M3.lineIsAdTag(l, adCfg);
    const now = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
    const segs = parsed.segments;
    const n = segs.length;
    const D = nominalDuration(parsed);
    const isNative = src.kind === 'native';
    const natP = opts.nativeParsed || (isNative ? parsed : null);
    const maxLead = cfg.maxLeadSegments || 4;
    const maxWait = cfg.maxWaitLagMs || 4000;

    const hold = (extra) =>
      Object.assign(
        {
          text: vo.lastText,
          firstV: vo.firstV,
          lastV: vo.lastV,
          switched: false,
          pending: true,
          segmentCount: vo.lastV >= 0 && vo.firstV >= 0 ? vo.lastV - vo.firstV + 1 : 0,
        },
        extra
      );

    // I10: canlı sıra farkı ilk native playlist'ten bir kez alınır.
    if (tl.liveDelta === null && natP) {
      const ls = headerValue(natP.header, TAG_LIVE_SEQ);
      const L = ls === null ? NaN : parseInt(ls, 10);
      if (!isNaN(L)) tl.liveDelta = L - natP.mediaSequence;
    }

    if (!n) return hold({ empty: true });

    // Reklam etiketi var mı? (I8)
    let hasAd = parsed.header.some(isAd) || parsed.trailing.some(isAd);
    if (!hasAd) for (const s of segs) if (s.tags.some(isAd)) { hasAd = true; break; }

    // ---- Epoch kararı ----
    let ep = tl.epoch;
    let startNew = false;
    if (!ep || ep.key !== src.key) {
      startNew = true;
    } else {
      const base0 = parsed.mediaSequence + ep.off;
      const ref = vo.lastV >= 0 ? vo.lastV : ep.startV;
      // Kaynak sıfırlandı: sıra numarası geriye gitti ya da aynı numara başka adrese bağlandı (I2).
      if (base0 + n - 1 < ref - 2 || hasUriConflict(ep, src.variantKey, base0, segs)) startNew = true;
    }

    let switched = false;
    if (startNew) {
      const first = !ep || tl.lastAdvV < 0;
      let k = 0;
      if (!first) {
        const cut = tl.lastAdvEndPdt - D * 500;
        const newestEnd = endPdtAt(parsed, n - 1, D);
        if (isNaN(cut) || isNaN(newestEnd)) {
          k = n - 1;
        } else if (newestEnd < cut) {
          // Kaynak geride: kısa süre bekle, çok gecikmişse en yeni segmentten geç.
          const since = vo.pendingSince === undefined ? now : vo.pendingSince;
          if (vo.lastText && cut - newestEnd <= maxWait && now - since <= 2 * D * 1000) {
            vo.pendingSince = since;
            return hold();
          }
          k = n - 1;
        } else {
          k = n - 1;
          for (let i = 0; i < n; i++) {
            if (pdtAt(parsed, i, D) >= cut) {
              k = i;
              break;
            }
          }
        }
        if (n - 1 - k > maxLead) k = n - 1 - maxLead; // kaynak çok ileride: canlı kenara yakın başla
      }
      const startV = first ? parsed.mediaSequence : tl.lastAdvV + 1; // I7
      ep = {
        id: tl.epoch ? tl.epoch.id + 1 : 1,
        key: src.key,
        kind: src.kind,
        identity: isNative,
        off: startV - (parsed.mediaSequence + k),
        startV,
        uri: new Map(),
        maps: new Map(), // varyant başına son görülen MAP (kaynak bir poll'da MAP'siz gelirse)
        carry: isNative ? null : tl.lastHeaderDateranges.slice(),
      };
      tl.epoch = ep;
      if (!first) {
        switched = true;
        tl.disc.add(startV); // I5
      }
    }

    const base = parsed.mediaSequence + ep.off;
    const newestV = base + n - 1;
    const ident = ep.identity && ep.off === 0 && tl.disc.size === 0;

    // Eski/bayat yanıt: son metni tekrar ver (I1).
    if (!startNew && !ident && vo.lastV >= 0 && newestV < vo.lastV) return hold({ stale: true });

    let i0 = 0;
    if (!ident) {
      i0 = Math.max(0, ep.startV - base);
      if (vo.firstV >= 0) i0 = Math.max(i0, vo.firstV - base);
      if (i0 > n - 1) return hold({ empty: true }); // bu varyantın kaynağı yeni epoch'un gerisinde
    }
    vo.pendingSince = undefined;

    const firstV = base + i0;
    const lastV = newestV;

    // ---- Kayıtlar: adres notu, DISCONTINUITY sayacı ----
    const fallbackDsn = parsed.discontinuitySequence || 0;
    for (let i = 0; i < n; i++) ep.uri.set(src.variantKey + '|' + (base + i), segs[i].uri);
    const seenMap = effectiveMap(parsed, n - 1);
    if (seenMap) ep.maps.set(src.variantKey, seenMap);
    const rememberedMap = ep.maps.get(src.variantKey) || null;
    for (let i = i0; i < n; i++) {
      const v = base + i;
      if (tl.dsnAt.has(v)) continue;
      const sd = segs[i].tags.includes(TAG_DISC);
      if (!ident && sd) tl.disc.add(v);
      const d = ident ? sd : tl.disc.has(v);
      tl.dsnAt.set(v, dsnBefore(tl, v, fallbackDsn) + (d ? 1 : 0));
    }

    // ---- Prefetch (I8) ----
    const pTags = parsed.trailing.filter((t) => t.startsWith(TAG_PREFETCH));
    const prefetchOK = ep.identity && !!opts.allowPrefetch && !hasAd;
    const pcount = prefetchOK ? pTags.length : 0;

    // ---- Sürüm / hedef süre (I9) ----
    const srcVer = parseInt(headerValue(parsed.header, '#EXT-X-VERSION:'), 10) || 0;
    tl.version = Math.max(tl.version, srcVer);
    if (!vo.td) vo.td = parsed.targetDuration || Math.ceil(D);

    // ---- Elapsed (monoton) ----
    let elapsed = null;
    const natE = natP ? parseFloat(headerValue(natP.header, TAG_ELAPSED)) : NaN;
    if (ident) {
      if (isFinite(natE)) {
        elapsed = natE;
        tl.elapsedRef = { v: firstV, secs: natE };
      }
    } else {
      let out = NaN;
      if (isFinite(natE)) {
        if (natP === parsed) {
          out = natE + (firstV - base) * D;
        } else {
          const p0 = pdtAt(natP, 0, D);
          const pf = pdtAt(parsed, i0, D);
          if (!isNaN(p0) && !isNaN(pf)) out = natE + (pf - p0) / 1000;
        }
      }
      const ref = tl.elapsedRef;
      if (!isFinite(out) && ref) out = ref.secs + (firstV - ref.v) * D;
      if (isFinite(out)) {
        if (ref && out < ref.secs) out = ref.secs;
        if (!ref || firstV >= ref.v) tl.elapsedRef = { v: firstV, secs: out };
        elapsed = out;
      }
    }

    // ---- Metin ----
    const needRewrite = !ident || (!!opts.removeAdTags && hasAd) || (pTags.length > 0 && !prefetchOK);
    let text = null;
    if (needRewrite) {
      const strip = !ident || !!opts.removeAdTags;
      const body = [];
      let hasMap = false;
      const carry = ep.carry && ep.carry.length ? ep.carry : null;
      let carryIds = null;
      if (carry) {
        carryIds = new Set();
        for (const s of segs) for (const t of s.tags) if (t.startsWith('#EXT-X-DATERANGE:')) carryIds.add(dateRangeId(t));
      }
      for (let i = i0; i < n; i++) {
        const v = base + i;
        const s = segs[i];
        let tags;
        if (ident) {
          tags = strip ? s.tags.filter((t) => !isAd(t)) : s.tags;
          if (tags.some((t) => t.startsWith(TAG_MAP))) hasMap = true;
        } else {
          const lead = [];
          const d = tl.disc.has(v);
          if (d) lead.push(TAG_DISC);
          if (i === i0 || d || s.tags.some((t) => t.startsWith(TAG_MAP))) {
            const m = effectiveMap(parsed, i) || (i === i0 && containerOf(parsed) === 'fmp4' ? rememberedMap : null);
            if (m) {
              lead.push(m);
              hasMap = true;
            }
          }
          if (carry && v === ep.startV) {
            for (const c of carry) if (!carryIds.has(dateRangeId(c))) lead.push(c);
          }
          tags = lead.concat(s.tags.filter((t) => t !== TAG_DISC && !t.startsWith(TAG_MAP) && (t.startsWith('#EXTINF') || !isAd(t))));
        }
        for (const t of tags) body.push(t);
        body.push(s.uri);
      }
      if (hasMap) tl.version = Math.max(tl.version, 6);
      const head = ['#EXTM3U', '#EXT-X-VERSION:' + tl.version, '#EXT-X-TARGETDURATION:' + vo.td, '#EXT-X-MEDIA-SEQUENCE:' + firstV];
      const dsn = tl.dsnAt.get(firstV) - ((ident ? segs[i0].tags.includes(TAG_DISC) : tl.disc.has(firstV)) ? 1 : 0);
      if (!(ident && dsn === 0 && !(fallbackDsn > 0))) head.push('#EXT-X-DISCONTINUITY-SEQUENCE:' + dsn);
      if (tl.liveDelta !== null) head.push(TAG_LIVE_SEQ + (firstV + tl.liveDelta));
      if (elapsed !== null) head.push(TAG_ELAPSED + elapsed.toFixed(3));
      for (const h of parsed.header) {
        if (h === '#EXTM3U' || h.startsWith('#EXT-X-VERSION:') || h.startsWith('#EXT-X-TARGETDURATION:')) continue;
        if (h.startsWith(TAG_LIVE_SEQ) || h.startsWith(TAG_ELAPSED)) continue;
        if (strip && isAd(h)) continue;
        head.push(h);
      }
      const tail = [];
      for (const t of parsed.trailing) {
        if (t.startsWith(TAG_PREFETCH)) continue;
        if (strip && isAd(t)) continue;
        tail.push(t);
      }
      if (prefetchOK) for (const t of pTags) tail.push(t);
      text = head.concat(body, tail).join('\n') + '\n';
    } else if (segs.some((s) => s.tags.some((t) => t.startsWith(TAG_MAP)))) {
      tl.version = Math.max(tl.version, 6);
    }

    // ---- Durum güncelle ----
    tl.lastV = Math.max(tl.lastV, lastV);
    const adv = lastV + pcount;
    if (adv >= tl.lastAdvV) {
      tl.lastAdvV = adv;
      tl.lastAdvEndPdt = endPdtAt(parsed, n - 1, D) + pcount * D * 1000;
    }
    if (isNative) {
      const dr = [];
      const seen = new Set();
      const all = parsed.header.concat(parsed.trailing);
      for (const s of segs) for (const t of s.tags) all.push(t);
      for (const t of all) {
        if (!t.startsWith('#EXT-X-DATERANGE:') || isAd(t)) continue;
        const id = dateRangeId(t);
        if (seen.has(id)) continue;
        seen.add(id);
        dr.push(t);
      }
      if (dr.length) tl.lastHeaderDateranges = dr;
    }
    vo.firstV = Math.max(vo.firstV, firstV);
    vo.lastV = Math.max(vo.lastV, lastV);
    vo.lastText = text;
    vo.lastAt = now;
    prune(tl, ep);

    return {
      text,
      firstV,
      lastV,
      segmentCount: lastV - firstV + 1,
      switched,
      pending: false,
      epoch: ep.id,
      identity: ep.identity,
      passthrough: text === null,
      prefetch: pcount,
      container: containerOf(parsed),
    };
  }

  const TTV_SPLICE = {
    createTimeline,
    createVariantOut,
    nominalDuration,
    effectiveMap,
    containerOf,
    spliceStep,
  };
  root.TTV_SPLICE = TTV_SPLICE;
  if (typeof module !== 'undefined' && module.exports) module.exports = TTV_SPLICE;
})(typeof globalThis !== 'undefined' ? globalThis : this);
