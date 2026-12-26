'use strict';
// Owner 26 Dec 2026: the month page, the month report and the approval card say WHICH days the leaves were, not only how many.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
const Leave = require('../src/rules/leave.js');
const Q = (person, month, days) => Leave.monthQuota(person, month, days);
test('the list of days always adds up to the count (roster Sundays, half days, a day never more than 1, penalty emergencies outside)', () => {
  const q = Q({ sundayOff: [3, 4] }, '2026-12', [
    { date: '2026-12-25', amount: 1, what: 'Leave', reason: 'Travel', group: 'a' }, { date: '2026-12-26', amount: 1, what: 'Leave', reason: 'Travel', group: 'a' }, { date: '2026-12-27', amount: 1, what: 'Leave', group: 'a' },
    { date: '2026-12-04', amount: 0.5, what: 'Leave, half day', group: 'b' }, { date: '2026-12-04', amount: 0.5, what: 'Automatic leave for late / early', group: 'c' }, { date: '2026-12-04', amount: 1, what: 'Absent', group: 'd' },
    { date: '2026-12-09', amount: 1, what: 'Emergency leave', group: 'e', penaltyEmergency: true }, { date: '2027-01-02', amount: 1, what: 'Leave', group: 'f' }]);
  assert.deepEqual(q.days.map(d => [d.date, d.amount, d.what]), [['2026-12-04', 0.5, 'Leave, half day'], ['2026-12-04', 0.5, 'Automatic leave for late / early'], ['2026-12-09', 1, 'Emergency leave'],
    ['2026-12-20', 1, 'Roster Sunday'], ['2026-12-25', 1, 'Leave'], ['2026-12-26', 1, 'Leave'], ['2026-12-27', 1, 'Roster Sunday']]);
  assert.equal(q.days.filter(d => !d.outside).reduce((a, d) => a + d.amount, 0), q.total);
  assert.equal(q.days.filter(d => d.outside).length, 1);
});
for (const f of ['docs/app.js', 'docs/beta/app.js']) test(f + ': days that belong together are one line', () => {
  const s = fs.readFileSync(__dirname + '/../' + f, 'utf8'), cut = s.slice(s.indexOf('  function leaveGroups('), s.indexOf('  function amountText('));
  const line = s.match(/function leaveDaysLine[^\n]+/)[0];
  const run = new Function('days', 'var MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];function niceDate(d){return (+d.slice(8))+" "+MON[+d.slice(5,7)-1];}function addDays(d,n){return new Date(Date.parse(d+"T00:00:00Z")+n*86400000).toISOString().slice(0,10);}' + cut + line + ' return leaveDaysLine(days);');
  assert.equal(run([{ date: '2026-12-06', amount: 1, what: 'Roster Sunday', group: 'roster:1' }, { date: '2026-12-25', amount: 1, what: 'Leave', group: 'a' }, { date: '2026-12-26', amount: 1, what: 'Leave', group: 'a' }]),
    '6 Dec (Roster Sunday), 25 Dec – 26 Dec (Leave)');
  assert.equal(run([]), '');
  assert.equal(run(undefined), '');
});
