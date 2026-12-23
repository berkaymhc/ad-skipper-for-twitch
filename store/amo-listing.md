# AMO Listing — Ad Skipper for Twitch (v0.8.6)

_Son güncelleme / Last updated: 23 Aralık 2026_

---

# TÜRKÇE

## Name
Ad Skipper for Twitch

## Summary (≤250)
Twitch.tv yayınlarında reklam arasında yayını kesintisiz sürdürür: reklamı reklamsız yedek oturumla değiştirir, yoksa perdeyle kapatır. Ücretsiz, açık kaynak, takip yok; Firefox masaüstü + Android.

## Full description

Twitch reklam engelleyici / ad skipper: Twitch.tv yayınlarındaki reklam aralarında yayının donmasını veya kesilmesini engeller, yayını kesintisiz sürdürür.

Nasıl çalışır:
Twitch reklamları yayın listesine (HLS playlist) sunucu tarafında eklenir. Eklenti, aynı kanalın reklamsız bir yedek oynatma oturumunu arka planda açar ve reklam bölümlerini bu oturumdaki normal yayın parçalarıyla değiştirir. Reklamsız yedek bulunamazsa sesi kapatır ve reklam bitene kadar görüntüyü geri sayımlı bir perdeyle kapatır. Reklam bitince orijinal yayına geri döner.

Saha testi: 50 kanal açılışında eklentisiz tarayıcı 10 görünür reklam gösterdi. Eklentiyle 11 reklam arası yakalandı: 8'i görünmeden atlandı, 3'ü perdeyle örtüldü, görünür reklam 0.

Özellikler:
- Reklam sırasında yayını kesmeden sürdürme; reklam bitince orijinal yayına dönme
- Kanal bağlantısının üzerine gelince ve yayın başlamadan hemen önce yedek oturumları önceden açma; yayın başındaki reklamlar anında atlanır
- Reklamsız yedek yoksa: sesi kapatıp oynatıcıyı geri sayımlı bir perdeyle kapatma
- Twitch sekmelerinde yayın dışı reklam isteklerini (amazon-adsystem / media-amazon) engelleme
- Kanal bazlı beyaz liste: popup'tan "Disable on <kanal>" ile istediğiniz kanalda eklentiyi kapatma; devre dışı kanalları popup'tan görüp tek tıkla kaldırma
- Popup'ta kazanılan süre özeti: kaç reklam arasının atlandığı, kaçının görünmeden geçtiği ve yaklaşık kaç dakika reklam izlemediğiniz
- Kalıcı istatistikler: yakalanan reklam araları, yedek akış ve perde sayıları tarayıcı yeniden başlasa da korunur; "İstatistikleri sıfırla" ile temizlenebilir
- Reklam sonrası tek seferlik puan hatırlatıcısı (yalnızca perde çıkmadan atlatılan aralıklarda) ve 10/50/100... reklam arasında küçük kutlama bildirimleri
- Firefox for Android desteği (m.twitch.tv dahil) ve mobil için uyarlanmış popup
- "Logları kopyala" ile tanı kaydı paylaşma (hata ayıklama varsayılan olarak kapalı)
- İngilizce ve Türkçe arayüz

Diğer çözümlerden farkı:
vaft veya AdGuard Extra gibi çözümler sayfa/Worker içine enjekte edilerek çalışır ve genelde uBlock Origin scriptlet kurulumu ister. Ad Skipper for Twitch, Firefox'un webRequest.filterResponseData API'siyle HLS listelerini ağ katmanında, oynatıcıya ulaşmadan yeniden yazar; ek kurulum gerektirmez, yedek oturumları önceden hazır tutar ve yedek bulunamadığında perdeye düşer. Firefox masaüstü ve Android'de tek başına çalışır. vaft, AdGuard Extra veya TTV LOL Pro sizde zaten iyi çalışıyorsa değiştirmenize gerek yok.

Sık sorulanlar:
- Yedek akış sürekli mi indirilir? Hayır. Normal izlemede orijinal yayın seçtiğiniz kalitede oynar; arka planda yalnızca birkaç KB'lık m3u8 liste dosyaları alınarak yedek oturumlar hazır tutulur. Yedek akış yalnızca reklam sırasında devreye girer.
- Chrome veya Edge'de çalışır mı? Hayır. Eklenti Firefox'a özgü webRequest.filterResponseData API'sini kullanır.
- Firefox ESR'de çalışır mı? Evet. Firefox masaüstü 115+ (ESR 115, ESR 128 ve sonrası dahil) desteklenir.
- Reklamsız yedek yoksa ne olur? Reklam sessizce arka planda oynar, siz perdeyi görürsünüz; reklam bitince yayın geri gelir.

Bilinen sınırlar:
- Twitch yöntemini değiştirirse eklenti güncelleme gerektirebilir
- Reklamsız yedek yoksa perde görünür ve reklam bitene kadar reklam sessizce arka planda oynar
- Yedek akışın kalitesi düşebilir ve geçişte kısa bir takılma olabilir
- Her reklam türü engellenemeyebilir (ör. IP'ye bağlı pre-roll reklamları)

Firefox masaüstü (115+) ve Firefox Android (120+).

Açık kaynak (MIT lisansı): https://github.com/berkaymhc/ad-skipper-for-twitch
Demo videoları: https://github.com/berkaymhc/ad-skipper-for-twitch/releases/tag/v0.8.3

Gizlilik: Veri toplamaz, analiz veya takip yok, geliştiriciye hiçbir şey gönderilmez. Ayarlar, kanal bazlı beyaz liste, istatistikler ve loglar yalnızca tarayıcınızda yerel olarak saklanır. Tamamen ücretsizdir ve reklam içermez.

Destek: Eklenti ücretsiz kalacak. Beğendiyseniz https://www.patreon.com/AdSkipper adresinden ya da eklenti penceresindeki kripto adresleriyle destek olabilirsiniz.

Twitch ile bağlantısı yoktur.

## Categories
- Privacy & Security
- Photos, Music & Videos (alternatif: Other)

## Tags (AMO'da mevcut Etiketler)
ad blocker, streaming, twitch

---

# ENGLISH

## Name
Ad Skipper for Twitch

## Summary (≤250)
Keeps Twitch.tv streams playing through ad breaks by swapping ads for an ad-free backup session, or covering them with a curtain. Free, open source, no tracking, no data collection — Firefox desktop + Android.

## Full description
Twitch ad blocker / ad skipper: keeps Twitch.tv streams playing through ad breaks instead of freezing or interrupting them.

How it works:
Twitch inserts ads server-side into the stream's HLS playlist. The extension opens an ad-free backup playback session of the same channel in the background and replaces ad segments with normal stream segments from that session. If no ad-free backup is available, it mutes the audio and covers the video with a countdown curtain until the ad ends, then returns to the original stream.

Field test: across 50 channel opens, a browser without the add-on showed 10 visible ads. With the add-on, 11 ad breaks were caught: 8 skipped invisibly, 3 covered by the curtain, 0 visible.

Features:
- Keeps the live stream playing during ad breaks and returns to the original stream when the break ends
- Pre-opens backup sessions when you hover a channel link and briefly before a stream starts, so ads at stream start are skipped instantly
- When no ad-free backup exists: mutes the audio and covers the player with a countdown curtain
- Blocks out-of-stream ad requests (amazon-adsystem / media-amazon) inside Twitch tabs
- Per-channel whitelist: turn the extension off for a channel from the popup ("Disable on <channel>") and manage disabled channels (expand the list, remove any channel) from the popup
- Popup value summary: how many ad breaks were skipped, how many without a curtain, and roughly how many minutes of ads you avoided
- Persistent stats: ad breaks caught and backup/curtain counts survive browser restarts; a two-click "Reset stats" button clears them
- One-time rating nudge after clean skips (only when no curtain appeared) and small milestone banners at 10/50/100... ad breaks
- Firefox for Android support (including m.twitch.tv) with a responsive popup
- "Copy logs" button in the popup for diagnostics (debug is off by default)
- English and Turkish interface

How it differs from other solutions:
Solutions such as vaft or AdGuard Extra work by injecting into the page/Worker and usually need a uBlock Origin scriptlet setup. Ad Skipper for Twitch uses Firefox's webRequest.filterResponseData API to rewrite HLS playlists at the network layer before the player sees them: no extra setup, pre-warmed backup sessions, and a curtain fallback when no clean backup exists. It runs standalone on Firefox desktop and Android. If vaft, AdGuard Extra or TTV LOL Pro already works well for you, there is no need to switch.

FAQ:
- Does it download a backup stream all the time? No. During normal viewing the original stream plays untouched at your chosen quality; in the background only tiny .m3u8 playlist files (a few KB) are fetched to keep backup sessions warm. Backup video is used only during ad breaks.
- Does it work on Chrome or Edge? No. The extension relies on Firefox's webRequest.filterResponseData API.
- Does it work on Firefox ESR? Yes. Firefox desktop 115+ is supported, including ESR 115, ESR 128 and newer.
- What happens when there is no ad-free backup? The ad plays muted in the background behind a curtain; the stream returns when the break ends.

Known limits:
- If Twitch changes its delivery method, an update may be needed
- When no ad-free backup exists, the curtain shows and the ad plays muted behind it until the break ends
- Backup quality can be lower, and a short stutter can happen when switching
- Not every ad type may be blocked (e.g. IP-bound pre-roll ads)

Firefox desktop (115+) and Firefox for Android (120+).

Open source (MIT license): https://github.com/berkaymhc/ad-skipper-for-twitch
Demo videos: https://github.com/berkaymhc/ad-skipper-for-twitch/releases/tag/v0.8.3

Privacy: no data collection, no analytics, no tracking, nothing is sent to the developer. Settings, the per-channel whitelist, stats and logs stay in your browser's local storage. Completely free, no ads, no paid features.

Support: the extension stays free. If you find it useful, you can support development at https://www.patreon.com/AdSkipper or with the crypto addresses in the extension popup.

Not affiliated with Twitch.

## Categories
- Privacy & Security
- Photos, Music & Videos (alternative: Other)

## Tags (available on AMO)
ad blocker, streaming, twitch

## Notes to reviewer
License: MIT License
Source code: https://github.com/berkaymhc/ad-skipper-for-twitch

Manifest V2, Firefox desktop + Android, v0.8.6. Source is readable (not minified or obfuscated); no build step is required. The extension collects no data (manifest declares data_collection_permissions: none) and has no remote server of its own; it only contacts Twitch (gql.twitch.tv for playback access tokens; usher.ttvnw.net and Twitch video CDNs for playlists). User clicks on the rating link open the AMO reviews page in a new tab.

Changes since 0.8.3:
- 0.8.4: m.twitch.tv content-script support and responsive popup for Firefox for Android; per-channel whitelist toggle ("Disable on <channel>") in the popup; persistent lifetime stats (savedStats); per-tab memory cleanup on tab close; fixed a curtain-stuck bug when the status label was disabled; added Rate / Report a bug links in the popup.
- 0.8.5: fixed the per-channel checkbox appearing empty in the popup when no Twitch stream is active in the tab (added [hidden] { display: none !important; } in popup/popup.css).
- 0.8.6: added a one-time post-ad rating nudge in the player banner after 5 curtain-free skips (with a dismiss button; shown once via storage.local flag rateNudgeSeen) and a matching fallback card in the popup after 5 ad breaks (previewable from Advanced when debug logging is on); added milestone banners at 10/50/100/... ad breaks with time avoided; added persistent cleanAdBreaks and adSeconds stats; added a popup value summary; added an expandable disabled-channels list with one-click remove; added a two-click "Reset stats" button (background resetStats message); enlarged touch targets for the rating link/close button and added coarse-pointer popup styles. No new permissions, no new network requests.

Permissions:
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and delay/block ad requests.
- storage: save settings, per-channel whitelist, persistent lifetime stats and a local diagnostic log.
- clipboardWrite: the popup's "Copy logs" button and copying wallet addresses in the support section.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Open a popular Twitch channel (e.g. a top live channel) with the extension installed.
2. If a stitched ad appears, the extension swaps the playlist to an ad-free backup, or covers it with a curtain if no backup exists.
3. Open the popup, expand "Advanced" and click "Copy logs" to see what happened. Verbose logging is off by default; basic events are always logged.
4. Hover a channel link / open a channel to see backup sessions being pre-opened (visible in logs).
5. Open a live stream and open the popup: the 4th checkbox "Disable on <channel>" appears. Open the popup on a tab with no active stream: only 3 checkboxes appear.
6. In the popup, disabled channels are listed under "Disabled channels (N)"; expand the list and click Remove to re-enable one. With debug logging enabled, Advanced shows "Reset stats" (click twice within 3 seconds) and "Preview rating prompt" (shows the rating card without setting rateNudgeSeen).
7. Watch stream activity or use the popup stats: after 5 curtain-free skips the player banner shows "★ Rate add-on" once next to "Ad break over"; after 10/50/100... ad breaks a milestone banner shows the breaks skipped and approximate minutes of ads avoided.
