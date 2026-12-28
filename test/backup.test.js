const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');

test('día y hora en México', () => {
  const { mxDay, mxHour } = require('../src/utils/backup');
  assert.equal(mxDay(new Date('2026-12-29T05:30:00Z')), '2026-12-28');
  assert.equal(mxHour(new Date('2026-12-29T09:15:00Z')), 3);
});

test('no manda antes de las 3 a.m. ni dos veces el mismo día', async () => {
  const { sendDailyBackup } = require('../src/utils/backup');
  const early = await sendDailyBackup(new Date('2026-12-29T07:00:00Z'), {}, {});
  assert.equal(early.skipped, true);
  const fake = { appSecret: { findUnique: async () => ({ value: '2026-12-29' }) } };
  const again = await sendDailyBackup(new Date('2026-12-29T10:00:00Z'), {}, fake);
  assert.deepEqual(again, { skipped: true, day: '2026-12-29' });
});

test('exporta todas las tablas menos las claves del servidor', async () => {
  const { exportDatabase } = require('../src/utils/backup');
  const fake = { user: { findMany: async ({ skip }) => (skip ? [] : [{ id: 'u1', balance: 10n }]) }, appSecret: { findMany: async () => { throw new Error('no debe leerse'); } } };
  const out = await exportDatabase(fake, new Date('2026-12-28T17:00:00Z'), ['User', 'AppSecret']);
  const data = JSON.parse(zlib.gunzipSync(out.gzip).toString('utf8'));
  assert.deepEqual(data.tables.User, [{ id: 'u1', balance: '10' }]);
  assert.equal(data.tables.AppSecret, undefined);
});
