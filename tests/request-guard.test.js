// node --test tests/
// Who may change things: only the booth Mac's own page (its own address, JSON, same Origin). Phones and TVs still read.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs'), os = require('os'), path = require('path');
const { StatusService, isLocalRequest, postProblem, TRACK } = require('../src/server.js');

const req = (addr, headers) => ({ socket: { remoteAddress: addr }, headers });
test('isLocalRequest: this Mac, by its own address', () => {
  assert.strictEqual(isLocalRequest(req('127.0.0.1', { host: '127.0.0.1:8787' })), true);
  assert.strictEqual(isLocalRequest(req('::1', { host: 'localhost:8787' })), true);
  assert.strictEqual(isLocalRequest(req('::ffff:127.0.0.1', { host: '[::1]:8787' })), true);
  assert.strictEqual(isLocalRequest(req('192.168.1.20', { host: '192.168.1.5:8787' })), false, 'a phone');
  assert.strictEqual(isLocalRequest(req('127.0.0.1', { host: 'evil.example:8787' })), false, 'a web page’s name pointed at this Mac');
  assert.strictEqual(isLocalRequest(req('127.0.0.1', {})), false, 'no Host');
});
test('postProblem: JSON only, and from this page', () => {
  const h = (o = {}) => ({ host: '127.0.0.1:8787', 'content-type': 'application/json', ...o });
  assert.strictEqual(postProblem(req('127.0.0.1', h()), true), null);
  assert.strictEqual(postProblem(req('127.0.0.1', h({ 'content-type': 'application/json; charset=utf-8' })), true), null);
  assert.strictEqual(postProblem(req('127.0.0.1', h({ origin: 'http://127.0.0.1:8787' })), true), null);
  assert.match(postProblem(req('127.0.0.1', h({ 'content-type': 'text/plain' })), true), /JSON/);
  assert.match(postProblem(req('127.0.0.1', h({ 'content-type': 'application/x-www-form-urlencoded' })), true), /JSON/);
  assert.match(postProblem(req('127.0.0.1', h({ 'content-type': 'application/jsonp' })), true), /JSON/);
  assert.match(postProblem(req('127.0.0.1', h({ origin: 'http://evil.example' })), true), /page/);
  assert.match(postProblem(req('127.0.0.1', h({ origin: 'null' })), true), /page/);
  assert.match(postProblem(req('192.168.1.20', h()), false), /booth/);
});

// the real server, on a spare port
function call(port, method, p, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { host: '127.0.0.1:' + port, ...headers } }, res => {
      let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}
test('the server: settings, unlock and restart only from the booth page; phones and TVs still read', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ page_port: 18700 + Math.floor(Math.random() * 200), pp_port: 1 }));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
  const svc = new StatusService(path.join(dir, 'config.json'), path.join(dir, 'index.html'));
  let action = null; svc.onUpdateAction = a => { action = a; };
  const port = await svc.start();
  try {
    const json = { 'content-type': 'application/json' };
    assert.strictEqual((await call(port, 'POST', '/api/settings', json, '{"demo":true}')).status, 200);
    assert.strictEqual(svc.cfg.demo, true);
    assert.strictEqual((await call(port, 'POST', '/api/settings', { 'content-type': 'text/plain' }, '{"demo":false}')).status, 403, 'a form post');
    assert.strictEqual((await call(port, 'POST', '/api/settings', { ...json, host: 'evil.example:' + port }, '{"demo":false}')).status, 403, 'DNS rebinding');
    assert.strictEqual((await call(port, 'POST', '/api/settings', { ...json, origin: 'http://evil.example' }, '{"demo":false}')).status, 403, 'another page');
    assert.strictEqual((await call(port, 'GET', '/api/settings', { host: 'evil.example:' + port })).status, 403, 'settings aren’t read by another name either');
    assert.strictEqual(svc.cfg.demo, true, 'none of those changed anything');
    TRACK.unlock = false;
    assert.strictEqual((await call(port, 'POST', '/api/unlock', {})).status, 403, 'unlock needs JSON too');
    assert.strictEqual(TRACK.unlock, false);
    assert.strictEqual((await call(port, 'POST', '/api/unlock', json, '{}')).status, 200);
    assert.strictEqual((await call(port, 'POST', '/api/update', { 'content-type': 'text/plain' }, '{"action":"restart"}')).status, 403);
    await new Promise(r => setTimeout(r, 300)); assert.strictEqual(action, null, 'no restart');
    const st = await call(port, 'GET', '/api/state', { host: 'booth.local:' + port });     // a TV opening the page by name
    assert.strictEqual(st.status, 200);
    const s = JSON.parse(st.body);
    assert.strictEqual(s.can_edit, false, 'not the booth page'); assert.strictEqual(s.update, null);
    assert.strictEqual(typeof s.age_ms, 'number', 'how old the data is, for the Not live notice');
    assert.strictEqual((await call(port, 'GET', '/stage', { host: '192.168.1.5:' + port })).status, 200);
    assert.deepStrictEqual(Object.keys(svc.health()).sort(), ['fatal', 'last_poll']);
  } finally { svc.stop(); }
});
