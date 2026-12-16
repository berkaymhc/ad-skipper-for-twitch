// Sahte saat + zamanlayıcılar. Testlerde vm bağlamına verilir; gerçek zaman geçmez.
// advance(ms): zamanı ileri sarar, vadesi gelen zamanlayıcıları sırayla çalıştırır ve her adımdan
// sonra bekleyen mikro görevlerin (promise zincirleri) bitmesini sağlar.
function createClock(startMs) {
  let now = startMs;
  let nextId = 1;
  const timers = new Map(); // id -> { due, fn, every }

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(now);
      else super(...args);
    }
    static now() {
      return now;
    }
  }

  function add(fn, ms, every) {
    const id = nextId++;
    timers.set(id, { due: now + Math.max(0, Number(ms) || 0), fn, every: every ? Math.max(1, Number(ms) || 1) : 0, order: id });
    return id;
  }

  const clock = {
    Date: FakeDate,
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, false),
    setInterval: (fn, ms) => add(fn, ms, true),
    clearTimeout: (id) => void timers.delete(id),
    clearInterval: (id) => void timers.delete(id),
    pendingTimers: () => timers.size,
    async flush() {
      for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    },
    async advance(ms) {
      const target = now + ms;
      await clock.flush();
      for (;;) {
        let best = null;
        for (const [id, t] of timers) {
          if (t.due <= target && (!best || t.due < best.t.due || (t.due === best.t.due && t.order < best.t.order))) best = { id, t };
        }
        if (!best) break;
        now = Math.max(now, best.t.due);
        if (best.t.every) {
          best.t.due = now + best.t.every;
          best.t.order = nextId++;
        } else {
          timers.delete(best.id);
        }
        try {
          best.t.fn();
        } catch (e) {
          /* zamanlayıcı hatası testi düşürmesin; asıl kod kendi hatasını yönetir */
        }
        await clock.flush();
      }
      now = target;
      await clock.flush();
    },
    // Verilen promise bitene kadar küçük adımlarla zamanı ilerletir.
    async settle(promise, stepMs = 50, maxMs = 120000) {
      let done = false;
      let value;
      let error;
      promise.then(
        (v) => {
          done = true;
          value = v;
        },
        (e) => {
          done = true;
          error = e;
        }
      );
      await clock.flush();
      for (let waited = 0; !done && waited < maxMs; waited += stepMs) await clock.advance(stepMs);
      if (!done) throw new Error('settle: söz süre içinde bitmedi');
      if (error) throw error;
      return value;
    },
  };
  return clock;
}

module.exports = { createClock };
