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
</p>

<p align="center">
  <a href="https://addons.mozilla.org/addon/ad-skipper-for-twitch/"><strong>Install from Firefox Add-ons →</strong></a>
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
- **No account, no tracking, no proxy, no server.** Settings and diagnostic logs stay in your browser. The extension only talks to Twitch's own servers.
- **Firefox desktop + Android.** The interface is available in English and Turkish.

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

## Screenshots

| Popup — backup stream active | Popup — advanced diagnostics |
| --- | --- |
| <img src="docs/images/popup.png" width="330" alt="Popup showing a backup stream during an ad break"> | <img src="docs/images/popup-advanced.png" width="330" alt="Popup advanced view with ad-break counters and Copy logs"> |

| No clean backup: muted ad behind a curtain | Private by design |
| --- | --- |
| <img src="docs/images/curtain.png" width="100%" alt="Curtain fallback: the ad is muted and covered while the stream is unavailable"> | <img src="docs/images/privacy.png" width="100%" alt="Privacy: free, no tracking, no data collection, no account, no proxy, Firefox desktop and Android"> |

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
| `storage` | Save settings and a local diagnostic log. |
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
npm test          # unit + integration tests (65 tests)
npm run lint      # Mozilla web-ext lint
npm run build     # writes web-ext-artifacts/ad_skipper_for_twitch-<version>.zip
npm start         # opens a temporary Firefox profile with the extension loaded
```

`npm run build` is the package to upload to AMO. `docs/`, `test/`, `tools/`, `store/` and development files are excluded from the built extension.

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

Ad Skipper for Twitch is free and has no ads or paid features. If it saves you some ad breaks, you can support development at [patreon.com/AdSkipper](https://www.patreon.com/AdSkipper) or with the crypto addresses shown in the popup.

Bug reports are welcome — open an issue with the output of **Advanced → Copy logs**. Please do not paste personal information.

## License

**All rights reserved.** The source is published so users and reviewers can inspect what the extension does. It is not open source under an OSI license, and redistribution or republishing requires permission. Please open an issue before sending a pull request.

---

<p align="center">
  <sub>Not affiliated with Twitch. Twitch is a trademark of Twitch Interactive, Inc.</sub>
</p>
