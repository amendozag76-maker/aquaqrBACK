const test = require('node:test');
const assert = require('node:assert/strict');

// Carga sin Prisma: maintenance.js requiere ../db al inicio, así que se simula.
const Module = require('module');
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '../db') return { prisma: {} };
  return realLoad.apply(this, arguments);
};
const M = require('../src/utils/maintenance');
Module._load = realLoad;

const mx = (s) => new Date(`${s}-06:00`); // hora de México
const day = (d) => new Date(d.getTime() - 6 * 3600 * 1000).toISOString().slice(0, 10);

test('limpieza lunes 28 → toca el miércoles 6 de enero (no el 30)', () => {
  const st = M.weeklySanitizationStatus(mx('2026-12-28T14:08:00'), [3, 4], null, mx('2026-12-29T10:00:00'));
  assert.equal(day(st.dueAt), '2027-01-06');
  assert.equal(day(st.windowEndAt), '2027-01-07');
  assert.ok(st.daysLate < 0);
});

test('jueves sigue en tiempo; viernes ya es atraso', () => {
  const last = mx('2026-12-28T14:08:00');
  assert.equal(M.weeklySanitizationStatus(last, [3, 4], null, mx('2027-01-06T09:00:00')).daysLate, 0);
  assert.equal(M.weeklySanitizationStatus(last, [3, 4], null, mx('2027-01-07T20:00:00')).daysLate, 0);
  assert.equal(M.weeklySanitizationStatus(last, [3, 4], null, mx('2027-01-08T09:00:00')).daysLate, 1);
});

test('si limpia el jueves, la siguiente es el miércoles de la otra semana', () => {
  const st = M.weeklySanitizationStatus(mx('2027-01-07T11:00:00'), [3, 4], null, mx('2027-01-08T09:00:00'));
  assert.equal(day(st.dueAt), '2027-01-13');
});

test('parseWeekdays limpia valores', () => {
  assert.deepEqual(M.parseWeekdays('4,3,3,9,x'), [3, 4]);
  assert.deepEqual(M.parseWeekdays([]), []);
});
