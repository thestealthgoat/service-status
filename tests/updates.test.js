// node --test tests/
// The 2.2 updater's pure logic (src/shell.js): signed feeds, pending vs active, probation and rollback.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs'), os = require('os'), path = require('path');
const S = require('../src/shell.js');

// throwaway keys, made in memory for the tests only
const pair = () => { const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { pub: publicKey.export({ type: 'spki', format: 'pem' }), priv: privateKey }; };
const K = pair(), OTHER = pair();
const sha = 'a'.repeat(64);
const feedBody = (o = {}) => Buffer.from(JSON.stringify({ format: 3, channel: 'stable', version: '2.2.1', min_shell: '2.2.0', notes: '',
  files: { 'server.js': { url: 'https://example.test/server.js', sha256: sha }, 'index.html': { url: 'https://example.test/index.html', sha256: sha } }, ...o }, null, 2));
const sign = (buf, key = K.priv) => crypto.sign(null, buf, key).toString('base64');

test('verifyFeed: a feed signed with the bundled key is accepted', () => {
  const raw = feedBody();
  assert.strictEqual(S.verifyFeed(raw, sign(raw), K.pub, 'stable').version, '2.2.1');
  assert.strictEqual(S.verifyFeed(raw, sign(raw) + '\n', K.pub, 'stable').version, '2.2.1', 'trailing newline in the .sig file');
});
test('verifyFeed: unsigned, wrongly signed or edited feeds are refused', () => {
  const raw = feedBody();
  assert.throws(() => S.verifyFeed(raw, null, K.pub, 'stable'), /isn’t signed/);
  assert.throws(() => S.verifyFeed(raw, '', K.pub, 'stable'), /isn’t signed/);
  assert.throws(() => S.verifyFeed(raw, sign(raw, OTHER.priv), K.pub, 'stable'), /signature/, 'someone else’s key');
  const edited = Buffer.from(raw.toString().replace(sha, 'b'.repeat(64)));
  assert.throws(() => S.verifyFeed(edited, sign(raw), K.pub, 'stable'), /signature/, 'a checksum changed after signing');
  assert.throws(() => S.verifyFeed(raw, 'not base64 at all!!', K.pub, 'stable'), /signature/);
});
test('verifyFeed: the channel is part of what is signed (no Beta-as-Stable replay)', () => {
  const beta = feedBody({ channel: 'beta' });
  assert.strictEqual(S.verifyFeed(beta, sign(beta), K.pub, 'beta').channel, 'beta');
  assert.throws(() => S.verifyFeed(beta, sign(beta), K.pub, 'stable'), /another channel/);
});
test('verifyFeed: the format, version and both files with checksums are required', () => {
  for (const bad of [{ format: 2 }, { version: 'latest' }, { files: { 'server.js': { url: 'https://x', sha256: sha } } },
    { files: { 'server.js': { url: 'http://x', sha256: sha }, 'index.html': { url: 'https://x', sha256: sha } } }]) {
    const raw = feedBody(bad);
    assert.throws(() => S.verifyFeed(raw, sign(raw), K.pub, 'stable'));
  }
});
test('verifyFeed: without a bundled key (a development copy) the signature is not checked', () => {
  assert.strictEqual(S.verifyFeed(feedBody(), null, null, 'stable').version, '2.2.1');
});
test('checkNotReplayed: an older signed feed than one already seen is refused', () => {
  const f = { version: '2.2.1' };
  assert.doesNotThrow(() => S.checkNotReplayed(f, { seen: {} }, 'stable'));
  assert.doesNotThrow(() => S.checkNotReplayed(f, { seen: { stable: '2.2.1' } }, 'stable'), 'the same one again is fine');
  assert.throws(() => S.checkNotReplayed(f, { seen: { stable: '2.2.3' } }, 'stable'), /older/);
  assert.doesNotThrow(() => S.checkNotReplayed(f, { seen: { beta: '2.2.3' } }, 'stable'), 'per channel');
});

// ---- pending vs active
const ok = () => true;
test('startupPlan: a pending download never runs just because the app restarted (crash, reboot)', () => {
  const p = S.startupPlan({ active: null, pending: '2.2.1' }, '2.2.0', ok, Date.now());
  assert.strictEqual(p.run, null, 'built-in code');
  assert.strictEqual(p.state.pending, '2.2.1', 'still waiting');
  const q = S.startupPlan({ active: '2.2.1', pending: '2.2.2' }, '2.2.0', ok, Date.now());
  assert.strictEqual(q.run, '2.2.1', 'the last good active version');
});
test('beginTrial: installing makes the pending version active, on probation, remembering the last good one', () => {
  let st = S.beginTrial({ active: '2.2.1', pending: '2.2.2' }, 1e12, 'quiet');
  assert.strictEqual(st.active, '2.2.2'); assert.strictEqual(st.previous, '2.2.1'); assert.strictEqual(st.pending, null);
  assert.strictEqual(st.trial.version, '2.2.2');
  const p = S.startupPlan(st, '2.2.0', ok, 1e12 + 1000);
  assert.strictEqual(p.run, '2.2.2'); assert.strictEqual(p.trial, true);
  // a newer one installed while 2.2.2 is still on probation: rolling back goes to 2.2.1, not the untested 2.2.2
  st = S.beginTrial({ ...p.state, pending: '2.2.3' }, 1e12 + 2000, 'manual');
  assert.strictEqual(st.previous, '2.2.1');
});
test('startupPlan: a trial that stopped without quitting (crash, power cut) rolls back to the last good version', () => {
  let st = S.beginTrial({ active: '2.2.1', pending: '2.2.2' }, 1e12, 'quiet');
  st = S.startupPlan(st, '2.2.0', ok, 1e12 + 1000).state;          // first start of 2.2.2...
  const p = S.startupPlan(st, '2.2.0', ok, 1e12 + 60000);          // ...and it's starting again with no clean quit
  assert.strictEqual(p.run, '2.2.1'); assert.strictEqual(p.trial, false);
  assert.deepStrictEqual(p.state.bad, ['2.2.2']);
  assert.strictEqual(p.state.rolled_back.version, '2.2.2'); assert.strictEqual(p.state.rolled_back.to, '2.2.1');
});
test('startupPlan: quitting normally during probation is not a crash', () => {
  let st = S.beginTrial({ active: null, pending: '2.2.1' }, 1e12, 'manual');
  st = S.markCleanExit(S.startupPlan(st, '2.2.0', ok, 1e12 + 1000).state);
  const p = S.startupPlan(st, '2.2.0', ok, 1e12 + 60000);
  assert.strictEqual(p.run, '2.2.1'); assert.strictEqual(p.trial, true); assert.deepStrictEqual(p.state.bad, []);
});
test('rollback with nothing good before it goes to the built-in code, and the bad version is never used again', () => {
  let st = S.beginTrial({ active: null, pending: '2.2.1' }, 1e12, 'quiet');
  st = S.rollbackState(st, 'it showed an error for over a minute', 1e12 + 70000, '2.2.0', ok);
  assert.strictEqual(st.active, null); assert.strictEqual(st.rolled_back.to, '2.2.0');
  assert.match(st.rolled_back.reason, /error/);
  assert.strictEqual(S.startupPlan({ ...st, active: '2.2.1' }, '2.2.0', ok, 1e12).run, null, 'marked bad');
  assert.strictEqual(S.startupPlan({ ...st, pending: '2.2.1' }, '2.2.0', ok, 1e12).state.pending, null, 'not offered again');
});
test('startupPlan: damaged files on the active version fall back; a newer installer’s code wins', () => {
  const p = S.startupPlan({ active: '2.2.2', previous: '2.2.1' }, '2.2.0', v => v !== '2.2.2', Date.now());
  assert.strictEqual(p.run, '2.2.1');
  assert.strictEqual(S.startupPlan({ active: '2.2.1' }, '2.3.0', ok, Date.now()).run, null);
  const t = S.startupPlan(S.beginTrial({ pending: '2.2.1' }, 1e12, 'manual'), '2.2.0', v => v !== '2.2.1', 1e12);
  assert.strictEqual(t.run, null, 'a trial whose files are damaged rolls back'); assert.deepStrictEqual(t.state.bad, ['2.2.1']);
});
test('confirmTrial: after probation the version is simply active', () => {
  const st = S.confirmTrial(S.startupPlan(S.beginTrial({ pending: '2.2.1', rolled_back: { version: '2.2.0' } }, 1e12, 'q'), '2.2.0', ok, 1e12).state);
  assert.strictEqual(st.trial, null); assert.strictEqual(st.rolled_back, null);
  assert.strictEqual(S.startupPlan(st, '2.2.0', ok, 1e12 + 1e6).run, '2.2.1');
});
test('state files: written atomically, checked against their checksums, old versions cleaned up', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-code-'));
  assert.deepStrictEqual(S.readState(root), S.emptyState(), 'no state yet');
  const put = (v, body) => {
    fs.mkdirSync(path.join(root, v)); const files = {};
    for (const f of S.CODE_FILES) { fs.writeFileSync(path.join(root, v, f), body + f); files[f] = S.sha256(Buffer.from(body + f)); }
    fs.writeFileSync(path.join(root, v, 'manifest.json'), JSON.stringify({ version: v, files }));
  };
  put('2.2.1', 'one'); put('2.2.2', 'two'); put('2.2.3', 'three');
  assert.strictEqual(S.versionOk(root, '2.2.1'), true);
  fs.appendFileSync(path.join(root, '2.2.2', 'server.js'), '// changed');
  assert.strictEqual(S.versionOk(root, '2.2.2'), false, 'a changed file');
  assert.strictEqual(S.versionOk(root, '9.9.9'), false, 'missing');
  S.writeState(root, { active: '2.2.1', pending: '2.2.3' });
  assert.strictEqual(S.readState(root).pending, '2.2.3');
  S.cleanVersions(root, S.readState(root));
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['2.2.1', '2.2.3', 'state.json']);
});

// ---- probation
const run = (samples, step = 5000) => {
  let t = S.newHealth(0), r;
  for (let i = 0; i < samples.length; i++) { r = S.healthStep(t, samples[i], (i + 1) * step); t = r.tracker; if (r.verdict !== 'wait') return { ...r, at: (i + 1) * step }; }
  return r;
};
const n = (k, s) => Array.from({ length: k }, () => s);
test('healthStep: 10 quiet minutes with the page rendering = healthy', () => {
  const r = run(n(130, { fatal: false, page: true }));
  assert.strictEqual(r.verdict, 'healthy'); assert.strictEqual(r.at, 600000);
});
test('healthStep: a fatal error for a minute rolls back; a short blip does not', () => {
  const r = run([...n(10, { fatal: false, page: true }), ...n(20, { fatal: true, page: true })]);
  assert.strictEqual(r.verdict, 'rollback'); assert.match(r.reason, /error/);
  const blip = run([...n(10, { fatal: false, page: true }), ...n(6, { fatal: true, page: true }), ...n(120, { fatal: false, page: true })]);
  assert.strictEqual(blip.verdict, 'healthy');
});
test('healthStep: a page that never renders rolls back after 90 s', () => {
  const r = run(n(30, { fatal: false, page: false }));
  assert.strictEqual(r.verdict, 'rollback'); assert.match(r.reason, /page/); assert.strictEqual(r.at, 90000);
});
test('healthStep: no window to check (closed) is judged on the service alone', () => {
  assert.strictEqual(run(n(130, { fatal: false, page: null })).verdict, 'healthy');
});
test('healthStep: still erroring at the 10-minute mark keeps waiting until it clears or passes a minute', () => {
  const r = run([...n(115, { fatal: false, page: true }), ...n(20, { fatal: true, page: true })]);
  assert.strictEqual(r.verdict, 'rollback');
});
