# Ad Skipper for Twitch

<p align="center">
  <img src="icons/icon.svg" width="88" alt="Ad Skipper for Twitch icon">
</p>

<p align="center">
  <strong>Keep Twitch streams playing through ad breaks.</strong><br>
  A free Firefox extension that switches to an ad-free backup stream of the same channel — or mutes and covers the ad when no clean backup exists.
</p>

<p align="center">
  <a href="https://addons.mozilla.org/addon/ad-skipper-for-twitch/"><img src="https://img.shields.io/amo/v/ad-skipper-for-twitch?label=Firefox%20Add-ons&color=9146FF" alt="Firefox Add-ons version"></a>
  <img src="https://img.shields.io/badge/Firefox-115%2B-FF7139?logo=firefoxbrowser&logoColor=white" alt="Firefox 115+">
  <img src="https://img.shields.io/badge/Firefox%20Android-120%2B-FF7139?logo=firefoxbrowser&logoColor=white" alt="Firefox Android 120+">
  <img src="https://img.shields.io/badge/data%20collection-none-2ea44f" alt="No data collection">
  <img src="https://img.shields.io/badge/license-MIT-2ea44f" alt="MIT License">
</p>

<p align="center">
  <a href="https://addons.mozilla.org/addon/ad-skipper-for-twitch/"><strong>Install from Firefox Add-ons →</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/berkaymhc/ad-skipper-for-twitch/releases/tag/v0.8.3">Demo videos</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/berkaymhc/ad-skipper-for-twitch/issues">Report a bug</a>
</p>

![Same stream, same moment: no add-on on the left, Ad Skipper on the right](docs/images/same-stream.png)

*Same channel, same moment. Left: no add-on, a stitched ad. Right: Ad Skipper, the stream keeps playing.*

## What it does

- **Keeps the live stream playing.** When Twitch stitches an ad into the HLS playlist, the extension finds an ad-free backup stream of the same channel and splices its segments into the player's timeline.
- **Pre-warms backup sessions.** A backup session is opened when you hover a channel link, and the remaining sessions are opened as the stream loads. Ads that would otherwise hit at stream start are often skipped before they begin.
- **Falls back to a curtain.** If every backup still contains the same ad, the extension leaves the ad segments alone (removing them makes the player think the stream ended), mutes the video and covers the player with a dark countdown curtain until the stream returns.
- **Blocks out-of-stream ad requests.** Ads served outside the video playlist (`amazon-adsystem.com`, `media-amazon.com`) are blocked inside Twitch tabs.
- **Shows what you saved.** The popup summarises skipped ad breaks, how many were skipped without a curtain and roughly how many minutes of ads you avoided. Small milestone banners celebrate every 10/50/100… skipped breaks.
- **One-time rating nudge.** After 5 curtain-free skips the status label offers a single “★ Rate add-on” link (with a dismiss button), or the popup shows the same card once if the label is off. Never shown again after it has appeared once.
- **Per-channel control.** Disable the add-on on a channel from the popup, review disabled channels in an expandable list and re-enable any of them with one click. A two-click “Reset stats” button clears the local counters.
- **No account, no tracking, no proxy, no server.** Settings, whitelist, stats and diagnostic logs stay in your browser. The extension only talks to Twitch's own servers.
- **Firefox desktop + Android.** The interface is available in English, Turkish, German, Spanish, French, and Brazilian Portuguese.

## How it works

<img src="docs/images/how-it-works.png" alt="How Ad Skipper for Twitch works: detect the ad, find a clean backup, keep playing, or cover the ad" width="100%">

1. Twitch inserts ad segments into the same HLS playlist as the live stream. There is no separate ad URL to block.
2. The extension intercepts playlist responses with Firefox's `webRequest.filterResponseData` before the player sees them.
3. When ad segments are detected, it requests fresh playback tokens for the same channel from several player types (`site/ps4`, `popout/web`, `site/xbox`, `site/tv`, `site/android`, `frontpage/web`, …), opens them in parallel in the background and keeps the clean ones warm.
4. It splices clean segments into the player's existing timeline. Media sequence numbers stay stable across qualities, and fMP4 `#EXT-X-MAP` initialization data is preserved.
5. If no clean backup exists, the ad is left in the player as-is (dropping the segments would make the player think the stream ended). The extension mutes the video and covers the player with a curtain until the ad is over.
6. When a backup takes over, a few seconds of ad may still sit in the player's buffer. The curtain stays up while Twitch's ad indicator is visible, and the extension seeks past the buffered ad.
7. The player status label and the popup show whether the stream is running from the original source or a backup.

All Twitch-specific tunables — ad markers, player-type lists, timings and limits — live in [`src/config.js`](src/config.js).

## How it compares

If **vaft**, **AdGuard Extra** or **TTV LOL Pro** already works well for you, there is no need to switch — they share the same core idea of replacing stitched ad segments with an ad-free backup stream. The main differences:

- **Network layer instead of Worker patching.** vaft and AdGuard Extra hook into Twitch's page / Web Worker to modify playlist fetches. Ad Skipper uses Firefox's `webRequest.filterResponseData` API to rewrite the HLS playlist before it reaches the player.
- **No setup.** It installs standalone from AMO — no uBlock Origin scriptlet or userscript manager.
- **Pre-warming.** Backup sessions are opened when you hover a channel link and as the stream loads, so some ads are skipped before they begin.
- **Curtain fallback.** If every backup still contains the ad, the ad is muted and covered with a countdown curtain instead of playing through or stalling the player.
- **Firefox for Android.** Works on Firefox for Android 120+, including `m.twitch.tv`, with a responsive popup.

## FAQ

**Does it download a backup stream all the time?**
No. During normal viewing the original stream plays untouched at your chosen quality. In the background the extension only fetches tiny `.m3u8` playlist files (a few KB every ~10 s) to keep backup sessions warm. Backup video segments are used only while an ad is stitched into the stream.

**Does it work on Chrome or Edge?**
No. Chromium does not provide `webRequest.filterResponseData`, which the extension relies on. It is Firefox desktop 115+ and Firefox for Android 120+ only.

**Does it work on Firefox ESR?**
Yes. The minimum is Firefox 115, so ESR 115, ESR 128 and newer releases are supported.

**Why does a curtain sometimes appear instead of an instant skip?**
Pre-roll ads are tied to your IP, so every new backup session can receive the same ad. The curtain keeps the ad muted and covered until a clean source is available or the break ends.

**Was AI used to build it?**
Yes — AI coding assistants were used during development. Every change is tested against real Twitch streams with the automated Firefox test harness and the unit tests in `test/`, and the extension passes Mozilla's AMO review. The source is readable and not minified, so anyone can inspect it.

## Screenshots

| Popup — backup stream active | Popup — advanced diagnostics |
| --- | --- |
| <img src="docs/images/popup.png" width="330" alt="Popup showing a backup stream, time-saved summary and disabled channels list"> | <img src="docs/images/popup-advanced.png" width="330" alt="Popup advanced view with ad-break counters, Reset stats and Copy logs"> |

| One-time rating prompt in the popup | One-time rating nudge on the player |
| --- | --- |
| <img src="docs/images/rating-prompt.png" width="250" alt="One-time rating prompt card in the popup after several ad breaks"> | <img src="docs/images/rating-banner.png" width="440" alt="Player status label with a Rate add-on link after an ad break ends"> |

| No clean backup: muted ad behind a curtain | Private by design |
| --- | --- |
| <img src="docs/images/curtain.png" width="100%" alt="Curtain fallback: the ad is muted and covered while the stream is unavailable"> | <img src="docs/images/privacy.png" width="100%" alt="Privacy: free, no tracking, no data collection, no account, no proxy, Firefox desktop and Android"> |

## Demo videos

Short clips recorded from a real Twitch session, with music. Every video is on the [v0.8.3 release page](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/tag/v0.8.3).

| Video | Length | Downloads |
| --- | ---: | --- |
| Same-stream test: backup stream | 27 s | [16:9 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/05_same_stream_backup_en_16x9.mp4) · [16:9 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/05_same_stream_backup_tr_16x9.mp4) · [9:16 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/05_same_stream_backup_en_9x16.mp4) · [9:16 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/05_same_stream_backup_tr_9x16.mp4) |
| Same-stream test: curtain fallback | 51 s | [16:9 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/06_same_stream_curtain_en_16x9.mp4) · [16:9 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/06_same_stream_curtain_tr_16x9.mp4) · [9:16 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/06_same_stream_curtain_en_9x16.mp4) · [9:16 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/06_same_stream_curtain_tr_9x16.mp4) |
| How it works | 30 s | [9:16 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/04_how_it_works_en.mp4) · [9:16 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/04_how_it_works_tr.mp4) |
| Short clip: backup stream | 12 s | [9:16 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/01_backup_stream_en.mp4) · [9:16 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/01_backup_stream_tr.mp4) |
| Short clip: curtain mode | 12 s | [9:16 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/02_curtain_mode_en.mp4) · [9:16 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/02_curtain_mode_tr.mp4) |
| Short clip: field test | 12 s | [9:16 EN](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/03_field_test_en.mp4) · [9:16 TR](https://github.com/berkaymhc/ad-skipper-for-twitch/releases/download/v0.8.3/03_field_test_tr.mp4) |

*Demo music: "Infected Mushroom Vibes" by Alejandro Magaña (A. M.) via Mixkit (Mixkit Stock Music Free License).*

## Field test

Across **50 channel opens** in December 2026, a clean browser showed **10 visible ads**. With Ad Skipper for Twitch, **11 ad breaks were caught**:

| Result | Count |
| --- | ---: |
| Skipped invisibly via a backup stream | 8 |
| Covered by the curtain | 3 |
| **Visible ads** | **0** |

Results vary by channel, region and Twitch's ad delivery. The extension does not hide the fact that a curtain may appear when Twitch refuses to serve a clean backup.

## Install

### Firefox Add-ons (recommended)

[**Ad Skipper for Twitch on Firefox Add-ons**](https://addons.mozilla.org/addon/ad-skipper-for-twitch/)

Firefox checks AMO for updates automatically (usually within 24 hours), so installed users receive new versions without reinstalling.

### Firefox for Android

Open the AMO link in Firefox for Android 120 or newer and tap **Add to Firefox**. The extension uses the same codebase on desktop and Android.

### From source (temporary)

1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…**.
3. Select `manifest.json` in this repository.

A temporary add-on is removed when Firefox closes. For normal use, install the signed build from AMO.

## Privacy and permissions

**Data collection: none.** No analytics, no telemetry, no account, no remote server of our own. Settings and logs are stored locally with `browser.storage.local`.

| Permission | Why it is needed |
| --- | --- |
| `webRequest`, `webRequestBlocking` | Read and rewrite Twitch HLS playlists; block ad requests. |
| `storage` | Save settings, the per-channel whitelist, persistent stats and a local diagnostic log. |
| `clipboardWrite` | “Copy logs” in the popup and copying wallet addresses in the support section. |
| `*.twitch.tv`, `*.ttvnw.net`, `*.live-video.net` | Fetch playback tokens, master playlists and media playlists from Twitch. |
| `*.amazon-adsystem.com`, `*.media-amazon.com` | Block out-of-stream ad requests inside Twitch tabs. |

The extension never routes your traffic through a proxy or a third-party server. See [`store/privacy-policy.md`](store/privacy-policy.md) for the full policy.

## Limitations

- **Pre-roll ads are tied to the viewer's IP.** While a pre-roll block is active, every new backup session can receive the same ad. The curtain may stay up for roughly 30–35 seconds until a clean source appears. Pre-warming reduces this, but cannot guarantee an instant skip.
- **No clean backup means a curtain.** The ad plays muted behind the curtain; the stream returns when the ad ends.
- **Backup quality can be lower.** Some backup player types only provide 360p, so quality may drop for the duration of the ad.
- **A short stutter can occur** when switching between the original stream and a backup.
- **Twitch changes its delivery regularly.** If a change breaks playback, an extension update may be required.
- **Firefox only.** There is no Chrome, Edge or Safari version. Desktop requires Firefox 115+; Android requires Firefox 120+.
- **Not affiliated with Twitch.** Twitch is a trademark of Twitch Interactive, Inc.

## Development

Requirements: Node.js and npm; Firefox for manual testing. The test harness is Windows-oriented and expects Firefox at its default install path.

```sh
npm install
npm test          # unit + integration tests (74 tests)
npm run lint      # Mozilla web-ext lint
npm run canary    # check live Twitch playback endpoints (GQL token, Usher master, playlist, segment)
npm run build     # writes web-ext-artifacts/ad_skipper_for_twitch-<version>.zip
npm start         # opens a temporary Firefox profile with the extension loaded
```

`npm run build` is the package to upload to AMO. `docs/`, `test/`, `tools/`, `store/` and development files are excluded from the built extension.

The GitHub Actions workflow `.github/workflows/canary.yml` runs the same canary every 6 hours (and on manual dispatch). If a Twitch change breaks tokens, master/media playlists or segment fetching, it opens a `canary`-labelled issue with the report; when the check passes again it comments and closes the issue.

### How it was built and tested

Development was AI-assisted, and every change was verified against real Twitch streams: 74 unit/integration tests (`npm test`), Mozilla `web-ext lint` (0 errors/warnings), and the Selenium/Firefox field-test harness under `tools/harness/` that records the extension log, player state and side-by-side screenshots (see the field test above). The shipped code is plain, unminified JavaScript.

### Project layout

| Path | Purpose |
| --- | --- |
| `src/background.js` | Playlist interception, backup sessions, status reporting, ad-request blocking. |
| `src/m3u8.js` | HLS playlist parsing and serialization. |
| `src/splice.js` | Virtual timeline and segment splicing. |
| `src/score.js` | Backup-source scoring and circuit breaker. |
| `src/twitch.js` | Twitch GraphQL and playback-token helpers. |
| `src/content.js` | In-page status label, curtain and out-of-stream video handling. |
| `src/config.js` | Ad markers, player types, timings and limits. |
| `popup/` | Toolbar popup UI and diagnostics. |
| `_locales/` | English and Turkish strings. |
| `test/` | Node test suite. |
| `tools/harness/` | Selenium/Firefox field-test harness. |
| `tools/canary/` | Live Twitch compatibility canary (run by `.github/workflows/canary.yml`). |
| `tools/disabled/` | Archived experimental modules that are **not** shipped. |
| `store/` | AMO listing text, privacy policy and release notes. |

### Field-test harness

The harness loads the extension into a separate temporary Firefox profile, opens Twitch channels, records the extension log and the real player state, and saves screenshots:

```sh
cd tools/harness
npm install

node run.js --zap 45 --minutes 30 --headless   # hop between popular channels (pre-roll)
node run.js --top 4 --minutes 90 --headless    # watch the top 4 channels for mid-rolls
node run.js --zap 45 --minutes 30 --noext      # same run without the extension
```

Useful flags: `--pool N` (expand the channel pool), `--prewarm SECONDS`, `--hq` (use higher quality; test browsers default to 160p to save bandwidth), `--settings '{"enabled":false}'` (test the disabled state). Output goes to `tools/harness/out/`, which is ignored by git; temporary profiles stay in `tools/harness/tmp/`.

## Experimental proxy (not shipped)

An experimental proxy module is kept in [`tools/disabled/proxy.js`](tools/disabled/proxy.js) for future work. It is **not part of the published extension**: it is not in `manifest.json`, has no popup UI and is not loaded at runtime. The AMO build never uses a proxy or a third-party server.

The idea was to reach Twitch through a country where pre-roll ads are not served, because pre-roll ads are bound to the viewer's IP. It remains disabled until it can be offered without asking users to trust an extra server.

## Support

Ad Skipper for Twitch is free and has no ads or paid features. If it saves you some ad breaks, you can support development via [GitHub Sponsors](https://github.com/sponsors/berkaymhc) (one-time or monthly), [patreon.com/AdSkipper](https://www.patreon.com/AdSkipper), or the crypto addresses shown in the popup.

Bug reports are welcome — open an issue with the output of **Advanced → Copy logs**. Please do not paste personal information.

## License

[MIT](LICENSE) © 2026 Berkay Muhcu. You are free to use, modify and redistribute the code, including commercially, provided the copyright notice and license text are kept.

---

<p align="center">
  <sub>Not affiliated with Twitch. Twitch is a trademark of Twitch Interactive, Inc.</sub>
</p>
