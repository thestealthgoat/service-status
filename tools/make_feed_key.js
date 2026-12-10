#!/usr/bin/env node
// One time, on the owner's Mac: make the Ed25519 key pair that signs Service Status update feeds.
//
//   node tools/make_feed_key.js
//
// Writes the PRIVATE key to ~/.config/service-status/feed-signing-key.pem (or $SS_FEED_SIGNING_KEY), readable only
// by you (chmod 600), and the PUBLIC key to src/feed-public-key.pem, which is built into the app by the next installer.
// Commit src/feed-public-key.pem; never commit or share the private key. Back it up somewhere safe (e.g. your password
// manager): without it you can't publish updates that installed copies accept, and a new key needs a new installer.
// Refuses to replace an existing private key (that would lock out every installed copy) unless you pass --force.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ROOT, PUBLIC_KEY, defaultKeyPath, insideRepo, fingerprint } = require('./feedsign');

function makeKey({ keyPath = defaultKeyPath(), pubPath = PUBLIC_KEY, root = ROOT, force = false } = {}) {
  if (insideRepo(keyPath, root)) throw new Error(`refusing to write the private key inside the repo (${keyPath})`);
  if (fs.existsSync(keyPath) && !force) throw new Error(`a signing key already exists at ${keyPath}. Keep using it. (--force makes a new one; installed copies then reject updates until they get a new installer.)`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' }), pub = publicKey.export({ type: 'spki', format: 'pem' });
  fs.mkdirSync(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  if (force) fs.rmSync(keyPath, { force: true });
  fs.writeFileSync(keyPath, priv, { mode: 0o600, flag: 'wx' });
  fs.chmodSync(keyPath, 0o600);
  fs.writeFileSync(pubPath, pub);
  return { keyPath, pubPath, fingerprint: fingerprint(pub) };
}
module.exports = { makeKey };

if (require.main === module) {
  try {
    const r = makeKey({ force: process.argv.includes('--force') });
    console.log(`Private key: ${r.keyPath} (only you can read it). Back it up somewhere safe; never commit it.`);
    console.log(`Public key:  ${path.relative(process.cwd(), r.pubPath)} (fingerprint ${r.fingerprint}). Commit this file.`);
    console.log('Next: build the installer (tools/build_installer.sh), then publish with tools/publish_update.py.');
  } catch (e) { console.error('ERROR: ' + e.message); process.exit(1); }
}
