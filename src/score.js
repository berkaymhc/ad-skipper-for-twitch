// Yedek akış adaylarının başarı puanı ve devre kesici (circuit breaker). Saf; Node testlerinde de çalışır.
(function (root) {
  function createScorer(options) {
    const o = options || {};
    const now = typeof o.now === 'function' ? o.now : Date.now;
    const halfLifeMs = o.halfLifeMs > 0 ? o.halfLifeMs : 600000;
    const breakerBaseMs = o.breakerBaseMs > 0 ? o.breakerBaseMs : 20000;
    const breakerMaxMs = o.breakerMaxMs > 0 ? o.breakerMaxMs : 300000;
    const responseBudgetMs = o.responseBudgetMs > 0 ? o.responseBudgetMs : 2500;
    const states = new Map();

    const weight = (dt) => (dt > 0 ? Math.pow(2, -dt / halfLifeMs) : 1);

    function get(key) {
      let s = states.get(key);
      if (!s) {
        s = { c: 0, a: 0, e: 0, t: now(), lat: null, breaks: new Map(), consecFail: 0, openUntil: 0 };
        states.set(key, s);
      }
      return s;
    }

    function decay(s, t) {
      const w = weight(t - s.t);
      s.c *= w;
      s.a *= w;
      s.e *= w;
      s.t = t;
    }

    function fail(s, t) {
      // Açıkken (bekleme süresi dolmadan) gelen ek hatalar bekleme süresini katlamaz.
      if (s.openUntil > 0 && t < s.openUntil) return;
      s.consecFail++;
      if (s.consecFail >= 3) {
        s.openUntil = t + Math.min(breakerBaseMs * Math.pow(2, s.consecFail - 3), breakerMaxMs);
      }
    }

    function record(key, outcome, info) {
      const t = now();
      const s = get(key);
      decay(s, t);
      const breakId = info && info.breakId !== undefined && info.breakId !== null ? info.breakId : null;
      let lat = info && typeof info.latencyMs === 'number' && isFinite(info.latencyMs) ? info.latencyMs : null;
      if (outcome === 'timeout') lat = Math.max(lat === null ? 0 : lat, responseBudgetMs);
      if (lat !== null) s.lat = s.lat === null ? lat : s.lat * 0.7 + lat * 0.3;

      if (outcome === 'clean') {
        if (breakId !== null && s.breaks.has(breakId)) {
          // Aynı reklam arasında sonradan temiz geldi: o aramanın "reklam" sayımını geri al.
          s.a = Math.max(0, s.a - weight(t - s.breaks.get(breakId)));
          s.breaks.delete(breakId);
        }
        s.c += 1;
        s.consecFail = 0;
        s.openUntil = 0;
      } else if (outcome === 'ad') {
        if (breakId !== null) {
          if (s.breaks.has(breakId)) return; // aynı aramada tekrar sayılmaz
          s.breaks.set(breakId, t);
          if (s.breaks.size > 64) s.breaks.delete(s.breaks.keys().next().value);
        }
        s.a += 1;
        fail(s, t);
      } else if (outcome === 'error' || outcome === 'timeout') {
        s.e += 1;
        fail(s, t);
      }
    }

    function isOpen(key) {
      const s = states.get(key);
      return !!s && s.openUntil > 0 && now() < s.openUntil;
    }

    function view(key) {
      const s = states.get(key);
      if (!s) return null;
      const w = weight(now() - s.t);
      return { c: s.c * w, a: s.a * w, e: s.e * w, lat: s.lat, consecFail: s.consecFail, openUntil: s.openUntil };
    }

    function utility(v, mismatch) {
      const c = v ? v.c : 0;
      const a = v ? v.a : 0;
      const e = v ? v.e : 0;
      const lat = v && v.lat !== null ? v.lat : 0;
      const p = (c + 1) / (c + a + e + 2);
      return p - 0.2 * Math.min(1, lat / responseBudgetMs) - (mismatch ? 0.3 : 0);
    }

    function rank(list, keyFn, ropts) {
      const r = ropts || {};
      const enabled = r.enabled !== false;
      const items = list.map((item, idx) => ({ item, idx, key: keyFn ? keyFn(item) : item }));
      if (!enabled || !items.some((x) => states.has(x.key))) return list.slice();
      const nc = r.nativeContainer;
      for (const x of items) {
        const cont = r.containerOf ? r.containerOf(x.item) : 'unknown';
        const mismatch = !!nc && nc !== 'unknown' && !!cont && cont !== 'unknown' && cont !== nc;
        x.u = utility(view(x.key), mismatch);
        x.open = isOpen(x.key);
      }
      // Hepsi açıksa devre kesiciyi yok say: adaysız kalmayalım.
      const useBreaker = !items.every((x) => x.open);
      items.sort((p, q) => {
        if (useBreaker && p.open !== q.open) return p.open ? 1 : -1;
        if (p.u !== q.u) return q.u - p.u;
        return p.idx - q.idx;
      });
      return items.map((x) => x.item);
    }

    function snapshot() {
      const out = {};
      for (const key of states.keys()) {
        const v = view(key);
        out[key] = {
          c: v.c,
          a: v.a,
          e: v.e,
          p: (v.c + 1) / (v.c + v.a + v.e + 2),
          lat: v.lat,
          consecFail: v.consecFail,
          openUntil: v.openUntil,
          open: isOpen(key),
        };
      }
      return out;
    }

    return { record, rank, isOpen, snapshot };
  }

  const TTV_SCORE = { createScorer };
  root.TTV_SCORE = TTV_SCORE;
  if (typeof module !== 'undefined' && module.exports) module.exports = TTV_SCORE;
})(typeof globalThis !== 'undefined' ? globalThis : this);
