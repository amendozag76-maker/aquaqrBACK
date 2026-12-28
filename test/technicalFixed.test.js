const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const realLoad = Module._load;
Module._load = function (request) { if (request === '../db') return { prisma: {} }; return realLoad.apply(this, arguments); };
const M = require('../src/utils/maintenance');
Module._load = realLoad;
const mx = (s) => new Date(`${s}-06:00`);
const day = (d) => new Date(d.getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10);
const days = M.parseMonthDays('15,L');

test('la de hoy (28 dic) cuenta como fin de mes; la siguiente es el 15 de enero', () => {
  const st = M.technicalFixedStatus(mx('2026-12-28T13:30:00'), days, null, mx('2026-12-29T10:00:00'));
  assert.equal(day(st.dueAt), '2027-01-15');
  assert.equal(day(st.windowStartAt), '2027-01-13');
  assert.equal(day(st.windowEndAt), '2027-01-17');
});

test('del 13 al 17 está en tiempo; el 18 ya es atraso', () => {
  const last = mx('2026-12-28T13:30:00');
  assert.ok(M.technicalFixedStatus(last, days, null, mx('2027-01-12T10:00:00')).daysLate < 0);
  assert.equal(M.technicalFixedStatus(last, days, null, mx('2027-01-13T10:00:00')).daysLate, 0);
  assert.equal(M.technicalFixedStatus(last, days, null, mx('2027-01-17T20:00:00')).daysLate, 0);
  assert.equal(M.technicalFixedStatus(last, days, null, mx('2027-01-18T10:00:00')).daysLate, 1);
});

test('si la hace el 14 o el 16, la siguiente es fin de enero; luego 15 y 28 de febrero', () => {
  assert.equal(day(M.technicalFixedStatus(mx('2027-01-14T11:00:00'), days, null).dueAt), '2027-01-31');
  assert.equal(day(M.technicalFixedStatus(mx('2027-01-16T11:00:00'), days, null).dueAt), '2027-01-31');
  assert.equal(day(M.technicalFixedStatus(mx('2027-01-31T11:00:00'), days, null).dueAt), '2027-02-15');
  assert.equal(day(M.technicalFixedStatus(mx('2027-02-15T11:00:00'), days, null).dueAt), '2027-02-28');
});
