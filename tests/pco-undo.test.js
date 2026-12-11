// node --test tests/
// Settings → Remove Planning Center token, with Undo: the old token comes back within the Undo window, never after it,
// never over a new token, and is never sent to the page.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs'), os = require('os'), path = require('path');
const { StatusService } = require('../src/server.js');

function call(port, body) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/settings',
      headers: { host: '127.0.0.1:' + port, 'content-type': 'application/json' } }, res => {
      let d = ''; res.on('data', c => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(d) }));
    });
    r.on('error', reject); r.write(JSON.stringify(body)); r.end();
  });
}
function service(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-undo-'));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ page_port: 18950 + Math.floor(Math.random() * 40), pp_port: 1,
    pco_app_id: 'app-123', pco_secret: 'secret-456', ...extra }));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
  return { svc: new StatusService(path.join(dir, 'config.json'), path.join(dir, 'index.html')), file: path.join(dir, 'config.json') };
}

test('Remove token, then Undo: the token is back, on disk too, and the secret never reaches the page', async () => {
  const { svc, file } = service();
  const port = await svc.start();
  try {
    const cleared = await call(port, { clear_pco: true });
    assert.strictEqual(cleared.status, 200);
    assert.strictEqual(svc.cfg.pco_app_id, ''); assert.strictEqual(svc.cfg.pco_secret, '');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).pco_secret, '', 'removed from disk');
    assert.ok(!JSON.stringify(cleared.body).includes('secret-456'));
    const undone = await call(port, { restore_pco: true });
    assert.strictEqual(undone.body.restored, true);
    assert.strictEqual(undone.body.pco_app_id, 'app-123'); assert.strictEqual(undone.body.pco_secret_set, true);
    assert.ok(!JSON.stringify(undone.body).includes('secret-456'), 'the secret stays on the booth Mac');
    assert.strictEqual(svc.cfg.pco_secret, 'secret-456');
    assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).pco_secret, 'secret-456', 'back on disk');
    assert.strictEqual((await call(port, { restore_pco: true })).body.restored, false, 'Undo works once');
  } finally { svc.stop(); }
});

test('Undo after the window, or over a newly entered token, does nothing', () => {
  const { svc } = service();
  const p = {}; svc.clearPco(p); svc.saveConfig(p);
  svc.pcoUndo.until = Date.now() - 1;                   // the window has passed
  const late = {}; assert.strictEqual(svc.restorePco(late), false); svc.saveConfig(late);
  assert.strictEqual(svc.cfg.pco_app_id, '');

  const q = {}; svc.cfg.pco_app_id = 'app-123'; svc.cfg.pco_secret = 'secret-456'; svc.clearPco(q); svc.saveConfig(q);
  svc.saveConfig({ pco_app_id: 'new-app', pco_secret: 'new-secret' });   // a new token saved during the window
  const over = {}; assert.strictEqual(svc.restorePco(over), false); svc.saveConfig(over);
  assert.strictEqual(svc.cfg.pco_app_id, 'new-app'); assert.strictEqual(svc.cfg.pco_secret, 'new-secret');
});

test('Remove with no token saved leaves nothing to undo', () => {
  const { svc } = service({ pco_app_id: '', pco_secret: '' });
  const p = {}; svc.clearPco(p); svc.saveConfig(p);
  assert.strictEqual(svc.pcoUndo, undefined);
  assert.strictEqual(svc.restorePco({}), false);
});
