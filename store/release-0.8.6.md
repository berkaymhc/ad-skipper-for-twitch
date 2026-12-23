# 0.8.6 — AMO gönderim metinleri

## Release notes (Türkçe)
- **Kazanılan süre özeti:** Popup artık kaç reklam arasının atlandığını, kaçının perde çıkmadan geçtiğini ve yaklaşık kaç dakika reklam izlemediğinizi tek bakışta gösteriyor.
- **Reklam sonrası tek seferlik puan isteği:** Oynatıcıda 5. perdesiz reklam atlatmasından sonra "Reklam arası bitti" etiketi bir kez "★ Puan ver" bağlantısı ve kapatma düğmesiyle genişliyor. Yalnızca bir kez gösterilir; perde çıkan reklamlarda sorulmaz. Oynatıcı etiketi kapalıysa aynı istek popup'ta bir kez gösterilir.
- **Kilometre taşı bildirimleri:** 10, 50, 100, 250, 500... reklam arasında kısa bir kutlama: "🎉 10 reklam arası atlandı · yaklaşık 5 dk reklam izlemedin".
- **Devre dışı kanalları yönetme:** Popup'ta devre dışı bıraktığınız kanallar listelenir; listeden tek tıkla "Kaldır" ile yeniden etkinleştirebilirsiniz.
- **İstatistikleri sıfırla:** Gelişmiş bölümünde iki tıklamalı onayla kalıcı istatistikleri sıfırlama.
- **Mobil/dokunmatik iyileştirmeler:** Puan bağlantısı ve kapatma düğmesinin dokunma alanı büyütüldü; dar ekranlarda devre dışı kanal kontrolleri için daha rahat dokunma hedefleri.

## Release notes (English)
- **Time-saved summary in the popup:** See how many ad breaks were skipped, how many passed without a curtain, and roughly how many minutes of ads you avoided.
- **One-time post-ad rating nudge:** After the 5th curtain-free skip, the player's "Ad break over" label once expands with a "★ Rate add-on" link and a dismiss button. It is shown only once and never on breaks where the curtain appeared. If the player label is off, the same prompt appears once in the popup instead.
- **Milestone banners:** At 10, 50, 100, 250, 500... ad breaks a short celebration shows: "🎉 10 ad breaks skipped · about 5 min of ads avoided".
- **Manage disabled channels:** Channels you disabled are listed in the popup and can be re-enabled with a single "Remove" click.
- **Reset stats:** A two-click confirmed "Reset stats" button in Advanced clears the persistent stats.
- **Mobile/touch improvements:** Larger touch targets for the rating link and close button; roomier controls for disabled channels in the popup on narrow screens.

## Notes to reviewer
License: MIT License

Manifest V2, Firefox desktop + Android, v0.8.6 (update of 0.8.5). Source is readable (not minified or obfuscated); no build step. No data collection (data_collection_permissions: none), no remote server of its own, no remote code. Permissions are unchanged. The only new link is the existing AMO reviews page, opened in a new tab only when the user clicks "★ Rate add-on" or "★ Puan ver".

Changes since 0.8.5:
- manifest.json, package.json: bumped version to 0.8.6.
- src/background.js: added persistent `cleanAdBreaks` and `adSeconds` stats; tracks `adHadHide` per channel so a break is marked `clean` only when no curtain was shown; the idle status after an ad break now includes `adId`, `endedAt`, `clean`, `adBreaks`, `cleanAdBreaks` and `adSeconds`; added a `resetStats` runtime message that zeroes the stats and writes them to `savedStats`.
- src/content.js: added the one-time in-player rating nudge (`rateNudgeSeen` in storage.local) after 5 curtain-free skips when the status label is enabled; added milestone banners at 10/50/100/... ad breaks showing skipped count and approximate minutes avoided; the rating banner contains an AMO reviews link and a close button with enlarged touch targets; deduplicates repeated ad-end statuses and ignores stale ones.
- popup/popup.html, popup/popup.css, popup/popup.js, _locales/en/messages.json, _locales/tr/messages.json: added the time-saved summary section; added the expandable disabled-channels list with per-channel Remove buttons; added the two-click "Reset stats" button; added the fallback rating card after 5 ad breaks (one-time, shared `rateNudgeSeen` flag) with a "Preview rating prompt" button visible only when debug logging is enabled; added coarse-pointer touch styles.
- test/content.test.js: added 4 tests covering the one-time rating nudge, no nudge on curtained breaks, milestone banners, duplicate/stale ad-end statuses; fake storage now supports set(). Total 74 tests.
- No new files are included in the build besides the updated popup and locale strings.

Permissions (unchanged from 0.8.5):
- webRequest + webRequestBlocking: intercept and rewrite Twitch HLS playlists, and block ad requests.
- storage: settings, per-channel whitelist, persistent lifetime stats (savedStats), the one-time rating flag (rateNudgeSeen), and a local diagnostic log.
- clipboardWrite: "Copy logs" and copying wallet addresses in the popup.
- *.twitch.tv, *.ttvnw.net, *.live-video.net: Twitch playlists, video CDN and GraphQL (playback tokens).
- *.amazon-adsystem.com, *.media-amazon.com: to block ad requests, only inside Twitch tabs.

How to test:
1. Install the add-on and open a Twitch archive/VOD or live channel page. Open the popup: no value summary is shown while all stats are zero.
2. In the popup, enable Advanced → "Verbose logging (for testing)", then click "Preview rating prompt": a card appears under the status box with "★ Rate add-on" (opens the AMO reviews page in a new tab) and "No thanks" (closes it). Previewing does not set `rateNudgeSeen` and can be repeated.
3. Disable the extension on a live channel with the "Disable on <channel>" checkbox. Reload the popup: a "Disabled channels (1)" section appears; expand it and click "Remove" to re-enable the channel. The list and storage update immediately.
4. With some stats present (e.g. after watching a stream with an ad break), the popup shows "🛡️ N ad breaks skipped" plus how many were skipped without a curtain and the approximate minutes avoided. Click "Reset stats" once (button changes to "Are you sure?") and again within 3 seconds: the summary and stats disappear and `savedStats` is zeroed in storage.
5. Watch a live stream through 5 curtain-free ad breaks with the status label enabled: on the last break's "Ad break over" banner, the "★ Rate add-on" link and close button appear once; the `rateNudgeSeen` storage flag becomes true and it does not appear again. On 10/50/100... ad breaks, a small milestone banner appears.
6. Firefox for Android / narrow window: verify the popup is responsive and the disabled-channel controls and rating card buttons have comfortable touch targets.
