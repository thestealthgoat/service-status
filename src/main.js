// Service Status — Electron shell. Starts the status service and shows the page in a window.
// Also the updater: new app code (server.js + index.html) is downloaded from the public GitHub repo, from a feed
// signed with the Clay & Cable Ed25519 key (public key in feed-public-key.pem, built into this app), checked against
// the SHA-256 the signed feed lists, and kept in the app's support folder. The app bundle itself is never modified,
// so its signature stays valid.
//
// A download is only *pending*. It becomes the running code only when it's installed: by itself between 3 and 5 AM
// on a quiet night (never Saturday noon through Sunday, never within 6 h before / 3 h after a service), or when the
// person chooses "Install and restart now". A crash or reboot keeps running the last good code. After an install the
// new code is on probation for 10 minutes and rolls back by itself if it doesn't start, shows a fatal error for a
// minute, or its page doesn't load. The pure logic for all of this is in shell.js (unit-tested).
'use strict';
const { app, BrowserWindow, dialog, powerSaveBlocker, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const S = require('./shell');

const RELEASES = 'https://github.com/thestealthgoat/service-status/releases';
const QUIET = process.argv.includes('--quiet');      // restarted overnight to apply an update: don't come to the front
const BUNDLED = app.getVersion();
const PUBLIC_KEY = (() => { try { return fs.readFileSync(path.join(__dirname, 'feed-public-key.pem'), 'utf8'); } catch { return null; } })();

let service = null, win = null, port = null, probation = null;
const update = { shell: BUNDLED, running: BUNDLED, status: 'idle', latest: null, ready: null, error: null, checked: null, notes: null, channel: 'stable',
  rolled_back: null, on_probation: false };

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// ---------------------------------------------------------------- code folder + state
// code/v3/ is separate from the 2.1 shell's code/ folder: only code from the signed feed is ever run from here.
const codeRoot = () => path.join(app.getPath('userData'), 'code', 'v3');
const loadState = () => S.readState(codeRoot());
const saveState = st => { try { S.writeState(codeRoot(), st); } catch (e) { console.error('update state', e); } return st; };
const okDir = v => S.versionOk(codeRoot(), v);
const codeFor = v => (v ? { dir: path.join(codeRoot(), v), version: v } : { dir: __dirname, version: BUNDLED });

// ---------------------------------------------------------------- updater
async function getBuf(url) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}
const serviceStarts = () => { try { return typeof service.nextServiceStarts === 'function' ? service.nextServiceStarts() : []; } catch { return []; } };
async function checkForUpdate(manual) {
  if (update.status === 'checking' || update.status === 'downloading') return;
  update.status = 'checking'; update.error = null;
  update.channel = (service && service.cfg && service.cfg.update_channel) === 'beta' ? 'beta' : 'stable';
  try {
    if (!PUBLIC_KEY && app.isPackaged) throw new Error('this copy has no update key; install the latest installer');
    let channel = update.channel, raw;
    try { raw = await getBuf(S.feedUrl(channel) + '?t=' + Date.now()); }
    catch (e) { if (channel !== 'beta' || !/HTTP 404/.test(e.message)) throw e; channel = 'stable'; raw = await getBuf(S.feedUrl(channel) + '?t=' + Date.now()); }   // no beta.json yet
    let sig = null;
    try { sig = (await getBuf(S.sigUrl(channel) + '?t=' + Date.now())).toString('utf8'); } catch (e) { if (PUBLIC_KEY) throw new Error('couldn’t get the update feed’s signature (' + e.message + ')'); }
    const feed = S.verifyFeed(raw, sig, PUBLIC_KEY, channel);
    let st = loadState();
    S.checkNotReplayed(feed, st, channel);
    if (!st.seen[channel] || S.newer(feed.version, st.seen[channel])) { st.seen[channel] = feed.version; saveState(st); }
    update.latest = feed.version; update.notes = feed.notes || null; update.checked = new Date().toISOString();
    if (st.bad.includes(feed.version) || !S.newer(feed.version, update.running) || (st.pending && !S.newer(feed.version, st.pending))) {
      update.status = st.pending ? 'ready' : 'current';     // nothing new (a rolled-back version is never downloaded again)
    } else if (feed.min_shell && S.newer(feed.min_shell, update.shell)) {
      update.status = 'reinstall';      // this update needs a new installer (e.g. a new Electron)
    } else {
      update.status = 'downloading';
      const dir = path.join(codeRoot(), feed.version), tmp = dir + '.part', files = {};
      fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
      for (const f of S.CODE_FILES) {
        const spec = feed.files[f], buf = await getBuf(spec.url), sum = S.sha256(buf);
        if (sum !== spec.sha256) throw new Error(f + ' failed its checksum');
        fs.writeFileSync(path.join(tmp, f), buf); files[f] = sum;
      }
      try { fs.copyFileSync(path.join(__dirname, 'icon.png'), path.join(tmp, 'icon.png')); } catch {}
      fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify({ version: feed.version, channel, files, at: new Date().toISOString() }));
      fs.rmSync(dir, { recursive: true, force: true }); fs.renameSync(tmp, dir);
      st = loadState(); st.pending = feed.version; saveState(st); S.cleanVersions(codeRoot(), st);
      update.ready = feed.version; update.status = 'ready';
    }
  } catch (e) {
    update.status = 'error'; update.error = e.message;
  }
  if (manual) {
    const warn = S.applyWarning(new Date(), serviceStarts());
    const msg = { current: `You're up to date (${update.running}).`,
      ready: `Version ${update.ready} is downloaded. It installs by itself on a quiet weeknight (3–5 AM, never on the weekend or near a service).` +
        (warn ? `\n\n${warn} Installing now restarts Service Status, and every screen pauses for a few seconds.` : ''),
      reinstall: `Version ${update.latest} needs the new installer.`, error: `Couldn't check for updates: ${update.error}` }[update.status];
    if (msg) {
      const btns = update.status === 'ready' ? ['Install and restart now', 'Later'] : update.status === 'reinstall' ? ['Get installer', 'Later'] : ['OK'];
      const r = await dialog.showMessageBox(win, { message: 'Service Status', detail: msg, buttons: btns, defaultId: btns.length - 1, cancelId: btns.length - 1 });
      if (update.status === 'ready' && r.response === 0) installNow('manual');
      if (update.status === 'reinstall' && r.response === 0) shell.openExternal(RELEASES);
    }
  }
}
// Install the pending version and restart into it (it's on probation for its first 10 minutes).
function installNow(how) {
  const st = loadState();
  if (!st.pending || !okDir(st.pending)) { update.ready = null; update.status = 'idle'; return checkForUpdate(false); }
  saveState(S.beginTrial(st, Date.now(), how));
  relaunch(how === 'quiet');
}
// Restart. A deliberate quit isn't a crash, so mark it for the probation check (app.exit skips before-quit).
function relaunch(quiet) {
  saveState(S.markCleanExit(loadState()));
  const args = process.argv.slice(1).filter(a => a !== '--quiet');
  app.relaunch({ args: quiet ? [...args, '--quiet'] : args });
  app.exit(0);
}
function rollBack(reason) {
  saveState(S.rollbackState(loadState(), reason, Date.now(), BUNDLED, okDir));
  relaunch(true);
}
function applyLoginItem(cfg) {     // start with the Mac (Settings → Launch at login, on unless switched off)
  try { app.setLoginItemSettings({ openAtLogin: !cfg || cfg.launch_at_login !== false }); } catch (e) { console.error('login item', e); }
}

// ---------------------------------------------------------------- probation (first 10 minutes after an install)
function serviceFatal(startedAt) {
  try {
    const h = typeof service.health === 'function' ? service.health() : { fatal: !!(service.state && service.state.fatal), last_poll: Date.now() };
    return !!h.fatal || Date.now() - (h.last_poll || startedAt) > 30000;      // a poll loop that stopped counts too
  } catch { return true; }
}
async function pageRendered() {      // the page sets window.__ssRendered after each successful update (index.html tick)
  if (!win || win.isDestroyed()) return null;
  try {
    const v = await Promise.race([win.webContents.executeJavaScript('window.__ssRendered || 0', false), new Promise(r => setTimeout(() => r(-1), 3000))]);
    return typeof v === 'number' && v > 0;
  } catch { return false; }
}
function startProbation() {
  update.on_probation = true;
  let t = S.newHealth(Date.now());
  const started = Date.now();
  probation = setInterval(async () => {
    const r = S.healthStep(t, { fatal: serviceFatal(started), page: await pageRendered() }, Date.now()); t = r.tracker;
    if (r.verdict === 'healthy') { clearInterval(probation); probation = null; update.on_probation = false; update.rolled_back = null; saveState(S.confirmTrial(loadState())); }
    else if (r.verdict === 'rollback') { clearInterval(probation); probation = null; rollBack(r.reason); }
  }, 5000);
}

// ---------------------------------------------------------------- window
function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 860, minWidth: 380, minHeight: 500,
    title: 'Service Status', backgroundColor: '#0e0f12', show: !QUIET,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  if (QUIET) win.once('ready-to-show', () => win.showInactive());   // back on screen, but ProPresenter keeps the focus
  win.loadURL(`http://127.0.0.1:${port}/`);
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('context-menu', (_e, p) => {
    if (p.isEditable) Menu.buildFromTemplate([{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' }, { role: 'selectAll' }]).popup();
  });
  win.on('closed', () => { win = null; });
}

app.whenReady().then(async () => {
  if (!gotLock) return;                                      // another copy is already running
  const cfgPath = path.join(app.getPath('userData'), 'config.json');
  // which code to run: the active version (never a pending download), else the code built into the app
  const plan = S.startupPlan(loadState(), BUNDLED, okDir, Date.now());
  let st = saveState(plan.state), onTrial = plan.trial, code = codeFor(plan.run), StatusService;
  for (;;) {
    try { ({ StatusService } = require(path.join(code.dir, 'server.js'))); break; }
    catch (e) {
      if (code.dir === __dirname) throw e;
      st = saveState(S.rollbackState(loadState(), 'its code didn’t load', Date.now(), BUNDLED, okDir));
      onTrial = false; code = codeFor(st.active);
    }
  }
  S.cleanVersions(codeRoot(), st);
  update.running = code.version; update.rolled_back = st.rolled_back;
  if (st.pending) { update.ready = st.pending; update.status = 'ready'; }
  service = new StatusService(cfgPath, path.join(code.dir, 'index.html'));
  service.update = update;                                   // shown in Settings
  service.onUpdateAction = a => {
    if (a === 'restart') { if (loadState().pending) installNow('manual'); else relaunch(false); }    // Settings: Install and restart now
    else if (a === 'check') checkForUpdate(false);
    else if (a === 'installer') shell.openExternal(RELEASES);
  };
  service.onConfigChange = cfg => { applyLoginItem(cfg); if (cfg.update_channel !== update.channel) checkForUpdate(false); };
  applyLoginItem(service.cfg);
  try {
    port = await service.start();
  } catch (e) {
    if (code.dir !== __dirname) { rollBack('it couldn’t start the status page'); return; }
    dialog.showErrorBox('Service Status', `Couldn't start the status page (${e.code || e.message}).`);
    app.quit();
    return;
  }
  powerSaveBlocker.start('prevent-app-suspension');   // keep serving phones while the window is in the background
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [
      { role: 'about' },
      { label: 'Check for Updates…', click: () => checkForUpdate(true) },
      { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
    { role: 'editMenu' }, { role: 'windowMenu' }]));
  createWindow();
  if (onTrial) startProbation();
  app.on('activate', () => { if (!win) createWindow(); });
  // check shortly after launch, then every 6 hours; updates download quietly and wait. They install by themselves
  // only on a quiet night (see shell.js quietToApply), with a restart that stays in the background.
  setTimeout(() => checkForUpdate(false), 15000);
  setInterval(() => checkForUpdate(false), 6 * 3600 * 1000);
  setInterval(() => {
    if (!probation && update.status !== 'downloading' && S.quietToApply(new Date(), serviceStarts()) && loadState().pending) installNow('quiet');
  }, 10 * 60 * 1000);
});

// Closing the window keeps the app (and the phone page) running; Cmd+Q quits.
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => { if (gotLock) saveState(S.markCleanExit(loadState())); if (service) service.stop(); });
