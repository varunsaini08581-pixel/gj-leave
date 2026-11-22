// Owner 22 Nov: "Today at GJ" photos are blurry when zoomed. The list keeps the small picture for
// everyone, and gives the full photo only to those who could already open it.
const test = require('node:test');
const assert = require('node:assert');
const Views = require('../src/server/views.js');

function ctxWith(punches) {
  const people = [{ id: 'v', name: 'Varun', role: 'owner' }, { id: 'a', name: 'Anita', role: 'staff' }, { id: 'r', name: 'Raunak', role: 'staff' }];
  const tabs = { People: people, Punches: punches };
  return { now: Date.UTC(2026, 10, 22, 6, 0), db: { rows: (t) => tabs[t] || [] }, env: {} };
}

test('todayAtGJ: full photo for owner and for the person himself only', () => {
  const ctx = ctxWith([{ id: 'p1', personId: 'a', date: '2026-11-22', kind: 'in', at: 1, photoId: 'FULL_A', thumbId: 't_a' },
    { id: 'p2', personId: 'r', date: '2026-11-22', kind: 'in', at: 2, photoId: 'FULL_R', thumbId: 't_r' }]);
  const owner = Views.todayAtGJ(ctx, { id: 'v', role: 'owner' });
  assert.deepStrictEqual(owner.map((x) => x.fullId), ['FULL_A', 'FULL_R']);
  const anita = Views.todayAtGJ(ctx, { id: 'a', role: 'staff' });
  assert.deepStrictEqual(anita.map((x) => x.fullId), ['FULL_A', '']);
  assert.deepStrictEqual(anita.map((x) => x.photoId), ['t_a', 't_r']);
});
