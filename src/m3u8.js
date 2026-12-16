// HLS (m3u8) çalma listesi yardımcıları. Saf fonksiyonlar; Node testlerinde de çalışır.
(function (root) {
  function parseAttributes(str) {
    const attrs = {};
    const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(str)) !== null) {
      let v = m[2];
      if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
      attrs[m[1]] = v;
    }
    return attrs;
  }

  function splitLines(text) {
    return text.split(/\r?\n/);
  }

  // Ana (master) playlist -> varyant listesi
  function parseMaster(text, baseUrl) {
    const lines = splitLines(text);
    const groupNames = {};
    const variants = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith('#EXT-X-MEDIA:')) {
        const a = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
        if (a['GROUP-ID']) groupNames[a['GROUP-ID']] = a.NAME || a['GROUP-ID'];
      } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const a = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
        let uri = null;
        for (let j = i + 1; j < lines.length; j++) {
          const l = lines[j].trim();
          if (!l) continue;
          if (l.startsWith('#')) continue;
          uri = l;
          i = j;
          break;
        }
        if (!uri) continue;
        if (baseUrl) {
          try { uri = new URL(uri, baseUrl).href; } catch (e) { /* olduğu gibi bırak */ }
        }
        const res = a.RESOLUTION || '';
        const height = res.includes('x') ? parseInt(res.split('x')[1], 10) : 0;
        variants.push({
          url: uri,
          bandwidth: parseInt(a.BANDWIDTH || '0', 10),
          resolution: res,
          height,
          frameRate: parseFloat(a['FRAME-RATE'] || '0'),
          codecs: a.CODECS || '',
          group: a.VIDEO || '',
          name: groupNames[a.VIDEO] || a.VIDEO || res,
        });
      }
    }
    return variants;
  }

  function codecFamily(codecs) {
    const c = (codecs || '').toLowerCase();
    if (c.includes('av01')) return 'av1';
    if (c.includes('hev1') || c.includes('hvc1')) return 'hevc';
    if (c.includes('avc1')) return 'avc';
    return 'unknown';
  }

  // Yedek master içinden, oynatılan varyanta en uygun olanı seç.
  function pickMatchingVariant(variants, target) {
    if (!variants.length) return null;
    const fam = target ? codecFamily(target.codecs) : 'unknown';
    let pool = variants.filter((v) => codecFamily(v.codecs) === fam);
    if (!pool.length) pool = variants.filter((v) => codecFamily(v.codecs) === 'avc');
    if (!pool.length) pool = variants.slice();
    if (!target || !target.height) {
      return pool.slice().sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
    }
    const exact = pool.find((v) => v.height === target.height && Math.round(v.frameRate) === Math.round(target.frameRate));
    if (exact) return exact;
    const sameHeight = pool.find((v) => v.height === target.height);
    if (sameHeight) return sameHeight;
    // Hedefin altındaki en yüksek, yoksa en düşük.
    const lower = pool.filter((v) => v.height && v.height < target.height).sort((a, b) => b.height - a.height);
    if (lower.length) return lower[0];
    return pool.slice().sort((a, b) => a.height - b.height)[0];
  }

  // Medya playlist'ini başlık + segment listesine ayır.
  function parseMedia(text) {
    const lines = splitLines(text);
    const header = [];
    const segments = [];
    let pending = [];
    let mediaSequence = 0;
    let discontinuitySequence = 0;
    let targetDuration = 0;
    let sawSegment = false;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        mediaSequence = parseInt(line.split(':')[1], 10) || 0;
        continue; // yeniden üretilecek
      }
      if (line.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE:')) {
        discontinuitySequence = parseInt(line.split(':')[1], 10) || 0;
        continue; // yeniden üretilecek (serialize), segment etiketi değil
      }
      if (line.startsWith('#EXT-X-TARGETDURATION:')) {
        targetDuration = parseFloat(line.split(':')[1]) || 0;
      }
      if (line.startsWith('#')) {
        const isSegmentTag =
          line.startsWith('#EXTINF') ||
          line.startsWith('#EXT-X-PROGRAM-DATE-TIME') ||
          line === '#EXT-X-DISCONTINUITY' ||
          line.startsWith('#EXT-X-DATERANGE') ||
          line.startsWith('#EXT-X-TWITCH-PREFETCH') ||
          line.startsWith('#EXT-X-CUE') ||
          line.startsWith('#EXT-X-MAP') ||
          line.startsWith('#EXT-X-BYTERANGE');
        if (!sawSegment && !isSegmentTag) header.push(line);
        else pending.push(line);
        continue;
      }
      // URI satırı -> segment
      sawSegment = true;
      const extinf = pending.find((t) => t.startsWith('#EXTINF')) || '';
      const pdtTag = pending.find((t) => t.startsWith('#EXT-X-PROGRAM-DATE-TIME:'));
      const durMatch = /^#EXTINF:([\d.]+)/.exec(extinf);
      segments.push({
        tags: pending,
        uri: line,
        extinf,
        duration: durMatch ? parseFloat(durMatch[1]) : 0,
        title: extinf.includes(',') ? extinf.slice(extinf.indexOf(',') + 1) : '',
        pdt: pdtTag ? Date.parse(pdtTag.slice('#EXT-X-PROGRAM-DATE-TIME:'.length)) : NaN,
      });
      pending = [];
    }
    return { header, segments, trailing: pending, mediaSequence, discontinuitySequence, targetDuration };
  }

  function lineIsAdTag(line, cfg) {
    if (cfg.knownNonAdSignifiers.some((s) => line.includes(s))) return false;
    return cfg.adSignifiers.some((s) => line.includes(s));
  }

  function isAdSegment(seg, cfg) {
    if (cfg.adSegmentUrlPatterns.some((p) => seg.uri.includes(p))) return true;
    // Twitch canlı segmentleri "#EXTINF:2.000,live" şeklinde işaretler.
    if (seg.extinf && !seg.extinf.includes(',live')) return true;
    return false;
  }

  function analyze(parsed, cfg) {
    let adSegments = 0;
    for (const s of parsed.segments) if (isAdSegment(s, cfg)) adSegments++;
    const allTags = parsed.header.concat(parsed.trailing, ...parsed.segments.map((s) => s.tags));
    const adTags = allTags.filter((l) => lineIsAdTag(l, cfg)).length;
    return { adSegments, adTags, totalSegments: parsed.segments.length };
  }

  function quickHasAdSignal(text, cfg) {
    if (cfg.adSignifiers.some((s) => text.includes(s))) return true;
    // ",live" içermeyen EXTINF var mı?
    const re = /#EXTINF:[^\n]*/g;
    let m;
    while ((m = re.exec(text)) !== null) if (!m[0].includes(',live')) return true;
    return false;
  }

  function serialize(parsed, mediaSequence, segments, extraTrailing) {
    // #EXTM3U ilk satırda kalmalı; MEDIA-SEQUENCE başlığın sonuna eklenir.
    // Twitch'e özel LIVE-SEQUENCE da sıra numarasıyla aynı miktarda kaydırılır.
    const delta = mediaSequence - parsed.mediaSequence;
    const out = parsed.header.map((h) => {
      if (delta && h.startsWith('#EXT-X-TWITCH-LIVE-SEQUENCE:')) {
        const v = parseInt(h.split(':')[1], 10);
        if (!isNaN(v)) return '#EXT-X-TWITCH-LIVE-SEQUENCE:' + (v + delta);
      }
      return h;
    });
    if (!out.length || out[0] !== '#EXTM3U') out.unshift('#EXTM3U');
    out.push('#EXT-X-MEDIA-SEQUENCE:' + mediaSequence);
    if (parsed.discontinuitySequence > 0) out.push('#EXT-X-DISCONTINUITY-SEQUENCE:' + parsed.discontinuitySequence);
    for (const s of segments) {
      for (const t of s.tags) out.push(t);
      out.push(s.uri);
    }
    for (const t of extraTrailing || []) out.push(t);
    return out.join('\n') + '\n';
  }

  // Reklam etiketlerini temizle; segmentlere dokunma.
  function removeAdTags(parsed, cfg) {
    const clean = (tags) => tags.filter((t) => !lineIsAdTag(t, cfg));
    const p = {
      header: clean(parsed.header),
      trailing: clean(parsed.trailing),
      segments: parsed.segments.map((s) => Object.assign({}, s, { tags: clean(s.tags) })),
      mediaSequence: parsed.mediaSequence,
      discontinuitySequence: parsed.discontinuitySequence,
      targetDuration: parsed.targetDuration,
    };
    return serialize(p, p.mediaSequence, p.segments, p.trailing);
  }

  // Reklam bloğunun zaman aralığı (stitched-ad DATERANGE'lerinin START-DATE + DURATION'ından).
  function adPodWindow(parsed) {
    const all = parsed.header.concat(parsed.trailing, ...parsed.segments.map((s) => s.tags));
    let start = Infinity;
    let end = -Infinity;
    let last = null;
    for (const l of all) {
      if (!l.startsWith('#EXT-X-DATERANGE:') || !l.includes('stitched-ad')) continue;
      const a = parseAttributes(l.slice('#EXT-X-DATERANGE:'.length));
      const s = Date.parse(a['START-DATE']);
      const d = parseFloat(a.DURATION);
      if (isNaN(s) || isNaN(d)) continue;
      start = Math.min(start, s);
      end = Math.max(end, s + d * 1000);
      if (!last || s >= last.s) last = { s, d, a };
    }
    if (!isFinite(start)) return null;
    // DURATION tek bir reklamın süresi; blokta sonra gelecek reklamlar için kabaca aynı süreyi ekle.
    const podLen = parseInt(last.a['X-TV-TWITCH-AD-POD-LENGTH'], 10);
    const podPos = parseInt(last.a['X-TV-TWITCH-AD-POD-POSITION'], 10);
    const remainingAds = podLen > 0 && podPos >= 0 ? Math.max(0, podLen - podPos - 1) : 0;
    return { startMs: start, endMs: end + remainingAds * last.d * 1000, remainingAds };
  }

  const TTV_M3U8 = {
    adPodWindow,
    parseAttributes,
    parseMaster,
    parseMedia,
    pickMatchingVariant,
    codecFamily,
    isAdSegment,
    lineIsAdTag,
    analyze,
    quickHasAdSignal,
    removeAdTags,
  };
  root.TTV_M3U8 = TTV_M3U8;
  if (typeof module !== 'undefined' && module.exports) module.exports = TTV_M3U8;
})(typeof globalThis !== 'undefined' ? globalThis : this);
