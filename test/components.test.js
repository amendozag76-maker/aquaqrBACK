const test = require('node:test');
const assert = require('node:assert/strict');
require.cache[require.resolve('../src/db')] = { id: 'db', loaded: true, exports: { prisma: {} } };
const C = require('../src/utils/components');
const ev = (eventType, day, extra = {}) => ({ kind: 'EVENT', performedAt: new Date(`${day}T12:00:00-06:00`), data: { eventType, ...extra } });
const rev = (day, data) => ({ kind: 'TECHNICAL', performedAt: new Date(`${day}T12:00:00-06:00`), data });

test('vida usada cuenta los días que la pieza ya traía', () => {
  const now = new Date('2027-01-01T12:00:00-06:00');
  const { components } = C.computeComponents({ records: [ev('MEMBRANE', '2026-12-21', { priorUseDays: 30 }), ev('SEDIMENT_FILTER', '2026-12-21')], dispenses: [{ at: new Date('2026-12-27T12:00:00-06:00'), liters: 100 }], now });
  const membrane = components.find((c) => c.key === 'MEMBRANE');
  assert.equal(membrane.usedDays, 41);
  assert.equal(membrane.liters, 100);
  assert.equal(membrane.status, 'OK');
  const sediment = components.find((c) => c.key === 'SEDIMENT');
  assert.equal(sediment.daysLeft, 169);
  assert.equal(components.find((c) => c.key === 'UV').status, 'UNKNOWN');
});

test('aprende la vida real con el historial y avisa por calidad del agua', () => {
  const now = new Date('2027-04-10T12:00:00-06:00');
  const records = [ev('CARBON_FILTER', '2026-10-01'), rev('2027-01-31', { carbonFilter: 'Se cambió', tdsIn: 400 }), rev('2027-04-01', { chlorineSoft: 0.3 })];
  const { components, history } = C.computeComponents({ records, dispenses: [], now });
  const carbon = components.find((c) => c.key === 'CARBON');
  assert.equal(carbon.learnedLifeDays, 122);
  assert.equal(carbon.status, 'CHECK');
  assert.match(carbon.qualityNote, /cloro/);
  assert.equal(history[0].days, 122);
  assert.equal(history[0].water.tdsIn, 400);
});

test('toca cambiar al cumplir la vida', () => {
  const now = new Date('2027-06-25T12:00:00-06:00');
  const { components } = C.computeComponents({ records: [ev('SEDIMENT_FILTER', '2026-12-21')], dispenses: [], now });
  assert.equal(components.find((c) => c.key === 'SEDIMENT').status, 'DUE');
});

test('sin historial, la vida se ajusta por el agua de entrada real', () => {
  const now = new Date('2027-01-01T12:00:00-06:00');
  const records = [ev('SOFTENER_RESIN', '2026-12-21'), ev('MEMBRANE', '2026-12-21'), rev('2026-12-28', { hardnessIn: 600, tdsIn: 384 })];
  const { components } = C.computeComponents({ records, dispenses: [], now });
  const resin = components.find((c) => c.key === 'RESIN');
  assert.equal(resin.lifeDays, 365); // 730 × 300/600
  assert.match(resin.basis, /dureza de entrada/);
  const membrane = components.find((c) => c.key === 'MEMBRANE');
  assert.equal(membrane.lifeDays, Math.round(540 * 500 / 384));
});
