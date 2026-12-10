// node --test tests/
// The owner's signing tools (tools/make_feed_key.js, tools/feedsign.js), with a throwaway repo and key folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { makeKey } = require('../tools/make_feed_key.js');
const { signFeed, verifyFeedFile, insideRepo } = require('../tools/feedsign.js');
const { verifyFeed } = require('../src/shell.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ss-key-'));
const setup = () => {
  const repo = tmp(), home = tmp();
  fs.mkdirSync(path.join(repo, 'src')); fs.mkdirSync(path.join(repo, 'update'));
  return { repo, keyPath: path.join(home, '.config', 'service-status', 'feed-signing-key.pem'), pubPath: path.join(repo, 'src', 'feed-public-key.pem') };
};
const feed = (repo, o = {}) => {
  const f = path.join(repo, 'update', 'beta.json');
  fs.writeFileSync(f, JSON.stringify({ format: 3, channel: 'beta', version: '2.2.1', min_shell: '2.2.0', notes: 'x',
    files: { 'server.js': { url: 'https://example.test/s', sha256: 'c'.repeat(64) }, 'index.html': { url: 'https://example.test/i', sha256: 'd'.repeat(64) } }, ...o }, null, 2) + '\n');
  return f;
};

test('make_feed_key: private key outside the repo, only readable by its owner; public key into src/', { skip: process.platform === 'win32' }, () => {
  const { repo, keyPath, pubPath } = setup();
  const r = makeKey({ keyPath, pubPath, root: repo });
  assert.strictEqual(fs.statSync(keyPath).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(pubPath, 'utf8'), /BEGIN PUBLIC KEY/);
  assert.doesNotMatch(fs.readFileSync(pubPath, 'utf8'), /PRIVATE/);
  assert.match(r.fingerprint, /^[0-9a-f]{16}$/);
  assert.throws(() => makeKey({ keyPath, pubPath, root: repo }), /already exists/, 'never replaces the key by accident');
  assert.throws(() => makeKey({ keyPath: path.join(repo, 'key.pem'), pubPath, root: repo }), /inside the repo/);
  assert.strictEqual(fs.existsSync(path.join(repo, 'key.pem')), false);
});
test('feedsign: the signature it writes is what the app checks', () => {
  const { repo, keyPath, pubPath } = setup();
  makeKey({ keyPath, pubPath, root: repo });
  const f = feed(repo);
  signFeed(f, { keyPath, pubPath, root: repo });
  assert.strictEqual(verifyFeedFile(f, { pubPath }).version, '2.2.1');
  const parsed = verifyFeed(fs.readFileSync(f), fs.readFileSync(f + '.sig', 'utf8'), fs.readFileSync(pubPath, 'utf8'), 'beta');
  assert.strictEqual(parsed.version, '2.2.1');
  fs.appendFileSync(f, ' ');
  assert.throws(() => verifyFeedFile(f, { pubPath }), /signature/, 'any change after signing breaks it');
});
test('feedsign: refuses a key inside the repo, a key others can read, or a key that does not match the app', { skip: process.platform === 'win32' }, () => {
  const { repo, keyPath, pubPath } = setup();
  makeKey({ keyPath, pubPath, root: repo });
  const f = feed(repo);
  const inRepo = path.join(repo, 'k.pem'); fs.copyFileSync(keyPath, inRepo); fs.chmodSync(inRepo, 0o600);
  assert.throws(() => signFeed(f, { keyPath: inRepo, pubPath, root: repo }), /inside the repo/);
  fs.chmodSync(keyPath, 0o644);
  assert.throws(() => signFeed(f, { keyPath, pubPath, root: repo }), /chmod 600/);
  fs.chmodSync(keyPath, 0o600);
  const other = setup(); makeKey({ keyPath: other.keyPath, pubPath: other.pubPath, root: other.repo });
  assert.throws(() => signFeed(f, { keyPath: other.keyPath, pubPath, root: repo }), /doesn't match/);
  assert.strictEqual(fs.existsSync(f + '.sig'), false, 'nothing written');
  assert.throws(() => signFeed(feed(repo, { format: 2 }), { keyPath, pubPath, root: repo }), /v3 feed/);
});
test('insideRepo: also through a symlinked folder', { skip: process.platform === 'win32' }, () => {
  const repo = tmp(), out = tmp();
  fs.symlinkSync(repo, path.join(out, 'link'));
  assert.strictEqual(insideRepo(path.join(out, 'link', 'a', 'key.pem'), repo), true);
  assert.strictEqual(insideRepo(path.join(out, 'key.pem'), repo), false);
  assert.strictEqual(insideRepo(repo, repo), true);
});
