# 0.8.8: AMO gönderim metinleri

## Release notes (Türkçe)
- **Yenilenen oynatıcı puan kartı:** Perdesiz reklam sonrası oynatıcının sol üstünde görünen puan isteği, daha okunaklı 2 satırlık küçük bir kart ve mor "★ Puan ver" hap butonuyla güncellendi (15 saniye sonra kendiliğinden kaybolur).
- **Seyrek ve darlamayan gösterim:** Kullanıcı "★ Puan ver" linkine veya "×" kapatma düğmesine bir kez bastığında bir daha hiç çıkmaz (`rateActionDone`). 15 saniye içinde tıklamadan kaçırırsa en fazla 3 kez (5., 25. ve 75. perdesiz atlatmada) gösterilir ve ardından otomatik susar.
- **Popup puan kartı iyileştirmesi:** Popup içindeki puan kartı 3. perdesiz atlatmadan sonra, kullanıcı "★ Puan ver" veya "Gerek yok" seçene kadar görünür kalır.
- **Canlı önizleme:** Geçici kurulumda geliştiricinin bastığı "Puan hatırlatıcısını önizle" tuşu, kartı artık açık Twitch sekmesinde oynatıcı üzerinde de canlı gösterir.

## Release notes (English)
- **Upgraded in-player rating card:** The post-ad rating prompt in the top-left corner of the player is now a compact 2-line card with a purple "★ Rate add-on" pill button and close button (auto-hides after 15 seconds).
- **Sparse, non-nagging schedule:** Clicking "★ Rate add-on" or "×" permanently stops future prompts (`rateActionDone`). If a viewer misses the 15-second card without clicking, it appears at most 3 times total (at the 5th, 25th, and 75th curtain-free skips) and then stops automatically.
- **Popup rating card update:** After 3 curtain-free skips, the popup rating card stays visible until the user chooses "★ Rate add-on" or "No thanks", so briefly opening the popup does not burn the prompt.
- **Live player preview:** In temporary development installs, "Preview rating prompt" now also previews the live in-player card on the active Twitch tab.

## Notes to reviewer
License: MIT License

Manifest V2, Firefox desktop + Android, v0.8.8 (update of 0.8.7). Source is readable (not minified or obfuscated); no build step. No data collection (data_collection_permissions: none), no remote server of its own, no remote code. Permissions are unchanged. No new external URLs were added (the rating button links to the existing AMO reviews page).

Changes since 0.8.7:
- manifest.json, package.json: bumped version to 0.8.8.
- src/content.js: upgraded `showRatingBanner` to a compact 2-line card with a 15s auto-hide and purple "★ Rate add-on" pill button; clicking the link or close button sets `rateActionDone: true` in `storage.local`; updated `maybeShowEngagement` to use sparse thresholds `[5, 25, 75]` tracked by `rateBannerShows` (capped at 3 shows total if ignored); added `ttv-preview-rate-banner` message handler for developer preview without touching storage.
- popup/popup.js: switched popup `#ratePrompt` to require `!rateActionDone && cleanAdBreaks >= 3` instead of burning the prompt on open; clicking "★ Rate add-on" or "No thanks" persists `rateActionDone: true` and `rateNudgeSeen: true`; `#previewRate` now also sends `ttv-preview-rate-banner` to the active tab.
- test/content.test.js: updated existing rating banner assertions and added tests covering `rateActionDone` and the `[5, 25, 75]` show cap (76 tests total).
- README.md: updated test count to 76.

Permissions (unchanged from 0.8.7):
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and block ad requests.
- storage: settings, per-channel whitelist, persistent lifetime stats (savedStats), rating/support flags (rateActionDone, rateBannerShows, rateNudgeSeen, supportNudgeSeen), and a local diagnostic log.
- clipboardWrite: "Copy logs" and copying wallet addresses in the popup.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Load the add-on temporarily via `about:debugging` and open a live Twitch channel.
2. In the popup, expand Advanced, enable "Verbose logging (for testing)", and click "Preview rating prompt": the compact 2-line card with the purple "★ Rate add-on" pill button and "×" button appears on both the popup and the top-left corner of the Twitch player (auto-hides after 15s without modifying storage).
3. In normal use, the card only appears after curtain-free skips at thresholds 5, 25, and 75; clicking either "★ Rate add-on" or "×" sets `rateActionDone: true` and stops all future rating prompts permanently.
