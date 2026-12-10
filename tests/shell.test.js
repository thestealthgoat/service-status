// node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const { quietToApply, feedUrl, sigUrl, feedFallback, weekendBlock, applyWarning } = require('../src/shell.js');

// Nov 2026: the 15th, 22nd and 29th are Sundays; the 18th is a Wednesday, the 21st a Saturday
const at = (h, m = 0, day = 18) => new Date(2026, 10, day, h, m);

test('quietToApply: only between 3:00 and 5:00 AM (a Wednesday)', () => {
  assert.strictEqual(quietToApply(at(3, 30), []), true);
  assert.strictEqual(quietToApply(at(2, 59), []), false);
  assert.strictEqual(quietToApply(at(5, 0), []), false);
  assert.strictEqual(quietToApply(at(14, 0), []), false);
});
test('quietToApply: never Saturday noon through Sunday night', () => {
  assert.strictEqual(quietToApply(at(3, 30, 15), []), false, 'Sunday 3:30 AM, even with no Planning Center times');
  assert.strictEqual(quietToApply(at(4, 59, 29), []), false, 'Sunday 4:59 AM');
  assert.strictEqual(quietToApply(at(3, 30, 21), []), true, 'Saturday 3:30 AM is before the block');
  assert.strictEqual(quietToApply(at(3, 30, 16), []), true, 'Monday 3:30 AM');
  assert.strictEqual(weekendBlock(at(11, 59, 21)), false, 'Saturday 11:59 AM');
  assert.strictEqual(weekendBlock(at(12, 0, 21)), true, 'Saturday 12:00 PM');
  assert.strictEqual(weekendBlock(at(23, 59, 22)), true, 'Sunday 11:59 PM');
  assert.strictEqual(weekendBlock(at(0, 0, 23)), false, 'Monday midnight');
});
test('quietToApply: not from 6 hours before to 3 hours after any service', () => {
  assert.strictEqual(quietToApply(at(3, 30), [at(9, 0)]), false, 'a 9 AM weekday service is 5.5 h away');
  assert.strictEqual(quietToApply(at(3, 30), [at(9, 31)]), true, '6 h 1 m away');
  assert.strictEqual(quietToApply(at(4, 0), [at(1, 0)]), false, 'a service that started 3 h ago');
  assert.strictEqual(quietToApply(at(4, 1), [at(1, 0)]), true, 'over 3 h after');
  assert.strictEqual(quietToApply(at(3, 30), [at(18, 0, 18)]), true, 'Wednesday 6 PM service');
  assert.strictEqual(quietToApply(at(3, 30), [new Date('nonsense')]), true, 'a bad date is ignored');
});
test('quietToApply: the council case — first service at 7 AM or later no longer lets a Sunday 3–5 AM install through', () => {
  // the old rule only blocked when a service started within 2 h, so 3–5 AM Sunday with a 7, 8 or 9 AM service went through
  for (const h of [7, 8, 9, 10, 11]) assert.strictEqual(quietToApply(at(3, 30, 29), [at(h, 0, 29)]), false, `Sunday, first service ${h} AM`);
  assert.strictEqual(quietToApply(at(3, 30), [at(7, 0)]), false, 'weekday 7 AM chapel: 3.5 h away');
  assert.strictEqual(quietToApply(at(4, 30), [at(11, 0)]), true, 'weekday 11 AM service is 6.5 h away: fine');
  assert.strictEqual(quietToApply(at(4, 30), [at(10, 0)]), false, 'weekday 10 AM service is 5.5 h away');
});
test('applyWarning: says why it would not install by itself now', () => {
  assert.match(applyWarning(at(10, 0, 22), []), /weekend/);
  assert.match(applyWarning(at(10, 0), [at(11, 0)]), /service/);
  assert.strictEqual(applyWarning(at(3, 30), []), null);
});
test('feeds: signed feeds in update/v3 (Stable latest.json, Beta beta.json, falls back to Stable), signature next to each', () => {
  assert.match(feedUrl('stable'), /\/update\/v3\/latest\.json$/);
  assert.match(sigUrl('stable'), /\/update\/v3\/latest\.json\.sig$/);
  assert.strictEqual(feedFallback('stable'), null);
  assert.match(feedUrl('beta'), /\/update\/v3\/beta\.json$/);
  assert.match(sigUrl('beta'), /\/update\/v3\/beta\.json\.sig$/);
  assert.strictEqual(feedFallback('beta'), feedUrl('stable'));
  assert.strictEqual(feedUrl(undefined), feedUrl('stable'), 'no setting = Stable');
});

const fs = require('fs'), os = require('os'), path = require('path');
const { StatusService } = require('../src/server.js');
test('nextServiceStarts: the current plan\'s service times, as dates', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
  const svc = new StatusService(path.join(dir, 'config.json'), '/dev/null');
  assert.deepStrictEqual(svc.nextServiceStarts(), [], 'nothing loaded yet');
  svc.pcoPlan = { times: [{ name: '9AM', starts_at: '2026-11-15T15:00:00Z' }, { name: '11AM', starts_at: '2026-11-15T17:00:00Z' }] };
  assert.deepStrictEqual(svc.nextServiceStarts().map(d => d.toISOString()), ['2026-11-15T15:00:00.000Z', '2026-11-15T17:00:00.000Z']);
});
test('settings: Updates channel and Launch at login are saved and reported (with the shell version)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-'));
  const svc = new StatusService(path.join(dir, 'config.json'), '/dev/null');
  let told = null; svc.onConfigChange = c => { told = c; };
  assert.strictEqual(svc.publicSettings().update_channel, 'stable');
  assert.strictEqual(svc.publicSettings().launch_at_login, true);
  svc.saveConfig({ update_channel: 'beta', launch_at_login: false });
  assert.strictEqual(svc.publicSettings().update_channel, 'beta');
  assert.strictEqual(svc.publicSettings().launch_at_login, false);
  assert.strictEqual(told.update_channel, 'beta', 'the shell hears about the change');
  svc.update = { shell: '2.1.0' };
  assert.strictEqual(svc.publicSettings().shell, '2.1.0');
});
