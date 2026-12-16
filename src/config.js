// Twitch değiştiğinde güncellenecek her şey burada. Kodun geri kalanına dokunmadan
// buradaki listeleri düzenleyerek eklentiyi ayakta tutabiliriz.
(function (root) {
  const TTV_CONFIG = {
    // Twitch web istemcisinin herkese açık Client-ID'si.
    clientId: 'kimne78kx3ncx6brgo4mv6wki5h1ko',
    gqlUrl: 'https://gql.twitch.tv/gql',

    // Önce ham sorgu denenir (hash değişikliklerinden etkilenmez), olmazsa persisted hash.
    accessTokenQuery:
      'query PlaybackAccessToken_Template($login: String!, $isLive: Boolean!, $vodID: ID!, $isVod: Boolean!, $playerType: String!, $platform: String!) {' +
      '  streamPlaybackAccessToken(channelName: $login, params: {platform: $platform, playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isLive) {' +
      '    value signature authorization { isForbidden forbiddenReasonCode } __typename' +
      '  }' +
      '  videoPlaybackAccessToken(id: $vodID, params: {platform: $platform, playerBackend: "mediaplayer", playerType: $playerType}) @include(if: $isVod) {' +
      '    value signature __typename' +
      '  }' +
      '}',
    accessTokenHash: 'ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9',

    // Reklam işaretleri (m3u8 satırlarında aranır).
    adSignifiers: [
      'stitched-ad',
      'EXT-X-CUE-OUT',
      'twitch-stitched',
      'CLASS="twitch-maf-ad"',
      'X-TV-TWITCH-AD',
      // Not: CLASS="twitch-trigger" temiz playlist'lerde de her zaman var, reklam işareti değil.
    ],
    // Bu sözcükleri içeren satırlar reklam sayılmaz (meta veri).
    knownNonAdSignifiers: ['twitch-session', 'twitch-stream-source', 'twitch-ad-quartile', 'twitch-assignment'],
    // Bu kalıpları içeren segment adresleri reklamdır.
    adSegmentUrlPatterns: ['/adsquared/', '/_404/', '/processing'],

    // Yedek akış adayları, öncelik sırasıyla. Hepsi paralel denenir, listede en üstteki
    // temiz (reklamsız) olan seçilir.
    //   usherPlayerType: usher isteğine player_type parametresi eklensin mi
    backupCandidates: {
      // Yayın açılışındaki reklam (preroll)
      preroll: [
        { playerType: 'site', platform: 'ps4', usherPlayerType: true },
        { playerType: 'popout', platform: 'web' },
        { playerType: 'site', platform: 'xbox' },
        { playerType: 'site', platform: 'tv' },
        { playerType: 'site', platform: 'android', usherPlayerType: true },
        { playerType: 'frontpage', platform: 'web' },
        { playerType: 'channel_home_live', platform: 'web' },
      ],
      // Yayın ortasındaki reklam (midroll)
      midroll: [
        { playerType: 'site', platform: 'ps4', usherPlayerType: true },
        { playerType: 'popout', platform: 'web' },
        { playerType: 'site', platform: 'android', usherPlayerType: true },
        { playerType: 'site', platform: 'xbox' },
        { playerType: 'site', platform: 'tv' },
        { playerType: 'frontpage', platform: 'web' },
        { playerType: 'mobile_web', platform: 'web' },
      ],
    },

    // Bu player_type'larla açılan master'lar ikincil oynatıcıdır (reklam sırasında küçük kutu);
    // ana oturumun durumunu sıfırlamazlar.
    secondaryPlayerTypes: ['picture-by-picture', 'pbp', 'thunderdome'],

    // Ana oturum takası (ayar: mainSwap): sayfanın ilk master isteği bu jetonla açılan oturuma yönlendirilir.
    mainSwap: { playerType: 'site', platform: 'web' },

    // Her aday bu cihaz kimliği modlarıyla ayrı ayrı denenir:
    //   fresh: her istekte yeni rastgele kimlik  ·  page: tarayıcının Twitch'te kullandığı kimlik
    // Test (Aralık 2026): 'page' modu 'fresh'ten farklı sonuç vermedi; istek sayısını azaltmak için kapalı.
    deviceModes: ['fresh'],

    // Önceden açılıp canlı tutulan yedek oturumlar (yayın ortası reklamlar için).
    warmCandidates: [
      { playerType: 'site', platform: 'ps4', usherPlayerType: true },
      { playerType: 'popout', platform: 'web' },
      { playerType: 'site', platform: 'xbox' },
    ],
    // Yayın açıldıktan (ve açılış reklamı bittikten) ne kadar sonra açılsınlar.
    warmStartDelayMs: 3000, // reklam başlamadan önce açılmış oturumlar reklam bloğuna girmiyor (test: jynxzi midroll)
    // Ön ısıtma: kanal açılmadan önce yedek oturumlar (imleç bağlantıya gelince / açılış kapısında).
    prewarmTtlMs: 90000, // bu süre içinde açılmazsa ön ısıtma geçersiz sayılır
    prewarmMaxChannels: 3,
    prewarmGateMaxMs: 2500, // açılış kapısında ana oturumu en fazla bu kadar beklet
    // Hazır oturumların playlist'i bu aralıkla çekilerek canlı tutulur.
    // (Twitch video-weaver oturumları ~20 sn'de zaman aşımına uğrayıp iptal olabildiğinden 10 sn.)
    warmKeepAliveMs: 10000,
    // Hazır oturum art arda bu kadar geçici hatadan sonra önbellekten atılır
    // (HTTP 401/403/404/410 gelirse hemen atılır).
    warmMaxConsecutiveErrors: 2,
    // Yedek playlist'in canlı penceresi: en fazla bu kadar saniye (en az minBackupSegments segment) gönderilir.
    maxBackupWindowSec: 14,
    minBackupSegments: 4,
    // diagnose() içinde aynı anda yürüyen aday sınaması sayısı.
    diagnoseConcurrency: 2,

    // Yayın açıldıktan sonra bu süre içindeki reklam "preroll" sayılır.
    prerollWindowMs: 90000,
    // Bir playlist yanıtını yedek akış için en fazla bu kadar bekletiriz; aşılırsa reklam
    // segmentleri atılmış hali gönderilir, arama arka planda sürer.
    responseBudgetMs: 2500,
    prerollResponseBudgetMs: 4500,
    // Hiçbir aday temiz değilse yeniden tarama aralığı.
    reprobeIntervalMs: 8000,
    // Tam taramalar arasında, listenin ilk N adayı bu aralıkla hızlıca yeniden denenir.
    // (Test: site/ps4 açılış reklamının 9. saniyesinde temiz geldi.)
    fastProbeIntervalMs: 2500,
    fastProbeCount: 2,
    // Tam taramada ilk temiz aday bulununca daha öncelikli adaylar için en fazla bu kadar beklenir.
    probeGraceMs: 700,
    // Yedek arama gecikirse önceki yedek playlist en fazla bu kadar tekrar verilir (tampon bilgisi varsa);
    // tampon minStaleBufferSec altına inince hemen perdeye geçilir. Tampon bilgisi yoksa daha kısa.
    maxStaleBackupMs: 12000,
    maxStaleBackupNoInfoMs: 6000,
    minStaleBufferSec: 5,
    // Reklam bitti demek için art arda bu kadar temiz playlist gerekir (tek temiz yanıt yanıltabiliyor).
    adEndCleanPolls: 2,
    // Access token önbellek süresi.
    tokenTtlMs: 5 * 60 * 1000,
    // Tek bir ağ isteğinin zaman aşımı (canlı yanıt bütçesi responseBudgetMs ile ayrı sınırlanır).
    fetchTimeoutMs: 7000,
    // Kaynak birleştirme (splice): yeni kaynak geride kalırsa en fazla bu kadar bekle (ms)...
    maxWaitLagMs: 4000,
    // ...kaynak ileride ise canlı kenardan en fazla bu kadar segment geriden başla.
    maxLeadSegments: 4,
    // Yedek adaylarını geçmiş başarıya göre yeniden sırala (TTV_SCORE).
    adaptiveScoring: true,
    maxLogEntries: 400,
  };

  root.TTV_CONFIG = TTV_CONFIG;
  if (typeof module !== 'undefined' && module.exports) module.exports = TTV_CONFIG;
})(typeof globalThis !== 'undefined' ? globalThis : this);
