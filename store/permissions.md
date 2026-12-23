# İzinler / Permissions — Ad Skipper for Twitch v0.8.6

- **webRequest + webRequestBlocking**
  - TR: Twitch HLS playlistlerini yakalayıp yeniden yazmak ve reklam isteklerini geciktirmek/engellemek için.
  - EN: To intercept and rewrite Twitch HLS playlists and delay/block ad requests.
- **storage**
  - TR: Ayarları, kanal bazlı beyaz listeyi, kalıcı istatistikleri, tek seferlik puan isteği bayrağını (`rateNudgeSeen`) ve yerel tanı logunu saklamak için.
  - EN: To store settings, the per-channel whitelist, persistent stats, the one-time rating prompt flag (`rateNudgeSeen`) and a local diagnostic log.
- **clipboardWrite**
  - TR: Açılır penceredeki "Logları kopyala" düğmesi ve destek bölümündeki cüzdan adreslerini kopyalamak için.
  - EN: For the popup's "Copy logs" button and copying wallet addresses in the support section.
- ***.twitch.tv, *.ttvnw.net, *.live-video.net**
  - TR: Twitch playlistleri, video CDN'i ve GraphQL (oynatma token'ı) erişimi için.
  - EN: For Twitch playlists, video CDN and GraphQL (playback token) access.
- ***.amazon-adsystem.com, *.media-amazon.com**
  - TR: Yalnızca Twitch sekmelerinde yayın dışı reklam isteklerini engellemek için.
  - EN: To block out-of-stream ad requests, only inside Twitch tabs.
