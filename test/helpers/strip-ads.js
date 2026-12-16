// Test yardımcısı: reklam segmentlerini atıp MEDIA-SEQUENCE'i ilerleten eski stripAds davranışı.
// Üretim kodu artık splice.js kullanıyor; bu yardımcı yalnızca testlerde sahte "önceki çıktı" üretir.
const M = require('../../src/m3u8.js');

function serialize(parsed, mediaSequence, segments, extraTrailing) {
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

function stripAds(parsed, cfg) {
  const clean = (tags) => tags.filter((t) => !M.lineIsAdTag(t, cfg));
  let leadingRemoved = 0;
  let seenLive = false;
  const kept = [];
  let carry = [];
  for (const s of parsed.segments) {
    if (M.isAdSegment(s, cfg)) {
      if (!seenLive) leadingRemoved++;
      carry = carry.concat(clean(s.tags).filter((t) => t.startsWith('#EXT-X-DATERANGE')));
      continue;
    }
    seenLive = true;
    kept.push(Object.assign({}, s, { tags: carry.concat(clean(s.tags)) }));
    carry = [];
  }
  const lastIsAd = parsed.segments.length && M.isAdSegment(parsed.segments[parsed.segments.length - 1], cfg);
  const trailing = clean(parsed.trailing).filter((t) => !(lastIsAd && t.startsWith('#EXT-X-TWITCH-PREFETCH')));
  const p = Object.assign({}, parsed, { header: clean(parsed.header) });
  return {
    text: serialize(p, parsed.mediaSequence + leadingRemoved, kept, trailing),
    keptSegments: kept.length,
  };
}

module.exports = { stripAds };
