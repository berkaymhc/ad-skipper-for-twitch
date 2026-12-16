// node --test tools/disabled/proxy.test.js
// Yayınlanan eklentide olmayan proxy modülünün birim testi (arşiv amaçlı).
const test = require('node:test');
const assert = require('node:assert');

// proxy.js tarayıcı API'lerini yüklenirken kullanıyor; Node'da sahte bir browser nesnesi veriyoruz.
const noop = () => {};
globalThis.browser = {
  storage: { local: { get: async (d) => d }, onChanged: { addListener: noop } },
  proxy: { onRequest: { addListener: noop }, onError: { addListener: noop } },
  webRequest: { onAuthRequired: { addListener: noop } },
};
globalThis.TTV_CONFIG = require('../../src/config.js');
globalThis.TTV_M3U8 = require('../../src/m3u8.js');
globalThis.TTV_TWITCH = {};
require('./proxy.js'); // yayınlanan eklentide yok; kod saklanıyor
const P = globalThis.TTV_PROXY;

test('proxy satırı ayrıştırma', () => {
  assert.deepStrictEqual(P.parseProxyLine('1.2.3.4:3128'), { type: 'http', host: '1.2.3.4', port: 3128, username: '', password: '' });
  assert.deepStrictEqual(P.parseProxyLine('ali:gizli@proxy.example.com:8080'), { type: 'http', host: 'proxy.example.com', port: 8080, username: 'ali', password: 'gizli' });
  assert.strictEqual(P.parseProxyLine('socks5://h:1080').type, 'socks');
  assert.strictEqual(P.parseProxyLine('https://h:443').type, 'https');
  assert.strictEqual(P.parseProxyLine('  # yorum'), null);
  assert.strictEqual(P.parseProxyLine(''), null);
  assert.throws(() => P.parseProxyLine('sadecehost'));
  assert.throws(() => P.parseProxyLine('ftp://h:21'));
  assert.throws(() => P.parseProxyLine('h:99999'));
});

test('liste: hatalı satırlar ayrı raporlanır', () => {
  const r = P.parseProxyList('a:1\nbozuk\n# yorum\nsocks5://b:2');
  assert.strictEqual(r.proxies.length, 2);
  assert.strictEqual(r.errors.length, 1);
});

test("sadece playlist ve jeton istekleri proxy'den geçer", () => {
  assert.strictEqual(P.shouldProxy('https://usher.ttvnw.net/api/channel/hls/x.m3u8?sig=1', -1), true);
  assert.strictEqual(P.shouldProxy('https://gql.twitch.tv/gql'), true);
  assert.strictEqual(P.shouldProxy('https://gql.twitch.tv/gql?ttvk_direct=1'), false);
  assert.strictEqual(P.shouldProxy('https://video-weaver.fra05.hls.ttvnw.net/v1/playlist/AAA.m3u8'), true);
  assert.strictEqual(P.shouldProxy('https://euc12.playlist.ttvnw.net/v1/playlist/AAA.m3u8'), true);
  assert.strictEqual(P.shouldProxy('https://abc.playlist.live-video.net/v1/playlist/AAA.m3u8'), true);
  // video segmentleri doğrudan
  assert.strictEqual(P.shouldProxy('https://cbb007b04906.j.cloudfront.hls.ttvnw.net/v1/segment/Cu0C.ts'), false);
  assert.strictEqual(P.shouldProxy('https://www.twitch.tv/zackrawrr'), false);
});

test("varsayılan kapsam (backup): sayfanın istekleri doğrudan, eklentininkiler proxy'den", () => {
  assert.strictEqual(P.shouldProxy('https://usher.ttvnw.net/api/channel/hls/x.m3u8', 12), false); // sekme isteği
  assert.strictEqual(P.shouldProxy('https://usher.ttvnw.net/api/channel/hls/x.m3u8', -1), true); // eklentinin kendi isteği
});
