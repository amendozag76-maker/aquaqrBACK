const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../src/utils/hostCounter');

const client = (user, machine) => ({
  user: { findUnique: async () => user },
  machine: { findFirst: async () => machine, findUnique: async () => machine },
});

test('anfitrión ve su máquina; dueño y cliente no', async () => {
  const m = { id: 'AQ-001', name: 'Lavandería', partnerId: 'u1' };
  assert.equal((await H.hostMachineFor('u1', client({ role: 'PARTNER', partnerType: 'HOST' }, m))).id, 'AQ-001');
  assert.equal(await H.hostMachineFor('u1', client({ role: 'PARTNER', partnerType: 'OWNER' }, m)), null);
  assert.equal(await H.hostMachineFor('u1', client({ role: 'CUSTOMER', partnerType: 'HOST' }, m)), null);
  assert.equal(await H.hostMachineFor('u1', client({ role: 'PARTNER', partnerType: 'HOST', managementAccessActive: false }, m)), null);
});

test('canal: COUNTER solo si despacha el socio de esa máquina', async () => {
  const c = client(null, { partnerId: 'u1' });
  assert.equal(await H.dispenseChannel('u1', 'AQ-001', c), 'COUNTER');
  assert.equal(await H.dispenseChannel('u2', 'AQ-001', c), 'APP');
  assert.equal(await H.dispenseChannel('u1', null, c), 'APP');
});

test('resumen por canal y clientes con app', () => {
  const out = H.summarizeChannels([
    { channel: 'COUNTER', liters: 20, totalCents: 1850, userId: 'host' },
    { channel: 'COUNTER', liters: 20, totalCents: 1850, userId: 'host' },
    { channel: 'APP', liters: 20, totalCents: 1850, userId: 'a' },
    { channel: 'APP', liters: 10, totalCents: 1000, userId: 'a' },
    { channel: 'APP', liters: 5, totalCents: 600, userId: 'b' },
  ]);
  assert.deepEqual(out.counter, { dispenses: 2, liters: 40, salesCents: 3700 });
  assert.deepEqual(out.app, { dispenses: 3, liters: 35, salesCents: 3450 });
  assert.equal(out.appCustomers, 2);
  assert.equal(out.appShare, 60);
});

test('mes en hora de México', () => {
  const { start, end } = H.monthRange('2026-12');
  assert.equal(start.toISOString(), '2026-12-01T06:00:00.000Z');
  assert.equal(end.toISOString(), '2027-01-01T06:00:00.000Z');
});
