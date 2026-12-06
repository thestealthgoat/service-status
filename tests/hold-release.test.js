// node --test tests/
// "Furthest point wins" for the order of service, driven end to end through buildState with a fake clock.
// Based on Nov 29, 2026 (9AM): someone opened Close Worship at 8:49:30 and the app held it until 9:20.
const test = require('node:test');
const assert = require('node:assert');
const { buildState, RunStore, TRACK, backMoveAllowed } = require('../src/server.js');

const START = new Date(2026, 10, 29, 9, 0, 0).getTime();
const at = (h, m, s = 0) => new Date(2026, 10, 29, h, m, s).getTime();
const PLAN = [
  ['header', 'Pre-Service', 0, 'during'], ['item', 'Auditorium Doors Open', 0, 'pre'], ['item', 'Pre-Service Announcement Slides', 1200, 'pre'],
  ['item', 'Pre-Roll', 210, 'pre'], ['header', 'Welcome', 0, 'during'], ['item', 'Open Service: Jordan M.', 15, 'during'],
  ['header', 'Worship Set', 0, 'during'], ['song', 'Praise', 296, 'during'], ['song', 'Forever', 406, 'during'],
  ['song', 'All Hail King Jesus', 327, 'during'], ['header', 'Close Worship/Transition', 0, 'during'],
  ['item', 'Close Worship: Tandi Begnaud', 240, 'during'], ['item', 'Welcome 1st Time Guests & Offering: Tandi Begnaud', 240, 'during'],
  ['item', 'Church News', 145, 'during'], ['header', 'Message', 0, 'during'], ['item', 'Message: P. Regan Miller', 2400, 'during'],
  ['header', 'Next Steps & Closing', 0, 'during'], ['item', 'Next Steps & Reminders: Tandi Begnaud', 120, 'during'],
  ['item', 'Close Service: Tani Begnaud', 30, 'during'],           // no slides of its own: Next Steps is the last thing ProPresenter shows
  ['header', 'Resources', 0, 'during'], ['item', "Mic #'s", 0, 'during'],
];
const pco = {
  items: PLAN.map(([type, title, length, position], i) => ({ id: 'i' + i, type, title, length, position })),
  times: [{ starts_at: new Date(START).toISOString() }],
};
const PL = ['Auditorium Doors Open', 'Pre-Service Announcement Slides', 'Pre-Roll', 'Praise', 'Forever', 'All Hail King Jesus',
  'Close Worship', 'Welcome & Offering', 'Church News', 'Message - P. Regan Miller', 'Next Steps & Reminders'];
const ppOn = name => ({
  ok: true,
  playlist: { items: PL.map((n, i) => ({ id: { uuid: 'p' + i, name: n }, type: 'presentation' })) },
  active_playlist: { presentation: { item: { uuid: 'p' + PL.indexOf(name), name }, playlist: { name: 'Sunday' } } },
  slide_index: { presentation_index: { presentation_id: { uuid: 'deck' + PL.indexOf(name), name }, index: 0 } },
});

// play a timeline of [time, playlist item] steps, polling every 2 s; returns the store, the runs and the states seen
function play(steps, until) {
  const realNow = Date.now, store = new RunStore(null), seen = {};
  Object.assign(TRACK, { svcKey: null, unlock: false });
  let state = null;
  try {
    for (let k = 0; k < steps.length; k++) {
      const [t0, name] = steps[k], t1 = k + 1 < steps.length ? steps[k + 1][0] : until;
      for (let t = t0; t < t1; t += 2000) {
        Date.now = () => t;
        state = buildState({ demo: false }, ppOn(name), pco, store);
        seen[t] = { item: state.current_item, hold: state.hold };
      }
    }
  } finally { Date.now = realNow; }
  const day = Object.values(store.data.days)[0], runs = day['9AM'].rows;
  const run = title => Object.entries(runs).find(([k]) => k.startsWith(title.toLowerCase()))?.[1];
  return { store, runs, run, state, seen };
}
const near = (a, b, msg) => assert.ok(a && Math.abs(a - b) <= 6000, `${msg}: ${a && new Date(a).toTimeString().slice(0, 8)} vs ${new Date(b).toTimeString().slice(0, 8)}`);

test('Nov 29: Close Worship opened at 8:49 does not hold the songs', () => {
  const r = play([
    [at(8, 40), 'Auditorium Doors Open'], [at(8, 49, 30), 'Close Worship'], [at(8, 52), 'Auditorium Doors Open'],
    [at(8, 56, 50), 'Pre-Roll'], [at(9, 0), 'Praise'], [at(9, 4, 15), 'Forever'], [at(9, 11, 22), 'All Hail King Jesus'],
    [at(9, 17, 18), 'Close Worship'], [at(9, 22, 15), 'Welcome & Offering'],
  ], at(9, 23));
  assert.strictEqual(r.seen[at(9, 2)].item, 'Praise', 'Praise is current at 9:02');
  assert.strictEqual(r.seen[at(9, 2)].hold, null, 'nothing held at 9:02');
  near(r.run('praise').start, at(9, 0), 'Praise start');
  near(r.run('all hail king jesus').start, at(9, 11, 22), 'All Hail start');
  near(r.run('close worship').start, at(9, 17, 18), 'Close Worship start (not 8:49)');
  near(r.run('close worship').end, at(9, 22, 15), 'Close Worship end');
});

test('a reprise of song 3 during Close Worship still holds Close Worship', () => {
  const r = play([
    [at(8, 59, 50), 'Praise'], [at(9, 4, 15), 'Forever'], [at(9, 11, 22), 'All Hail King Jesus'],
    [at(9, 17, 18), 'Close Worship'], [at(9, 20), 'All Hail King Jesus'], [at(9, 23), 'Close Worship'],
  ], at(9, 25));
  assert.strictEqual(r.seen[at(9, 22)].item, 'Close Worship: Tandi Begnaud', 'Close Worship stays current during the reprise');
  assert.deepStrictEqual(r.seen[at(9, 22)].hold, { item: 'Close Worship: Tandi Begnaud', live: 'All Hail King Jesus' });
  near(r.run('close worship').start, at(9, 17, 18), 'Close Worship keeps its start');
  near(r.run('all hail king jesus').end, at(9, 17, 18), 'All Hail keeps its end');
});

test('ProPresenter moving on through earlier items in order lets go of a wrong item', () => {
  const r = play([
    [at(8, 59, 50), 'Praise'], [at(9, 4, 15), 'Forever'], [at(9, 9), 'Close Worship'],     // opened by mistake during Forever
    [at(9, 10), 'Forever'], [at(9, 11, 22), 'All Hail King Jesus'], [at(9, 17, 18), 'Close Worship'],
  ], at(9, 19));
  assert.strictEqual(r.seen[at(9, 10, 30)].item, 'Close Worship: Tandi Begnaud', 'one item back is still held');
  assert.strictEqual(r.seen[at(9, 12)].item, 'All Hail King Jesus', 'the next song in order lets go');
  assert.strictEqual(r.seen[at(9, 12)].hold, null);
  near(r.run('forever').end, at(9, 11, 22), 'Forever ends when All Hail starts');
  near(r.run('close worship').start, at(9, 17, 18), 'Close Worship starts when it really did');
});

test('the last item ProPresenter shows closes when it moves off it', () => {
  const r = play([
    [at(10, 0), 'Message - P. Regan Miller'], [at(10, 10, 17), 'Next Steps & Reminders'], [at(10, 13), 'Pre-Service Announcement Slides'],
  ], at(10, 15));
  near(r.run('next steps').end, at(10, 13), 'Next Steps ends');
  assert.strictEqual(r.state.service_done, true, 'service over: the screen freezes');
});

test('backMoveAllowed: too early for the held item, or in order', () => {
  const s = at(8, 49, 30), planned = at(9, 17, 45);
  assert.strictEqual(backMoveAllowed(s, at(8, 52), false, planned), true, '25 min before it is due');
  assert.strictEqual(backMoveAllowed(s, at(9, 10), false, planned), false, 'within 10 min of when it is due');
  assert.strictEqual(backMoveAllowed(s, at(9, 10), false, planned, true), true, 'moving on in order');
});
