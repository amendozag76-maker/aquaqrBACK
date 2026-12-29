const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../src/utils/startWatchdog');

test('arrancó si hay pulsos o bomba/válvula abiertas', () => {
  assert.equal(W.started({ measured: true, dispensedLiters: 0.2 }, null), true);
  assert.equal(W.started({ measured: true, dispensedLiters: 0 }, { pumpOn: true }), true);
  assert.equal(W.started({ measured: true, dispensedLiters: 0 }, { fillValveOn: true }), true);
  assert.equal(W.started({ measured: true, dispensedLiters: 0 }, { pumpOn: false, fillValveOn: false }), false);
  assert.equal(W.started({ measured: false }, null), false);
});

test('reinicia hasta 2 veces seguidas y luego solo avisa; la racha se borra al arrancar', () => {
  W.reset();
  const t = 1_000_000;
  assert.deepEqual(W.onStuck('01', t), { action: 'RESET', count: 1 });
  assert.deepEqual(W.onStuck('01', t + 60_000), { action: 'RESET', count: 2 });
  assert.deepEqual(W.onStuck('01', t + 120_000), { action: 'GAVE_UP', count: 3 });
  W.onStarted('01');
  assert.deepEqual(W.onStuck('01', t + 180_000), { action: 'RESET', count: 1 });
  assert.deepEqual(W.onStuck('01', t + 180_000 + 16 * 60_000), { action: 'RESET', count: 1 });
});
