<p align="center">
  <img src="docs/images/icon.svg" width="112" alt="Service Status icon" />
</p>

<h1 align="center">Service Status</h1>

<p align="center">
  <b>Where are we in the service? Live, on every screen in the building.</b><br/>
  A free Mac app for church production teams that run <b>ProPresenter 7</b>, with optional <b>Planning Center Services</b>.
</p>

<p align="center">
  By <a href="https://clayandcable.com">Clay &amp; Cable</a> · Download and details: <a href="https://clayandcable.com/service-status">clayandcable.com/service-status</a>
</p>

<p align="center">
  <a href="https://github.com/thestealthgoat/service-status/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/thestealthgoat/service-status?label=release&color=2E8C8A"></a>
  <img alt="macOS" src="https://img.shields.io/badge/macOS-Apple%20Silicon%20%2B%20Intel-1B1A19">
  <img alt="ProPresenter 7" src="https://img.shields.io/badge/ProPresenter-7-1B1A19">
  <img alt="Free" src="https://img.shields.io/badge/price-free-C2603A">
</p>

Built at a church in Lafayette, Louisiana, so the booth, the stage and the green room all know where the service is without asking.

## What it shows

- **The message:** which point the pastor is on, % through, a timeline with the points marked, projected finish vs. your message timer.
- **Songs:** which section the band is in (Verse 1, Chorus, Bridge…) from your ProPresenter slide groups, and time vs. planned.
- **Order of service:** follows whatever playlist is open in ProPresenter, matched to the Planning Center plan. Live “vs plan”, projected end, item descriptions (e.g. the lead singer), and it learns how long your items really take. With two services on one plan (9AM / 11AM), it switches to the next one once the first has finished (from 15 minutes before the next one starts, and at its start time at the latest), so a message running long isn't restarted. Clicking through the message slides before the service is treated as a check: it doesn't start the message clock.
- **Pick the plan by hand:** Settings → **Plan to show → Pick one** lets the booth choose the service type, plan and service time from Planning Center instead of matching ProPresenter. Every screen shows a **Manual** tag, and it goes back to Automatic at midnight.
- **Confidence monitor:** the live slide’s words as big as they fit, with the next slide underneath, plus the clock and your timer. It’s a tab on phones and iPads, and a full-screen view at `/stage` for any TV or monitor.
- **Not live warning:** if a screen stops getting updates for 5 seconds (Wi-Fi, the booth Mac asleep, the app closed), it says “Not live · last update 0:12 ago” instead of quietly freezing.
- **Phones, iPads and TVs:** any device on the same network opens the address shown at the bottom of the app: `/mobile` (Now · Full order · Confidence monitor) on phones and iPads, `/tv` for a room screen, `/stage` for the confidence monitor. Each device keeps its own display settings.
- **Easy to read in a dark booth:** checked against WCAG 2.2 AA (contrast, keyboard, 44 px tap targets, Reduce Motion).
- **Read-only:** it never changes anything in ProPresenter or Planning Center.

## Install (Mac)
1. Download **Service Status Installer.pkg** from the [latest release](https://github.com/thestealthgoat/service-status/releases/latest). It's one installer for Intel and Apple Silicon, signed and notarized by Apple, so it opens with no security warning.
2. Open it and follow the steps. The app opens when it's done; its welcome screen asks for ProPresenter's network port and, optionally, a Planning Center Personal Access Token.
3. That's it. It starts with the Mac (Settings → **Launch at login**) and keeps itself up to date.

Already on 2.0 or 2.1? Install 2.2 (on a weekday, not before a service) to get signed updates that never install on the weekend or near a service and roll themselves back if they misbehave; your settings and history carry over.

## Requirements

- A Mac (Apple Silicon or Intel) on the same network as the ProPresenter 7 computer, with ProPresenter's network connection turned on
- Optional: a Planning Center Personal Access Token, for the order of service and planned times
- Any phone, iPad or TV browser on the same network to view it

## Support

- Help and questions: [clayandcable.com/support](https://clayandcable.com/support) or hello@clayandcable.com
- Bugs and ideas: [open an issue](https://github.com/thestealthgoat/service-status/issues)
- Privacy: [clayandcable.com/privacy](https://clayandcable.com/privacy). Service Status only reads from ProPresenter and Planning Center, runs on your Mac and network, and sends Clay & Cable nothing.

## Updates
The app checks this repo every few hours (and from **Service Status → Check for Updates…**). On 2.2:

- **Signed.** Updates come from a feed signed with Clay & Cable's Ed25519 key; the public key is built into the app, and the app refuses a feed whose signature doesn't match. The signed feed lists each file's SHA-256, and every file is checked against it.
- **Never on a service day.** New code downloads in the background and waits. It installs itself only between 3 and 5 AM, never from Saturday noon through Sunday night, and never from 6 hours before to 3 hours after a Planning Center service time. Restarting the app, a crash or a reboot keeps running the code you had; it doesn't pick up the download.
- **You can still choose.** **Settings → Install and restart now** (or **Check for Updates…**) installs it right away.
- **Rolls itself back.** For its first 10 minutes a new version is on probation. If it doesn't start, shows an error for a minute, or its page doesn't load, the app goes back to the version before and never tries that one again. Settings says "Version X was rolled back".

2.1.x installs read the old, unsigned feed and use a download from their next restart; install 2.2 to get the above.

**Settings → Updates:** **Stable** (the default) or **Beta**. Put one booth computer on Beta: new versions reach it first, and everyone else gets them once they're promoted.

## For developers

### Publish an update
Needs Node and `npm install --no-save esbuild` in the repo, for the older-phone step:
- once, on your Mac: `node tools/make_feed_key.js` makes the signing key (private key in `~/.config/service-status/`, never in the repo; public key in `src/feed-public-key.pem`, built into the installer)
- run the tests: `node --test tests/*.test.js`
- Beta first: `python3 tools/publish_update.py <version> "notes" --beta` (writes and signs `update/v3/beta.json`), then commit and push
- when it's proven: `python3 tools/promote.py` (re-signs Beta as Stable), then commit and push
- `python3 tools/publish_update.py <version> "notes"` without `--beta` publishes straight to Stable.
- Both refuse on a Saturday or Sunday (`--weekend-ok` for an emergency). `--legacy` also writes the old unsigned feed for 2.1.x installs, which use it from their next restart on any day.

### Build the installer
Only needed when the app shell changes (`src/main.js`, `src/shell.js`, `src/feed-public-key.pem`, Electron). It refuses to build without `src/feed-public-key.pem`. Run `tools/build_installer.sh <electron version>` on a Mac with:
- `npm install --no-save @electron/packager@20.3.0`
- the Developer ID Application and Developer ID Installer certificates (plus Apple's Developer ID G2 intermediate) in the login keychain
- a notary login saved as keychain profile `service-status` (`xcrun notarytool store-credentials`)

It packages both architectures, signs with the hardened runtime (`installer/entitlements.plist`), notarizes and staples the apps and the installer, and runs Apple's checks. The output is in `dist/<version>/`.

### Layout
- `src/`: the app (Electron shell `main.js` + `shell.js`, status engine `server.js`, page `index.html`)
- `installer/`: welcome and finish pages, artwork, entitlements
- `update/`: the signed update feeds for 2.2+ (`v3/latest.json` Stable, `v3/beta.json` Beta, each with a `.sig`), the old unsigned feeds for 2.1.x (`latest.json`, `beta.json`) and versioned app code
- `tools/`: `publish_update.py` publishes a version (with `compat.js` as its older-browser step); `promote.py` moves Beta to Stable; `feedsign.js` signs a feed; `make_feed_key.js` makes the signing key once; `build_installer.sh` (with `package_app.mjs`) builds the signed installer
- `tests/` — unit tests (`node --test tests/*.test.js`)
- `docs/superpowers/` — design notes and plans for larger changes
