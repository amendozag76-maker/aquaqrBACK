const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/utils/flowMonitor');

const PPL = 433;
// Simula tramas cada 2 s a un caudal dado (L/min) durante `seconds`.
function run(lpm, seconds, { start = 0, state = null, startCounted = 0 } = {}) {
  let s = state, counted = startCounted, alerts = 0;
  for (let t = 0; t <= seconds * 1000; t += 2000) {
    const at = start + t;
    if (t > 0) counted += (lpm * PPL / 60) * 2;
    const out = F.observe(s, { atMs: at, counted: Math.round(counted), pulsesPerLiter: PPL }, { lowLpm: 2.5, lowSeconds: 40 });
    s = out.state; if (out.alert) alerts += 1;
  }
  return { state: s, alerts, counted };
}

test('caudal normal (5 L/min) no alerta', () => {
  assert.equal(run(5, 240).alerts, 0);
});

test('caudal bajo (0.87 L/min) alerta una sola vez', () => {
  const { alerts, state } = run(0.87, 300);
  assert.equal(alerts, 1);
  const sum = F.summary(state);
  assert.ok(sum.minLpm > 0.7 && sum.minLpm < 1.0, `min ${sum.minLpm}`);
  assert.ok(sum.lowSeconds >= 40);
});

test('pausa (sin pulsos) no cuenta como flujo bajo', () => {
  const a = run(5, 30);
  const b = run(0, 120, { start: 30000 + 2000, state: a.state, startCounted: a.counted });
  assert.equal(a.alerts + b.alerts, 0);
});

test('baja breve de caudal (20 s) no alerta', () => {
  const a = run(5, 30);
  const b = run(1, 20, { start: 32000, state: a.state, startCounted: a.counted });
  const c = run(5, 60, { start: 54000, state: b.state, startCounted: b.counted });
  assert.equal(a.alerts + b.alerts + c.alerts, 0);
});

test('el arranque del llenado no cuenta', () => {
  // Solo 10 s lentos al inicio y luego normal.
  const a = run(0.5, 10);
  const b = run(5, 120, { start: 12000, state: a.state, startCounted: a.counted });
  assert.equal(a.alerts + b.alerts, 0);
});

test('observeActive avisa por despacho y prune limpia', () => {
  const calls = [];
  const tracker = (counted) => ({ counted, pulsesPerLiter: PPL, last: counted, unreliable: false });
  let counted = 0;
  for (let t = 0; t <= 120000; t += 2000) {
    if (t) counted += (1 * PPL / 60) * 2;
    F.observeActive([['tx1', tracker(Math.round(counted))]], 1e6 + t, (id, stats) => calls.push([id, stats]));
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'tx1');
  F.prune(new Set());
});
