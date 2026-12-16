# 0.8.3 — AMO gönderim metinleri

## Release notes (Türkçe)
- Eklenti "Etkin" kutusu kapatıldığında içerik betiği artık tamamen susuyor: açık perde kapanıyor, ses geri geliyor ve gizlenen akış dışı reklam videoları eski haline dönüyor. Açıkken çalışan boşluk atlatıcı ve overlay taraması da kapalıyken devre dışı kalıyor.
- Kullanılmayan eski HLS birleştirme/temizleme yolları kaldırıldı; tüm akış değişimleri tek yol olan sanal zaman çizelgesinden geçiyor.
- Teşhis logundaki segment sayısı artık her zaman doğru raporlanıyor.
- README ve mağaza metinleri güncellendi; yayında olmayan proxy kodu "deneysel" olarak açıkça işaretlendi.

## Release notes (English)
- When the extension's "Enabled" checkbox is turned off, the content script now stops all interventions: an open curtain closes, audio is restored, and hidden out-of-stream ad videos are returned to their previous state. The gap jumper and overlay scanner also stay idle while disabled.
- Removed unused legacy HLS merge/strip code; all stream switching now goes through the single virtual-timeline path.
- The segment count in diagnostic logs is now always reported correctly.
- Updated README and store texts; the unshipped proxy code is clearly marked as experimental.

## Notes to reviewer
License: All Rights Reserved

Manifest V2, Firefox desktop + Android, v0.8.3 (update of 0.8.2). Source is readable (not minified or obfuscated); no build step. No data collection (data_collection_permissions: none), no remote server of its own, no remote code. It only contacts Twitch (gql.twitch.tv for playback access tokens; usher.ttvnw.net and Twitch video CDNs for playlists).

Changes since 0.8.2:
- src/content.js: all content-script interventions (overlay ad muting/hiding, gap jumper, ad-label curtain, buffer reporting) now respect the "enabled" setting; disabling restores previously hidden videos and closes an open curtain. No new messages or hosts.
- src/m3u8.js, src/splice.js: removed unused legacy functions (buildBackupPlaylist, stripAds, serialize export); spliceStep now returns segmentCount. No behavior change to playlist output (all 65 unit tests pass, including the determinism fuzz and 10-hour simulation).
- src/background.js: removed dead "strip" state branch; debug log uses out.segmentCount.
- Tests: test helper tests/helpers/strip-ads.js; new content-script tests for the disabled state; the unshipped proxy test moved to tools/disabled/; removed tests for deleted legacy code.
- Docs/store listings bumped to 0.8.3; README proxy section marked experimental/not shipped.

Permissions (unchanged):
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and block ad requests.
- storage: settings and a local diagnostic log.
- clipboardWrite: "Copy logs" and copying wallet addresses in the popup.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Open a popular live Twitch channel with the extension installed.
2. When a stitched ad appears, the extension swaps the playlist to an ad-free backup, or mutes and covers it with a curtain if no backup exists.
3. Turn the "Enabled" checkbox in the popup off during an ad: the curtain should disappear and playback/audio should return to normal. Turn it back on to re-enable handling.
4. Open the popup, expand "Advanced" and click "Copy logs" to see what happened.
