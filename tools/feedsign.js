#!/usr/bin/env node
// Sign (or check) a Service Status update feed with the Clay & Cable Ed25519 key.
//
//   node tools/feedsign.js sign   update/v3/beta.json     writes update/v3/beta.json.sig
//   node tools/feedsign.js verify update/v3/beta.json     checks it against src/feed-public-key.pem
//
// The private key never lives in this repo. Default: ~/.config/service-status/feed-signing-key.pem
// (set SS_FEED_SIGNING_KEY to use another path). Make it once with  node tools/make_feed_key.js
// Used by tools/publish_update.py and tools/promote.py. Node's built-in crypto only, no packages.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_KEY = path.join(ROOT, 'src', 'feed-public-key.pem');
const defaultKeyPath = () => process.env.SS_FEED_SIGNING_KEY || path.join(os.homedir(), '.config', 'service-status', 'feed-signing-key.pem');

// Is p inside the repo (also through symlinks)? The private key must never be somewhere it could be committed.
function insideRepo(p, root = ROOT) {
  const real = x => { let d = path.resolve(x), rest = []; for (;;) { try { return path.join(fs.realpathSync(d), ...rest); } catch { rest.unshift(path.basename(d)); const up = path.dirname(d); if (up === d) return path.resolve(x); d = up; } } };
  const rel = path.relative(real(root), real(p));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
function loadPrivateKey(keyPath, root = ROOT) {
  if (insideRepo(keyPath, root)) throw new Error(`refusing to use a signing key inside the repo (${keyPath}); keep it in ~/.config/service-status/`);
  if (!fs.existsSync(keyPath)) throw new Error(`no signing key at ${keyPath}. Make one once with:  node tools/make_feed_key.js`);
  const mode = fs.statSync(keyPath).mode & 0o777;
  if (process.platform !== 'win32' && (mode & 0o077)) throw new Error(`${keyPath} can be read by other users (mode ${mode.toString(8)}): run  chmod 600 "${keyPath}"`);
  const key = crypto.createPrivateKey(fs.readFileSync(keyPath));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error(`${keyPath} isn't an Ed25519 key`);
  return key;
}
function checkFeed(buf) {
  let f; try { f = JSON.parse(buf.toString('utf8')); } catch { throw new Error('the feed isn’t valid JSON'); }
  if (f.format !== 3 || !['stable', 'beta'].includes(f.channel) || !/^\d+\.\d+\.\d+$/.test(String(f.version))) throw new Error('not a v3 feed (format 3, channel stable|beta, version x.y.z)');
  for (const n of ['server.js', 'index.html']) if (!f.files || !f.files[n] || !/^[0-9a-f]{64}$/.test(String(f.files[n].sha256))) throw new Error('the feed is missing ' + n);
  return f;
}
// Sign the feed's exact bytes; check the signature against the public key built into the app before writing it.
function signFeed(feedPath, { keyPath = defaultKeyPath(), pubPath = PUBLIC_KEY, root = ROOT } = {}) {
  const buf = fs.readFileSync(feedPath); const f = checkFeed(buf);
  const key = loadPrivateKey(keyPath, root);
  const sig = crypto.sign(null, buf, key);
  if (!fs.existsSync(pubPath)) throw new Error(`no public key at ${pubPath}: run  node tools/make_feed_key.js  first`);
  if (!crypto.verify(null, buf, crypto.createPublicKey(fs.readFileSync(pubPath)), sig))
    throw new Error(`the signing key doesn't match ${path.relative(root, pubPath) || pubPath} (the key built into the app). Wrong key file?`);
  fs.writeFileSync(feedPath + '.sig', sig.toString('base64') + '\n');
  return { version: f.version, channel: f.channel, sig: feedPath + '.sig' };
}
function verifyFeedFile(feedPath, { pubPath = PUBLIC_KEY } = {}) {
  const buf = fs.readFileSync(feedPath); const f = checkFeed(buf);
  const sig = Buffer.from(fs.readFileSync(feedPath + '.sig', 'utf8').trim(), 'base64');
  if (!crypto.verify(null, buf, crypto.createPublicKey(fs.readFileSync(pubPath)), sig)) throw new Error(`${feedPath}: the signature doesn't match the app's public key`);
  return f;
}
const fingerprint = pem => crypto.createHash('sha256').update(crypto.createPublicKey(pem).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);

module.exports = { ROOT, PUBLIC_KEY, defaultKeyPath, insideRepo, loadPrivateKey, checkFeed, signFeed, verifyFeedFile, fingerprint };

if (require.main === module) {
  const [cmd, file] = process.argv.slice(2);
  try {
    if (cmd === 'sign' && file) { const r = signFeed(path.resolve(file)); console.log(`signed ${r.channel} ${r.version} -> ${path.relative(process.cwd(), r.sig)}`); }
    else if (cmd === 'verify' && file) { const f = verifyFeedFile(path.resolve(file)); console.log(`ok: ${f.channel} ${f.version} is signed with the app's key`); }
    else { console.error('usage: node tools/feedsign.js sign|verify <feed.json>'); process.exit(2); }
  } catch (e) { console.error('ERROR: ' + e.message); process.exit(1); }
}
