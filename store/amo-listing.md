# AMO Listing — Ad Skipper for Twitch (v0.8.3)

---

# TÜRKÇE

## Name
Ad Skipper for Twitch

## Summary (≤250)
Twitch.tv yayınlarında reklam arasında yayını kesintisiz sürdürür: reklamı reklamsız yedek oturumla değiştirir, yoksa perdeyle kapatır. Ücretsiz, reklamsız, veri toplamaz.

## Full description

Twitch reklam engelleyici: Twitch.tv yayınlarındaki reklam aralarında yayının donmasını veya kesilmesini engeller.

Nasıl çalışır:
Twitch reklamları yayın listesine (HLS playlist) sunucu tarafında eklenir. Eklenti, aynı kanalın reklamsız bir yedek oynatma oturumunu arka planda açar ve reklam bölümlerini bu oturumdaki normal yayın parçalarıyla değiştirir. Reklamsız yedek bulunamazsa sesi kapatır ve reklam bitene kadar görüntüyü bir perdeyle kapatır.

Özellikler:
- Reklam sırasında yayını kesmeden sürdürme
- Kanal bağlantısının üzerine gelince ve yayın başlamadan hemen önce yedek oturumları önceden açma; yayın başındaki reklamlar anında atlanır
- Twitch sekmelerinde yayın dışı reklam isteklerini (amazon-adsystem / media-amazon) engelleme
- Açılır pencerede "Logları kopyala" ile tanı kaydı paylaşma (hata ayıklama varsayılan olarak kapalı)

Bilinen sınırlar:
- Twitch yöntemini değiştirirse eklenti güncelleme gerektirebilir
- Reklamsız yedek yoksa perde görünür ve ses kısa süre kapanır
- Her reklam türü engellenemeyebilir

Arayüz İngilizce ve Türkçe olarak sunulur.

Açık kaynak (MIT lisansı): https://github.com/berkaymhc/ad-skipper-for-twitch
Demo videoları: https://github.com/berkaymhc/ad-skipper-for-twitch/releases/tag/v0.8.3

Gizlilik: Veri toplamaz, analiz veya takip yok, geliştiriciye hiçbir şey gönderilmez. Ayarlar ve loglar yalnızca tarayıcınızda yerel olarak saklanır. Tamamen ücretsizdir ve reklam içermez.

Destek: Eklenti ücretsiz kalacak. Beğendiyseniz https://www.patreon.com/AdSkipper adresinden ya da eklenti penceresindeki kripto adresleriyle destek olabilirsiniz.

## Categories
- Privacy & Security
- Photos, Music & Videos (alternatif: Other)

## Tags
twitch, ad blocker, ad skipper, adblock, ads, stream, reklam engelleyici, twitch reklam, streaming, video

---

# ENGLISH

## Name
Ad Skipper for Twitch

## Summary (≤250)
Keeps Twitch.tv streams playing through ad breaks by swapping ads for an ad-free backup session, or covering them with a curtain if none exists. Free, ad-free, collects no data.

## Full description
Twitch ad blocker / ad skipper: prevents freezes and interruptions during ad breaks on Twitch.tv streams.

How it works:
Twitch inserts ads server-side into the stream's HLS playlist. The extension opens an ad-free backup playback session of the same channel in the background and replaces ad segments with normal stream segments from that session. If no ad-free backup is available, it mutes the audio and covers the video with a curtain until the ad ends.

Features:
- Keeps the live stream playing during ad breaks
- Pre-opens backup sessions when you hover a channel link and briefly before a stream starts, so ads at stream start are skipped instantly
- Blocks out-of-stream ad requests (amazon-adsystem / media-amazon) inside Twitch tabs
- "Copy logs" button in the popup for diagnostics (debug is off by default)

Known limits:
- If Twitch changes its delivery method, an update may be needed
- When no ad-free backup exists, the curtain shows and audio is briefly muted
- Not every ad type may be blocked

The interface is available in English and Turkish.

Open source (MIT license): https://github.com/berkaymhc/ad-skipper-for-twitch
Demo videos: https://github.com/berkaymhc/ad-skipper-for-twitch/releases/tag/v0.8.3

Privacy: no data collection, no analytics, no tracking, nothing is sent to the developer. Settings and logs stay in your browser's local storage. Completely free, no ads, no paid features.

Support: the extension stays free. If you find it useful, you can support development at https://www.patreon.com/AdSkipper or with the crypto addresses in the extension popup.

## Categories
- Privacy & Security
- Photos, Music & Videos (alternative: Other)

## Tags
twitch, ad blocker, ad skipper, adblock, ads, stream, reklam engelleyici, twitch reklam, streaming, video

## Notes to reviewer
License: MIT License
Source code: https://github.com/berkaymhc/ad-skipper-for-twitch

Manifest V2, Firefox desktop + Android, v0.8.3. Source is readable (not minified or obfuscated); no build step is required. The extension collects no data (manifest declares data_collection_permissions: none) and has no remote server of its own; it only contacts Twitch (gql.twitch.tv for playback access tokens; usher.ttvnw.net and Twitch video CDNs for playlists).

Permissions:
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and delay/block ad requests.
- storage: save settings and a local diagnostic log.
- clipboardWrite: the popup's "Copy logs" button (under "Advanced").
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Open a popular Twitch channel (e.g. a top live channel) with the extension installed.
2. If a stitched ad appears, the extension swaps the playlist to an ad-free backup, or covers it with a curtain if no backup exists.
3. Open the popup, expand "Advanced" and click "Copy logs" to see what happened. Verbose logging is off by default; basic events are always logged.
4. Optionally, hover a channel link / open a channel to see backup sessions being pre-opened (visible in logs).

