# 0.8.2 — AMO gönderim metinleri

## Release notes (Türkçe)
- Reklam sırasında yedek akış gecikince oluşan takılma/donma düzeltildi: tampon azalınca eklenti beklemeden perdeye geçer, video oynamaya devam eder.
- Reklamsız yedek akış artık daha hızlı bulunuyor ve oynatıcı reklam sırasında yeniden yüklense de bulunan temiz akış korunuyor.
- Türkçe mağaza sayfasında eklenti adı düzgün görünüyor.
- "Yedek akışı test et" yalnızca hata ayıklama modunda görünür.
- Eklenti penceresine isteğe bağlı destek bölümü eklendi (Patreon bağlantısı, kripto adresi kopyalama).

## Release notes (English)
- Fixed stalls/freezes when the backup stream was slow during an ad: when the buffer runs low the extension now switches to the curtain immediately, so playback keeps going.
- Ad-free backup streams are found faster, and a clean backup is kept if the player reloads mid-ad.
- The extension name now shows correctly on the Turkish listing.
- "Test backup streams" is only shown in debug mode.
- Added an optional support section to the popup (Patreon link, copy crypto address).

## Notes to reviewer
License: All Rights Reserved

Manifest V2, Firefox desktop + Android, v0.8.2 (update of the approved 0.8.0). Source is readable (not minified or obfuscated); no build step. No data collection (data_collection_permissions: none), no remote server of its own, no remote code. It only contacts Twitch (gql.twitch.tv for playback access tokens; usher.ttvnw.net and Twitch video CDNs for playlists).

Changes since 0.8.0:
- src/background.js, src/splice.js, src/config.js: playback robustness fixes during ad breaks (buffer-aware fallback, faster backup selection, keep clean backup on mid-ad master reload) plus extra debug-only log lines.
- src/content.js: while an ad is being handled, the content script reports the video buffer length to the background page (runtime.sendMessage, local only).
- src/twitch.js: timeout errors now include host/stage/duration in the local log.
- popup: a "Support the developer" section. The Patreon link opens https://www.patreon.com/AdSkipper in a new tab; the ETH/SOL/TRX buttons only copy a wallet address to the clipboard (uses the existing clipboardWrite permission). Nothing is sent anywhere.
- _locales/tr: added the missing extensionName.

Permissions (unchanged):
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and block ad requests.
- storage: settings and a local diagnostic log.
- clipboardWrite: "Copy logs" and copying wallet addresses in the popup.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Open a popular live Twitch channel with the extension installed.
2. When a stitched ad appears, the extension swaps the playlist to an ad-free backup, or mutes and covers it with a curtain if no backup exists.
3. Open the popup, expand "Advanced" and click "Copy logs" to see what happened.
