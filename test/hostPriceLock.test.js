const test = require('node:test');
const assert = require('node:assert');
require.cache[require.resolve('../src/db')] = { id: require.resolve('../src/db'), filename: require.resolve('../src/db'), loaded: true, exports: {} };
const { buildMachineSettings } = require('../src/utils/machineSettings');
const existing = { pricePerGarrafonCents: 1800, price10LCents: null, price5LCents: 500 };
const host = { role: 'PARTNER', partnerType: 'HOST' }, owner = { role: 'PARTNER', partnerType: 'OWNER' };
test('el anfitrión no puede cambiar el precio', () => {
  assert.throws(() => buildMachineSettings({ pricePerGarrafon: '20.00' }, existing, host), /lo fija Agua\/24/);
  assert.throws(() => buildMachineSettings({ price10L: '9' }, existing, host), /lo fija Agua\/24/);
});
test('el anfitrión puede guardar sus datos con el mismo precio', () => {
  const data = buildMachineSettings({ name: 'Lavandería', pricePerGarrafon: '18.00', price10L: null, price5L: '5.00' }, existing, host);
  assert.deepStrictEqual(data, { name: 'Lavandería' });
});
test('el dueño y el administrador sí cambian el precio', () => {
  assert.strictEqual(buildMachineSettings({ pricePerGarrafon: '20' }, existing, owner).pricePerGarrafonCents, 2000);
  assert.strictEqual(buildMachineSettings({ pricePerGarrafon: '21' }, existing, { role: 'ADMIN' }).pricePerGarrafonCents, 2100);
});
