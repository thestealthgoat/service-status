// node --test tests/
// Message timing around the service: a pre-service click-through of the message deck (a tech checking slides at 7:45)
// must not start the message clock or pin the furthest slide, and the switch to the next service must not restart a
// message that's still running. Driven end to end through buildState with a fake clock.
const test = require('node:test');
const assert = require('node:assert');
const { buildState, serviceStart, RunStore, TRACK } = require('../src/server.js');

const at = (h, m, s = 0) => new Date(2026, 10, 29, h, m, s).getTime();
const PLAN = [
  ['header', 'Pre-Service', 0, 'during'], ['item', 'Auditorium Doors Open', 0, 'pre'], ['item', 'Pre-Roll', 210, 'pre'],
  ['header', 'Worship Set', 0, 'during'], ['song', 'Praise', 296, 'during'], ['song', 'Forever', 406, 'during'],
  ['item', 'Close Worship: Tandi Begnaud', 240, 'during'], ['item', 'Church News', 145, 'during'],
  ['header', 'Message', 0, 'during'], ['item', 'Message: P. Regan Miller', 2400, 'during'],
  ['header', 'Next Steps & Closing', 0, 'during'], ['item', 'Next Steps & Reminders: Tandi Begnaud', 120, 'during'],
];
const pcoWith = times => ({
  items: PLAN.map(([type, title, length, position], i) => ({ id: 'i' + i, type, title, length, position })),
  times: times.map(t => ({ starts_at: new Date(t).toISOString() })),
});
const PL = ['Auditorium Doors Open', 'Pre-Roll', 'Praise', 'Forever', 'Close Worship', 'Church News', 'Message - P. Regan Miller', 'Next Steps & Reminders'];
const SLIDES = Array.from({ length: 24 }, (_, i) => ({ label: i === 3 ? 'Point 1' : i === 10 ? 'Point 2' : i === 17 ? 'Point 3' : '', text: 'Slide ' + i }));
const pp = (name, slide = 0) => {
  const msg = /^Message/.test(name);
  return { ok: true,
    playlist: { items: PL.map((n, i) => ({ id: { uuid: 'p' + i, name: n }, type: 'presentation' })) },
    active_playlist: { presentation: { item: { uuid: 'p' + PL.indexOf(name), name }, playlist: { name: 'Sunday' } } },
    slide_index: { presentation_index: { presentation_id: { uuid: msg ? 'msgdeck' : 'deck' + PL.indexOf(name), name }, index: msg ? slide : 0 } },
    presentation: msg ? { presentation: { groups: [{ name: '', slides: SLIDES }] } } : null };
};

// steps: [time, playlist item, slide (message deck), poll every n ms]; returns the state seen at each poll
function play(pco, steps, until) {
  const realNow = Date.now, store = new RunStore(null), seen = {};
  Object.assign(TRACK, { svcKey: null, unlock: false, msgUuid: null, msgStarted: null, msgStarts: {}, msgFar: {}, msgPct: {}, svcDone: {}, msgLast: {} });
  try {
    for (let k = 0; k < steps.length; k++) {
      const [t0, name, slide, every = 2000] = steps[k], t1 = k + 1 < steps.length ? steps[k + 1][0] : until;
      for (let t = t0; t < t1; t += every) { Date.now = () => t; seen[t] = buildState({ demo: false }, pp(name, slide), pco, store); }
    }
  } finally { Date.now = realNow; }
  return seen;
}
// the message deck one slide every 30 s from t, n slides
const flips = (t, from, n, every = 30000) => Array.from({ length: n }, (_, i) => [t + i * every, 'Message - P. Regan Miller', from + i]);

test('a 7:45 click-through of the message deck is a check: no clock, no pinned slide', () => {
  const pco = pcoWith([at(9, 0)]);
  const s = play(pco, [
    ...flips(at(7, 45), 0, 13, 4000),                                   // the tech clicks slides 0-12 in under a minute
    [at(7, 46), 'Auditorium Doors Open', 0, 10000],
    ...flips(at(9, 35), 0, 5),                                          // the real message: slide 0 at 9:35, one every 30 s
  ], at(9, 37, 40));
  const pre = s[at(7, 45, 30)].message;
  assert.strictEqual(pre.check, true, 'before the service the message deck is a check');
  assert.strictEqual(pre.elapsed, null, 'no message clock during the check');
  assert.strictEqual(s[at(8, 0)].message_pct, null, 'the check did not leave a message % on screen');
  const live = s[at(9, 37, 30)].message;
  assert.strictEqual(live.check, false);
  assert.strictEqual(live.elapsed, '2:30', 'counted from 9:35, not 7:45');
  assert.strictEqual(live.index, 4, 'the furthest slide is the live one, not slide 12 from the check');
  assert.strictEqual(s[at(9, 37, 30)].message_pct, live.pct);
});

test('the next service does not take over while the earlier message is still running', () => {
  const pco = pcoWith([at(9, 0), at(10, 30)]);
  const s = play(pco, [...flips(at(9, 35), 0, 23, 2 * 60000)], at(10, 32));   // a long message: still going at 10:20
  assert.strictEqual(s[at(10, 16)].service, '9AM', '10:16: still the 9 AM service');
  assert.strictEqual(s[at(10, 16)].message.elapsed, '41:00', 'the message clock was not restarted at 10:15');
  assert.strictEqual(s[at(10, 30, 2)].service, '10AM', 'at the next service’s start time at the latest');
});

test('once the earlier message has ended, the next service takes over 15 minutes before it starts', () => {
  const pco = pcoWith([at(9, 0), at(10, 30)]);
  const s = play(pco, [...flips(at(9, 35), 0, 23, 60000), [at(9, 58), 'Next Steps & Reminders', 0, 5000]], at(10, 25));
  assert.strictEqual(s[at(10, 14, 55)].service, '9AM', 'not before 10:15');
  assert.strictEqual(s[at(10, 15)].service, '10AM', 'message ended at 9:58: 10:30 takes over at 10:15');
  assert.strictEqual(s[at(10, 15)].message, null);
});

test('the next service’s message also starts fresh at its own start time', () => {
  const pco = pcoWith([at(9, 0), at(10, 30)]);
  const s = play(pco, [
    ...flips(at(9, 35), 0, 23, 60000), [at(9, 58), 'Next Steps & Reminders', 0, 5000],
    ...flips(at(10, 20), 0, 8, 2000),                                   // 10:20: checking the deck again for 10:30
    [at(10, 21), 'Praise', 0, 5000], ...flips(at(11, 5), 0, 3),
  ], at(11, 6, 10));
  assert.strictEqual(s[at(10, 20, 10)].message.check, true);
  assert.strictEqual(s[at(11, 6)].service, '10AM');
  assert.strictEqual(s[at(11, 6)].message.elapsed, '1:00');
  assert.strictEqual(s[at(11, 6)].message.index, 2);
});

test('serviceStart: before the first service, between services, and the fallback', () => {
  const pco = pcoWith([at(9, 0), at(10, 30)]), no = () => false, yes = () => true;
  const name = t => serviceStart(pco, t, no)[1];
  assert.strictEqual(name(at(7, 45)), '9AM', 'before the first service: the first one');
  assert.strictEqual(name(at(10, 20)), '9AM', '10 min before the next one, earlier not finished');
  assert.strictEqual(serviceStart(pco, at(10, 20), yes)[1], '10AM', 'earlier finished: switch');
  assert.strictEqual(serviceStart(pco, at(10, 10), yes)[1], '9AM', 'never more than 15 min early');
  assert.strictEqual(name(at(10, 30)), '10AM', 'at its start time at the latest');
  assert.deepStrictEqual(serviceStart({ times: [] }, at(9, 0)), [null, null]);
  assert.deepStrictEqual(serviceStart(null, at(9, 0)), [null, null]);
});
