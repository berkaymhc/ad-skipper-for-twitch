// node --test test/
const test = require('node:test');
const assert = require('node:assert');
const { createScorer } = require('../src/score.js');

function clock() {
  const c = { t: 1000000 };
  c.now = () => c.t;
  return c;
}

const LIST = [{ k: 'a' }, { k: 'b' }, { k: 'c' }];
const keyOf = (x) => x.k;
const order = (r) => r.map((x) => x.k).join('');

test('S1: veri yokken sıralama yapılandırma sırasıdır (kapalıyken de)', () => {
  const clk = clock();
  const sc = createScorer({ now: clk.now });
  assert.strictEqual(order(sc.rank(LIST, keyOf)), 'abc');
  // Bağlantı uyuşmazlığı bile veri yokken sırayı bozmaz.
  assert.strictEqual(order(sc.rank(LIST, keyOf, { nativeContainer: 'ts', containerOf: (x) => (x.k === 'a' ? 'fmp4' : 'ts') })), 'abc');
  sc.record('c', 'clean');
  sc.record('c', 'clean');
  assert.strictEqual(order(sc.rank(LIST, keyOf)), 'cab');
  assert.strictEqual(order(sc.rank(LIST, keyOf, { enabled: false })), 'abc');
  // Yeni dizi döner, girdi değişmez.
  const r = sc.rank(LIST, keyOf, { enabled: false });
  assert.notStrictEqual(r, LIST);
});

test('S2: aynı reklam arası için en fazla bir "ad" sayılır; temiz gelirse geri alınır', () => {
  const clk = clock();
  const sc = createScorer({ now: clk.now });
  sc.record('a', 'ad', { breakId: 'br1' });
  sc.record('a', 'ad', { breakId: 'br1' });
  sc.record('a', 'ad', { breakId: 'br1' });
  assert.strictEqual(sc.snapshot().a.a, 1);
  assert.strictEqual(sc.snapshot().a.consecFail, 1); // yinelenenler ardışık hata saymaz
  sc.record('a', 'ad', { breakId: 'br2' });
  assert.strictEqual(sc.snapshot().a.a, 2);
  sc.record('a', 'clean', { breakId: 'br1' });
  const s = sc.snapshot().a;
  assert.strictEqual(s.a, 1);
  assert.strictEqual(s.c, 1);
  assert.strictEqual(s.consecFail, 0);
});

test('S3: yarı ömür — 10 dk sonra ağırlıklar yarıya iner', () => {
  const clk = clock();
  const sc = createScorer({ now: clk.now, halfLifeMs: 600000 });
  sc.record('a', 'clean');
  sc.record('a', 'clean');
  sc.record('a', 'error');
  clk.t += 600000;
  let s = sc.snapshot().a;
  assert.ok(Math.abs(s.c - 1) < 1e-9);
  assert.ok(Math.abs(s.e - 0.5) < 1e-9);
  clk.t += 600000;
  sc.record('a', 'clean');
  s = sc.snapshot().a;
  assert.ok(Math.abs(s.c - 1.5) < 1e-9);
  assert.ok(Math.abs(s.p - (1.5 + 1) / (1.5 + 0.25 + 2)) < 1e-9);
});

test('S4: devre kesici — 3 hata açar, süre dolunca yarı açık, başarısızlık ikiye katlar, başarı kapatır', () => {
  const clk = clock();
  const sc = createScorer({ now: clk.now, breakerBaseMs: 20000, breakerMaxMs: 80000 });
  sc.record('a', 'error');
  sc.record('a', 'timeout');
  assert.strictEqual(sc.isOpen('a'), false);
  sc.record('a', 'ad', { breakId: 'x' });
  assert.strictEqual(sc.isOpen('a'), true);
  assert.strictEqual(sc.snapshot().a.openUntil, clk.t + 20000);
  // Açıkken gelen ek hata süreyi katlamaz.
  sc.record('a', 'error');
  assert.strictEqual(sc.snapshot().a.openUntil, clk.t + 20000);
  clk.t += 19999;
  assert.strictEqual(sc.isOpen('a'), true);
  clk.t += 1;
  assert.strictEqual(sc.isOpen('a'), false); // yarı açık: bir deneme hakkı
  sc.record('a', 'error'); // deneme başarısız → 40 sn
  assert.strictEqual(sc.isOpen('a'), true);
  assert.strictEqual(sc.snapshot().a.openUntil, clk.t + 40000);
  clk.t += 40000;
  sc.record('a', 'error'); // 80 sn (üst sınır)
  assert.strictEqual(sc.snapshot().a.openUntil, clk.t + 80000);
  clk.t += 80000;
  sc.record('a', 'error'); // üst sınırda kalır
  assert.strictEqual(sc.snapshot().a.openUntil, clk.t + 80000);
  clk.t += 80000;
  sc.record('a', 'clean'); // deneme başarılı → kapanır, sayaç sıfırlanır
  assert.strictEqual(sc.isOpen('a'), false);
  assert.strictEqual(sc.snapshot().a.consecFail, 0);
  sc.record('a', 'error');
  sc.record('a', 'error');
  assert.strictEqual(sc.isOpen('a'), false);
});

test('S5: açık devreli adaylar sona gider; hepsi açıksa devre kesici yok sayılır', () => {
  const clk = clock();
  const sc = createScorer({ now: clk.now });
  for (let i = 0; i < 3; i++) sc.record('a', 'error');
  sc.record('b', 'clean');
  assert.strictEqual(order(sc.rank(LIST, keyOf)), 'bca');
  for (let i = 0; i < 3; i++) sc.record('b', 'error');
  for (let i = 0; i < 3; i++) sc.record('c', 'error');
  assert.ok(sc.isOpen('a') && sc.isOpen('b') && sc.isOpen('c'));
  // Hepsi açık: yalnızca fayda sırası. b 1 temiz + 3 hata, a 3 hata, c 3 hata → b > a = c (yapılandırma sırası).
  assert.strictEqual(order(sc.rank(LIST, keyOf)), 'bac');
  assert.strictEqual(sc.rank(LIST, keyOf).length, 3);
});

test('S6: bağlantı uyuşmazlığı ve gecikme cezası', () => {
  const clk = clock();
  const sc = createScorer({ now: clk.now, responseBudgetMs: 2000 });
  sc.record('a', 'clean', { latencyMs: 100 });
  sc.record('b', 'clean', { latencyMs: 100 });
  sc.record('c', 'clean', { latencyMs: 100 });
  const cont = { a: 'fmp4', b: 'ts', c: 'ts' };
  const r = sc.rank(LIST, keyOf, { nativeContainer: 'ts', containerOf: (x) => cont[x.k] });
  assert.strictEqual(order(r), 'bca'); // a uyuşmuyor → -0.3
  // Bilinmeyen bağlantı ceza almaz.
  const r2 = sc.rank(LIST, keyOf, { nativeContainer: 'unknown', containerOf: (x) => cont[x.k] });
  assert.strictEqual(order(r2), 'abc');
  // Gecikme cezası: bütçeyi aşan gecikme -0.2'ye kadar.
  sc.record('b', 'clean', { latencyMs: 10000 });
  sc.record('b', 'clean', { latencyMs: 10000 });
  sc.record('b', 'clean', { latencyMs: 10000 });
  sc.record('b', 'clean', { latencyMs: 10000 });
  sc.record('b', 'clean', { latencyMs: 10000 });
  const r3 = sc.rank([{ k: 'b' }, { k: 'c' }], keyOf);
  const sb = sc.snapshot().b;
  assert.ok(sb.lat > 1000);
  assert.strictEqual(order(r3).length, 2);
  // b'nin 6 temizi var ama gecikme cezası c'ninkinden fazla olabilir: p_b - 0.2*min(1,lat/2000) vs p_c
  const pb = sb.p - 0.2 * Math.min(1, sb.lat / 2000);
  const pc = sc.snapshot().c.p - 0.2 * Math.min(1, sc.snapshot().c.lat / 2000);
  assert.strictEqual(order(r3), pb >= pc ? 'bc' : 'cb');
});
