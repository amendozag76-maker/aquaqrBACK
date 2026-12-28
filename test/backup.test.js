const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');

test('semana ISO en hora de México', () => {
  const { weekKey } = require('../src/utils/backup');
  assert.equal(weekKey(new Date('2026-12-28T17:00:00Z')), '2026-W53');
  assert.equal(weekKey(new Date('2027-01-04T07:00:00Z')), '2027-W01');
  // Domingo 3 ene 2027 a las 11 pm en México sigue siendo la semana anterior.
  assert.equal(weekKey(new Date('2027-01-04T05:00:00Z')), '2026-W53');
});

test('exporta todas las tablas menos las claves del servidor', async () => {
  const { exportDatabase } = require('../src/utils/backup');
  const fake = { user: { findMany: async ({ skip }) => (skip ? [] : [{ id: 'u1', balance: 10n }]) }, appSecret: { findMany: async () => { throw new Error('no debe leerse'); } } };
  const out = await exportDatabase(fake, new Date('2026-12-28T17:00:00Z'), ['User', 'AppSecret']);
  const data = JSON.parse(zlib.gunzipSync(out.gzip).toString('utf8'));
  assert.deepEqual(data.tables.User, [{ id: 'u1', balance: '10' }]);
  assert.equal(data.tables.AppSecret, undefined);
});
