// node --test tests/
// A lower third (the pastor's name) put up and cleared during a message with no message deck: the message stays on
// Planning Center's item and its start time, so the bar and the message % never depend on what's on screen.
const test = require('node:test');
const assert = require('node:assert');
const { buildState, RunStore, TRACK } = require('../src/server.js');

const at = (h, m, s = 0) => new Date(2026, 11, 11, h, m, s).getTime();
const PLAN = [['item', 'Tribute Video', 420], ['item', 'Message', 1800], ['item', 'Closing Prayer', 300]];
const pco = { items: PLAN.map(([type, title, length], i) => ({ id: 'i' + i, type, title, length, position: 'during' })),
  times: [{ starts_at: new Date(at(11, 0)).toISOString() }] };
const PL = ['Tribute Video', 'Message', 'Closing Prayer'];
const deck = n => Array.from({ length: n }, (_, i) => ({ label: '', text: i ? 'Line ' + i : 'Pastor Jay Miller' }));
const pp = (mode, slides) => {
  const base = { ok: true, playlist: { items: PL.map((n, i) => ({ id: { uuid: 'p' + i, name: n }, type: 'presentation' })) },
    active_playlist: { presentation: { item: { uuid: 'p1', name: 'Message' }, playlist: { name: 'Funeral' } } } };
  if (mode === 'up') return { ...base, slide_index: { presentation_index: { presentation_id: { uuid: 'lt', name: 'Pastor Jay LT' }, index: 0 } },
    presentation: { presentation: { groups: [{ name: '', slides }] } } };
  return { ...base, slide_index: { presentation_index: null }, presentation: null };      // Clear slide
};
function play(steps, until, slides) {
  const real = Date.now, store = new RunStore(null), seen = {};
  Object.assign(TRACK, { svcKey: null, unlock: false, msgUuid: null, msgStarted: null, msgStarts: {}, msgFar: {}, msgPct: {}, svcDone: {}, msgLast: {} });
  try {
    for (let k = 0; k < steps.length; k++) {
      const [t0, mode] = steps[k], t1 = k + 1 < steps.length ? steps[k + 1][0] : until;
      for (let t = t0; t < t1; t += 2000) { Date.now = () => t; seen[t] = buildState({ demo: false }, pp(mode, slides), pco, store); }
    }
  } finally { Date.now = real; }
  return seen;
}

for (const n of [1, 3]) test(`a ${n}-slide lower third up then cleared keeps the message on its planned time`, () => {
  const s = play([[at(12, 8), 'up'], [at(12, 20), 'clear'], [at(12, 24), 'up']], at(12, 26), deck(n));
  for (const t of [at(12, 10), at(12, 21), at(12, 25)]) {
    const st = s[t];
    assert.strictEqual(st.current_item, 'Message');
    assert.strictEqual(st.message, null, 'the lower third is not the message deck');
    assert.strictEqual(st.deck == null, true, 'and not a song deck either');
    assert.strictEqual(st.current_item_len_s, 1800, 'planned length from Planning Center, so the bar shows');
    assert.ok(st.current_item_el_s > 0);
    assert.strictEqual(Math.round(st.message_pct), Math.round(100 * st.current_item_el_s / 1800), 'message % follows the planned time');
  }
  assert.ok(s[at(12, 25)].current_item_el_s > s[at(12, 21)].current_item_el_s, 'the clock keeps running across the clear');
});

test('a real message deck (points) is still the message deck', () => {
  const slides = Array.from({ length: 6 }, (_, i) => ({ label: i === 2 ? 'Point 1' : '', text: 'Slide ' + i }));
  const s = play([[at(12, 8), 'up']], at(12, 10), slides);
  assert.ok(s[at(12, 9)].message, 'a deck with points is the message');
});
