# 0.8.5 — AMO gönderim metinleri

## Release notes (Türkçe)
- Açık bir Twitch yayını yokken popup içinde boş bir 4. kutucuk olarak görünen kanal beyaz listesi satırı düzeltildi (`popup.css` içinde `[hidden] { display: none !important; }` eklendi; böylece `.row { display: flex; }` kuralı `hidden` niteliğini ezmiyor).

## Release notes (English)
- Fixed an empty 4th checkbox appearing in the popup when no Twitch stream is active on the current tab (added `[hidden] { display: none !important; }` in `popup/popup.css` so `.row { display: flex; }` no longer overrides the `hidden` attribute on the per-channel whitelist toggle).

## Notes to reviewer
License: MIT License

Manifest V2, Firefox desktop + Android, v0.8.5 (patch update of 0.8.4). Source is readable (not minified or obfuscated); no build step. No data collection (data_collection_permissions: none), no remote server of its own, no remote code.

Changes since 0.8.4:
- popup/popup.css: added `[hidden] { display: none !important; }` so `#channelRow` (the per-channel "Disable on <channel>" toggle) stays hidden whenever no Twitch stream is detected in the active tab.
- manifest.json, package.json: bumped version to 0.8.5.

Permissions (unchanged from 0.8.4):
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and block ad requests.
- storage: settings, per-channel whitelist, persistent lifetime stats (savedStats), and a local diagnostic log.
- clipboardWrite: "Copy logs" and copying wallet addresses in the popup.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Open the extension popup on a non-Twitch tab (or a page with no active stream): only 3 checkboxes appear above "Advanced" (no empty 4th checkbox).
2. Open a live Twitch stream and open the popup: the 4th checkbox appears with the label "Disable on <channel>".
