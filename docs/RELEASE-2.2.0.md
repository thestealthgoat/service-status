# Service Status 2.2.0

A new installer (app shell 2.2.0) plus new app code. It fixes what the review council found about updates landing on Sunday morning and message timing.

## What changed

**Updates never land on a service day.**
- A downloaded update now waits. It installs itself only between 3 and 5 AM, never from Saturday 12:00 PM through Sunday 11:59 PM, and never from 6 hours before to 3 hours after any Planning Center service time. (Before, it could install at 3–5 AM on a Sunday whenever the first service was 7 AM or later.)
- Restarting the app, a crash or a reboot keeps the code you were running. Before, a downloaded update went live at the next restart of any kind.
- You can still install right away: **Settings → Install and restart now**, or **Service Status → Check for Updates…**. On a weekend or near a service the dialog says so first.

**Updates are signed.**
- Updates come from a new feed, `update/v3/`, signed with your own Ed25519 key. The app has the public key built in and refuses any feed whose signature doesn't match. The signature covers the list of file checksums, so every downloaded file is still checked.
- The feed names its channel (Beta or Stable) and the app never accepts a feed older than one it has already seen, so an old or wrong-channel feed can't be replayed.
- Someone with push access to the GitHub repo can no longer push code to 2.2 installs without your key.

**Bad updates roll themselves back.**
- For 10 minutes after an install, the new version is on probation. If it doesn't start, if it quits unexpectedly, if it shows an error on every screen for a minute, or if its page doesn't load, the app goes back to the previous good version (or the code built into the app) and never tries that version again.
- Settings shows "Version X was rolled back to Y (why)".

**Message timing.**
- Clicking through the message slides before the service (a tech checking slides at 7:45) is now a check. It no longer sets the message start time or pins the "furthest slide" %. The message clock starts when the service has started.
- With two services, the app moves to the next service once the first has finished (its order reached the end, or its message ended 5+ minutes ago), from 15 minutes before the next one at the earliest and at its start time at the latest. A 9 AM message still going at 10:15 is no longer restarted for a 10:30 service.

**Screens say when they aren't live.**
- If a phone, iPad, TV or `/stage` screen gets no update for 5 seconds, it shows "Not live · last update 0:12 ago". Before, `/stage` and `/tv` froze without a word.

**Only the booth Mac can change things.**
- Settings, restart, demo mode and Unlock are accepted only from the booth Mac's own window: its own address, sent as JSON, from its own page. A web page open in the booth Mac's browser can't change them. Phones and TVs still read everything as before; the Unlock button now shows only on the booth Mac.

**Design: the page now follows the app design standard.**
- Cleaner, flatter look on every screen: no gradients or glows, panels set apart by tone, and the item that's on now marked by one orange bar. Orange now means only "this is the action, the selection or what's on now"; names, section headers and video lengths are plain.
- **Light mode and increased contrast.** Each screen picks its own in **Display → Appearance**: Dark (still the default everywhere, including TVs and `/stage`), Light, or Match this device. A TV can be set from its address: `/tv?theme=light`. If a device has Increase Contrast turned on, the page uses stronger text and edges by itself.
- **Early and late are in words**, not just green and red: order rows say "3:20 behind" or "2:10 early", Vs plan says behind / ahead / on time, and Pace says behind / ahead / on pace.
- **Phones:** the service name wraps to two lines instead of cutting off; ProPresenter and Planning Center are spelled out (with "offline", "error" or "off" when something's wrong) on their own row; Settings is a proper icon, never an emoji.
- **Settings is safer.** Remove token moved to the end of the Planning Center section. Removing it shows "Planning Center token removed · Undo" for 10 seconds, and Undo puts it back. Pressing Escape with unsaved changes asks "Discard your changes to Settings?" instead of throwing them away (Cancel still discards).
- **Keyboard and screen readers:** Display and Settings act as proper dialogs (focus moves in, Tab stays inside, Escape closes, focus goes back to the button you pressed), and the phone tabs say which one is selected and work with the arrow keys.

## Your one-time steps (on your Mac, on a weekday)

1. Get this branch and run the tests: `node --test tests/*.test.js` (all should pass).
2. Make the signing key, once: `node tools/make_feed_key.js`
   - The private key goes to `~/.config/service-status/feed-signing-key.pem`, readable only by you. **Back it up** (for example as a secure note in your password manager). Without it you can't publish updates that installed copies accept; a new key means a new installer for every Mac.
   - The public key goes to `src/feed-public-key.pem`. Commit that file. Never commit the private key (the scripts refuse a key inside the repo, and `.gitignore` excludes `*.pem` except the public key).
3. Build the installer: `tools/build_installer.sh` (as before; it now stops if `src/feed-public-key.pem` is missing).
4. Publish the first signed feed so 2.2 installs have something to check: `python3 tools/publish_update.py 2.2.0 "2.2.0: signed updates, no weekend installs, rollback, message timing" --beta`, then `python3 tools/promote.py`. Commit and push (`update/v3/` and `update/files/2.2.0/`).
5. Try it on a Mac that isn't the booth: install the new installer, open it, then **Check for Updates…**. It should say "You're up to date (2.2.0)". If it says the signature doesn't match, the public key in the installer and your private key don't belong together: stop and fix that before the booth.
6. Install the new installer on the booth Mac **after Sunday** (Monday to Thursday), not before a service. Settings and history carry over. Its first start runs the code built into the installer; it ignores anything the old version had downloaded.

From then on, publish as before (`publish_update.py ... --beta`, then `promote.py`). Both now sign the feed and refuse to run on a Saturday or Sunday (`--weekend-ok` only for an emergency fix).

## Good to know

- **2.1.x installs get none of the update protection until the new installer is on them.** They keep reading the old, unsigned feed (`update/latest.json`, `update/beta.json`). Publishing only to the signed feed (the default now) doesn't touch them.
- **Publishing to the old feed still reaches 2.1.x installs, and they use it from their next restart on any day.** That's `publish_update.py ... --legacy` (or editing `update/latest.json` / `beta.json` by hand). Never do that on a weekend. Once the booth Mac runs 2.2, you can stop using `--legacy`.
- Turn on two-factor sign-in for the GitHub account; repo access still controls what 2.1.x installs run.
- Version numbers only go up. If a version is bad, publish a newer one; an older number is ignored.
- Updates install by themselves only when Planning Center service times are known for that day's plan. A weekday service that isn't in the plan the app has loaded (for example a chapel on another service type) isn't seen; the 3–5 AM window and the weekend block still apply.
- Without Planning Center service times, the app can't tell a pre-service check from the real message, so message timing works as before.
