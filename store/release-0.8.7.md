# 0.8.7: AMO gönderim metinleri

## Release notes (Türkçe)
- **4 yeni dil eklendi:** Almanca (`de`), İspanyolca (`es`), Fransızca (`fr`) ve Brezilya Portekizcesi (`pt_BR`). Eklenti artık toplam 6 dilde otomatik olarak açılıyor.
- **GitHub Sponsors desteği:** Popup altındaki destek bölümüne Patreon ile yan yana GitHub Sponsors (tek seferlik ve aylık destek) düğmesi eklendi.
- **50. reklamda tek seferlik destek kartı:** Toplam 50 reklam arası atlandığında (ve puan kartı açık değilse) popup içinde tek seferlik, kapatılabilir bir teşekkür ve destek kartı gösteriliyor (`supportNudgeSeen`).
- **Daha sade Gelişmiş bölümü:** Geliştirici ve test araçları (`Ayrıntılı log`, `Yedek akışları test et`, kart önizlemeleri) artık yalnızca eklenti geçici olarak yüklendiğinde (`installType === 'development'`) görünüyor. Normal kullanıcılar yalnızca istatistikleri, sıfırlamayı, logları kopyalamayı ve temizlemeyi görüyor.
- **Puan isteği iyileştirmesi:** Popup içindeki yedek puan kartı artık yalnızca oynatıcı durum etiketi kapalıyken ve en az 5 perdesiz atlatmadan sonra gösteriliyor.

## Release notes (English)
- **4 new languages added:** German (`de`), Spanish (`es`), French (`fr`), and Brazilian Portuguese (`pt_BR`). The extension now supports 6 languages automatically based on your Firefox locale.
- **GitHub Sponsors support:** Added a GitHub Sponsors button (one-time and monthly support) alongside Patreon in the popup.
- **One-time milestone support card:** After 50 skipped ad breaks (and never while the rating card is open), a single dismissible thank-you and support card appears once in the popup (`supportNudgeSeen`).
- **Cleaner Advanced section:** Developer and test controls (verbose logging toggle, backup stream tester, card previews) now appear only when loaded as a temporary add-on (`installType === 'development'`). Regular users see only stats, reset stats, copy logs, and clear logs.
- **Rating prompt refinement:** The fallback popup rating card now triggers only after 5 curtain-free skips when the in-player status label is turned off.

## Notes to reviewer
License: MIT License

Manifest V2, Firefox desktop + Android, v0.8.7 (update of 0.8.6). Source is readable (not minified or obfuscated); no build step. No data collection (data_collection_permissions: none), no remote server of its own, no remote code. Permissions are unchanged. The only new external link is the developer's GitHub Sponsors page (`https://github.com/sponsors/berkaymhc`), opened in a new tab only when the user clicks it. Calling `browser.management.getSelf()` requires no additional permission and is used solely to detect `installType === 'development'`.

Changes since 0.8.6:
- manifest.json, package.json: bumped version to 0.8.7.
- _locales/de/messages.json, _locales/es/messages.json, _locales/fr/messages.json, _locales/pt_BR/messages.json: added 4 full translations (70 keys each, verified placeholder parity with `en`).
- _locales/en/messages.json, _locales/tr/messages.json: added strings for GitHub Sponsors button and the one-time 50-break support card.
- popup/popup.html, popup/popup.css, popup/popup.js: added GitHub Sponsors button alongside Patreon; added one-time dismissible support card at 50 skipped ad breaks (`supportNudgeSeen`); gated developer/test controls (`debug` checkbox, `diagnose`, `previewRate`, `previewSupport`) behind `browser.management.getSelf().installType === 'development'`; refined fallback popup rating card to require `!showBanner` and `cleanAdBreaks >= 5`.
- .github/FUNDING.yml, README.md: added GitHub Sponsors funding config and updated documentation (excluded from build package).

Permissions (unchanged from 0.8.6):
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and block ad requests.
- storage: settings, per-channel whitelist, persistent lifetime stats (savedStats), one-time rating/support flags (rateNudgeSeen, supportNudgeSeen), and a local diagnostic log.
- clipboardWrite: "Copy logs" and copying wallet addresses in the popup.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Open the extension popup as a normal signed install: verify Advanced shows only stats, "Reset stats", "Copy logs", and "Clear" (no debug checkbox or preview buttons).
2. Load temporarily via `about:debugging` (`installType === 'development'`): open Advanced, enable "Verbose logging (for testing)", and verify "Test backup streams", "Preview rating prompt", and "Preview support prompt" appear. Click "Preview support prompt" to see the one-time 50-break support card (previewing does not set `supportNudgeSeen`).
3. Verify the popup footer shows "GitHub Sponsors" and "Patreon" side by side.
4. Launch Firefox with German, Spanish, French, or Brazilian Portuguese locale (or inspect `_locales/*/messages.json`) to verify localized UI strings.
