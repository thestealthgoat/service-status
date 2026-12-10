// Plain helpers for the app shell (main.js). No Electron here, so they can be unit-tested.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RAW = 'https://raw.githubusercontent.com/thestealthgoat/service-status/main/update/';
const CODE_FILES = ['server.js', 'index.html'];
const H = 3600 * 1000;

// ---------------------------------------------------------------- versions
const parts = v => String(v || '0').split('.').map(n => parseInt(n, 10) || 0);
function newer(a, b) {                 // is version a newer than b?
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

// ---------------------------------------------------------------- feeds
// Signed feeds (2.2+ shells) live in update/v3/: latest.json (Stable) or beta.json (Beta), each with a detached
// Ed25519 signature next to it (latest.json.sig). 2.1.x shells keep reading the old unsigned update/latest.json.
// Beta falls back to Stable while there's no beta.json yet.
const feedUrl = channel => RAW + 'v3/' + (channel === 'beta' ? 'beta.json' : 'latest.json');
const sigUrl = channel => feedUrl(channel) + '.sig';
const feedFallback = channel => (channel === 'beta' ? feedUrl('stable') : null);

// Check a downloaded feed. With a public key bundled (every real build), the signature over the feed's exact bytes
// must verify; the feed lists each file's SHA-256, so the files are covered too. The channel is inside the signed
// body, so a Beta feed can't be served as Stable (or the other way round). Throws with a plain reason; returns the feed.
function verifyFeed(raw, sig, publicKeyPem, channel) {
  raw = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw));
  if (publicKeyPem) {
    if (!sig || !String(sig).trim()) throw new Error('the update feed isn’t signed');
    let ok = false;
    try { ok = crypto.verify(null, raw, crypto.createPublicKey(publicKeyPem), Buffer.from(String(sig).trim(), 'base64')); } catch { ok = false; }
    if (!ok) throw new Error('the update feed’s signature doesn’t match');
  }
  let feed;
  try { feed = JSON.parse(raw.toString('utf8')); } catch { throw new Error('the update feed isn’t valid'); }
  if (!feed || feed.format !== 3) throw new Error('the update feed is in an unknown format');
  if (feed.channel !== (channel === 'beta' ? 'beta' : 'stable')) throw new Error('the update feed is for another channel (' + feed.channel + ')');
  if (!/^\d+\.\d+\.\d+$/.test(String(feed.version))) throw new Error('the update feed has no version');
  for (const f of CODE_FILES) {
    const s = feed.files && feed.files[f];
    if (!s || !/^[0-9a-f]{64}$/.test(String(s.sha256)) || !/^https:\/\//.test(String(s.url))) throw new Error('the update feed is missing ' + f);
  }
  return feed;
}
// Replay guard: never accept a feed older than one this Mac already saw on that channel (an old, validly signed feed
// served again to push a version that was replaced or pulled).
function checkNotReplayed(feed, st, channel) {
  const seen = st && st.seen && st.seen[channel === 'beta' ? 'beta' : 'stable'];
  if (seen && newer(seen, feed.version)) throw new Error(`the update feed (${feed.version}) is older than one already seen (${seen})`);
}

// ---------------------------------------------------------------- when an update may install by itself
// Never on a service day or near a service: not from Saturday 12:00 PM through Sunday 11:59 PM, and not from 6 hours
// before to 3 hours after any Planning Center service time (any day). Otherwise only between 3:00 and 5:00 AM.
const weekendBlock = now => now.getDay() === 0 || (now.getDay() === 6 && now.getHours() >= 12);
function nearService(now, serviceStarts) {
  const n = now.getTime();
  return (serviceStarts || []).some(s => { const t = s instanceof Date ? s.getTime() : new Date(s).getTime(); return !isNaN(t) && n >= t - 6 * H && n <= t + 3 * H; });
}
function quietToApply(now, serviceStarts) {
  const h = now.getHours();
  if (h < 3 || h >= 5) return false;
  return !weekendBlock(now) && !nearService(now, serviceStarts);
}
// For the "Install and restart now" dialog: why it wouldn't install by itself right now (null = nothing special).
function applyWarning(now, serviceStarts) {
  if (nearService(now, serviceStarts)) return 'A service is within 6 hours (or ended less than 3 hours ago).';
  if (weekendBlock(now)) return 'It’s the weekend.';
  return null;
}

// ---------------------------------------------------------------- downloaded code: pending vs active
// state.json in the code folder:
//   active    the downloaded version that runs at every start (null = the code built into the app)
//   previous  the last good version before it (where a rollback goes; else the built-in code)
//   pending   downloaded and checked, waiting to install (quietly overnight, or "Install and restart now")
//   trial     the version just installed, on probation for 10 minutes: { version, how, at, launched, clean_exit }
//   bad       versions that were rolled back; never installed again
//   rolled_back  { version, to, at, reason } for Settings
//   seen      newest feed version seen per channel (replay guard)
const emptyState = () => ({ active: null, previous: null, pending: null, trial: null, bad: [], rolled_back: null, seen: {} });
function normState(st) {
  const s = { ...emptyState(), ...(st && typeof st === 'object' ? st : {}) };
  s.bad = Array.isArray(s.bad) ? s.bad.slice() : [];
  s.seen = s.seen && typeof s.seen === 'object' ? { ...s.seen } : {};
  s.trial = s.trial ? { ...s.trial } : null;
  return s;
}
function readState(root) {
  try { return normState(JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8'))); } catch { return emptyState(); }
}
function writeState(root, st) {
  fs.mkdirSync(root, { recursive: true });
  const f = path.join(root, 'state.json'), tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(normState(st), null, 2));
  fs.renameSync(tmp, f);
}
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
// A version's folder is usable when its files still match the checksums written when it was downloaded.
function versionOk(root, version) {
  if (!version || !/^\d+\.\d+\.\d+$/.test(version)) return false;
  const dir = path.join(root, version);
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    return m.version === version && CODE_FILES.every(f => m.files && m.files[f] && sha256(fs.readFileSync(path.join(dir, f))) === m.files[f]);
  } catch { return false; }
}
// Remove downloaded versions nothing points at any more.
function cleanVersions(root, st) {
  const keep = new Set([st.active, st.previous, st.pending, st.trial && st.trial.version].filter(Boolean));
  let names = [];
  try { names = fs.readdirSync(root); } catch { return; }
  for (const n of names) if (/^\d+\.\d+\.\d+(\.part)?$/.test(n) && !keep.has(n)) { try { fs.rmSync(path.join(root, n), { recursive: true, force: true }); } catch {} }
}

// Where a rollback goes: the previous good version if it's still there, else the built-in code (null).
function rollbackTarget(st, bundled, ok) {
  const p = st.previous;
  return p && !st.bad.includes(p) && newer(p, bundled) && ok(p) ? p : null;
}
function rollbackState(st, reason, now, bundled, ok) {
  st = normState(st);
  const v = st.trial ? st.trial.version : st.active;
  const to = rollbackTarget(st, bundled, ok);
  if (v && !st.bad.includes(v)) st.bad.push(v);
  st.rolled_back = { version: v, to: to || bundled, at: new Date(now).toISOString(), reason };
  st.active = to; st.previous = null; st.trial = null;
  if (st.pending === v) st.pending = null;
  return st;
}
// At every start: which code to run. A pending download never runs just because the app restarted (a crash or a
// reboot on Sunday keeps the last good code); only an install (beginTrial) makes it active.
function startupPlan(st, bundled, ok, now) {
  st = normState(st);
  if (st.trial && st.trial.version !== st.active) st.trial = null;
  if (st.active && !newer(st.active, bundled)) { st.active = null; st.previous = null; st.trial = null; }   // a newer installer's code wins
  if (st.trial) {
    if (st.trial.launched && !st.trial.clean_exit) st = rollbackState(st, 'it stopped unexpectedly while it was being tried', now, bundled, ok);
    else if (!ok(st.active)) st = rollbackState(st, 'its files were missing or damaged', now, bundled, ok);
    else {
      st.trial.launched = (st.trial.launched || 0) + 1; st.trial.clean_exit = false; st.trial.started = new Date(now).toISOString();
      return { run: st.active, trial: true, state: st };
    }
  }
  if (st.active && st.bad.includes(st.active)) st.active = null;
  if (st.active && !ok(st.active)) st.active = rollbackTarget(st, bundled, ok);
  if (st.pending && (st.bad.includes(st.pending) || !newer(st.pending, st.active || bundled) || !ok(st.pending))) st.pending = null;
  return { run: st.active, trial: false, state: st };
}
// Install the pending version: it becomes active (on probation) from the next start.
function beginTrial(st, now, how) {
  st = normState(st);
  if (!st.pending) return st;
  const good = st.trial ? st.previous : st.active;     // the last version that passed its probation
  st.previous = good; st.active = st.pending; st.pending = null;
  st.trial = { version: st.active, how: how || 'manual', at: new Date(now).toISOString(), launched: 0, clean_exit: false };
  return st;
}
function confirmTrial(st) { st = normState(st); st.trial = null; st.rolled_back = null; return st; }
function markCleanExit(st) { st = normState(st); if (st.trial) st.trial.clean_exit = true; return st; }

// ---------------------------------------------------------------- probation after an install
// Sampled every few seconds for the first 10 minutes. Roll back when the service reports a fatal error for 60 s in
// a row, or when the page never renders within 90 s. sample = { fatal: bool, page: true | false | null (no window) }.
const PROBATION = { window: 10 * 60 * 1000, fatalFor: 60 * 1000, pageBy: 90 * 1000 };
const newHealth = now => ({ started: now, fatalSince: null, pageOk: false, pageSeen: false });
function healthStep(t, sample, now, o = PROBATION) {
  t = { ...t };
  if (sample.fatal) { if (t.fatalSince === null) t.fatalSince = now; }
  else t.fatalSince = null;
  if (t.fatalSince !== null && now - t.fatalSince >= o.fatalFor) return { tracker: t, verdict: 'rollback', reason: 'it showed an error for over a minute' };
  if (sample.page === true) t.pageOk = true;
  if (sample.page !== null && sample.page !== undefined) t.pageSeen = true;
  if (!t.pageOk && sample.page === false && now - t.started >= o.pageBy) return { tracker: t, verdict: 'rollback', reason: 'its page didn’t load' };
  if (now - t.started >= o.window && t.fatalSince === null && (t.pageOk || !t.pageSeen)) return { tracker: t, verdict: 'healthy' };
  return { tracker: t, verdict: 'wait' };
}

module.exports = { CODE_FILES, newer, feedUrl, sigUrl, feedFallback, verifyFeed, checkNotReplayed, weekendBlock, nearService, quietToApply,
  applyWarning, emptyState, normState, readState, writeState, sha256, versionOk, cleanVersions, rollbackTarget, rollbackState, startupPlan,
  beginTrial, confirmTrial, markCleanExit, PROBATION, newHealth, healthStep };
