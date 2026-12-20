# 0.8.4 — AMO gönderim metinleri

## Release notes (Türkçe)
- "Oynatıcıda durum etiketi göster" (`showBanner`) seçeneği kapatıldığında perdenin takılı kalması düzeltildi: durum güncellemeleri artık içerik betiğine her zaman ulaşıyor, yalnızca durum etiketi `showBanner` ayarını takip ediyor.
- Firefox for Android desteği iyileştirildi: `https://m.twitch.tv/*` içerik betiği eşleşmesi, mobil oynatıcı seçici yedeği ve dokunmatik cihazlar için uyumlu popup stilleri (`@media (pointer: coarse)`) eklendi.
- Popup içine kanal bazlı devre dışı bırakma anahtarı ("<kanal> kanalında devre dışı bırak") eklendi.
- Toplam istatistikler artık `browser.storage.local` (`savedStats`) üzerinden Firefox yeniden başlatmalarında korunuyor.
- Sekme kapatıldığında (`tabs.onRemoved`) sekme bazlı haritalar (`tabBuffer`, `lastOverlayNotice`) temizleniyor.
- Son kullanıcı hata mesajları `about:debugging` yerine `about:addons` / Firefox'u yeniden başlatma yönergesine güncellendi; kopyalanan log istatistik etiketi yerelleştirildi, kripto destek düğmesi ipuçlarına ağ bilgileri (ERC-20 / Solana / TRC-20) ve popup içine "Eklentiyi değerlendir" / "Hata bildir" bağlantıları eklendi.

## Release notes (English)
- Fixed the curtain getting stuck when "Show status label on player" (`showBanner`) is turned off: status updates now always reach the content script, while only the banner display respects `showBanner`.
- Improved Firefox for Android support: added `https://m.twitch.tv/*` content script match, mobile player selector fallback, and responsive popup CSS (`@media (pointer: coarse)`).
- Added a per-channel whitelist toggle in the popup ("Disable on <channel>").
- Lifetime stats now persist across Firefox restarts via `browser.storage.local` (`savedStats`).
- Cleaned up per-tab maps (`tabBuffer`, `lastOverlayNotice`) on tab close (`tabs.onRemoved`).
- Updated end-user error messages to reference `about:addons` / restarting Firefox instead of `about:debugging`, localized the copied log stats label, added network hints (ERC-20 / Solana / TRC-20) on crypto support button tooltips, and added subtle "Rate add-on" / "Report a bug" links in the popup.

## Notes to reviewer
License: MIT License

Manifest V2, Firefox desktop + Android, v0.8.4 (update of 0.8.3). Source is readable (not minified or obfuscated); no build step. No data collection (data_collection_permissions: none), no remote server of its own, no remote code. It only contacts Twitch (gql.twitch.tv for playback access tokens; usher.ttvnw.net and Twitch video CDNs for playlists).

Changes since 0.8.3:
- manifest.json, package.json: bumped version to 0.8.4; added `https://m.twitch.tv/*` to `content_scripts[0].matches` for Firefox for Android. Permissions are unchanged.
- src/background.js: always send status updates to the content script so the curtain never sticks when `showBanner` is off; persist lifetime stats in `browser.storage.local` (`savedStats`); support per-channel whitelist; clean up `tabBuffer` and `lastOverlayNotice` on `tabs.onRemoved`.
- src/content.js: respect `showBanner` only for rendering the status label (not for curtain control); add mobile player selector fallback; respect per-channel disabled state.
- popup/popup.html, popup/popup.js, popup/popup.css: added per-channel "Disable on <channel>" toggle; added responsive `@media (pointer: coarse)` styles; updated error messages (`about:addons` / restart Firefox); localized copied log stats label; added ERC-20 / Solana / TRC-20 tooltip network hints; added subtle "Rate add-on" and "Report a bug" links.
- _locales/en/messages.json, _locales/tr/messages.json: added/updated strings for the new toggle, error messages, tooltips, links, and copied log stats label.

Permissions (unchanged):
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and block ad requests.
- storage: settings, per-channel whitelist, persistent lifetime stats (`savedStats`), and a local diagnostic log.
- clipboardWrite: "Copy logs" and copying wallet addresses in the popup.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Open a live Twitch channel (desktop `www.twitch.tv` or Android `m.twitch.tv`).
2. Turn off "Show status label on player" (`showBanner`) in the popup during an ad: the status banner stays hidden, and when the ad ends the curtain still clears normally without getting stuck.
3. Open the popup on a channel page and toggle "Disable on <channel>": interventions stop on that channel while remaining active on other channels. Toggle it back off to resume.
4. After an ad is handled, restart Firefox and reopen the popup: lifetime stats remain persisted from `savedStats` in `browser.storage.local`.
5. Expand "Advanced" and click "Copy logs" to verify the localized stats label and diagnostic entries.
