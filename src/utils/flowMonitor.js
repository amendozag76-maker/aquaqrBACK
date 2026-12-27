// src/utils/flowMonitor.js
// Vigila el caudal de cada llenado con los pulsos del flujómetro. No detiene la máquina:
// si el agua sale muy despacio durante un rato, avisa una sola vez por despacho para que el
// administrador revise (p. ej. válvula de rechazo de la ósmosis muy cerrada) y compense al cliente.

const LOW_LPM = Number(process.env.LOW_FLOW_LPM) > 0 ? Number(process.env.LOW_FLOW_LPM) : 2.5;
const LOW_SECONDS = Number(process.env.LOW_FLOW_SECONDS) > 0 ? Number(process.env.LOW_FLOW_SECONDS) : 40;
const WINDOW_MS = 8 * 1000;      // caudal medido sobre los últimos ~8 s
const WARMUP_MS = 10 * 1000;     // el arranque del llenado no cuenta
const MAX_STEP_MS = 5 * 1000;    // huecos de telemetría no inflan el tiempo en flujo bajo
const MIN_MOVING_LPM = 0.05;     // por debajo de esto se toma como pausa, no como flujo bajo

function round2(value) { return Math.round(Number(value) * 100) / 100; }

function emptyState() {
  return { samples: [], firstAt: null, lastAt: null, lowMs: 0, minLpm: null, lowSum: 0, lowCount: 0, lastLpm: null, alerted: false };
}

// Aplica una lectura (función pura). counted = pulsos acumulados del despacho.
function observe(state, { atMs, counted, pulsesPerLiter }, opts = {}) {
  const lowLpm = opts.lowLpm || LOW_LPM;
  const lowSeconds = opts.lowSeconds || LOW_SECONDS;
  const next = { ...(state || emptyState()) };
  if (!Number.isFinite(atMs) || !Number.isFinite(counted) || !(pulsesPerLiter > 0)) return { state: next, alert: false };
  if (next.lastAt !== null && atMs <= next.lastAt) return { state: next, alert: false };
  if (next.firstAt === null) next.firstAt = atMs;

  const samples = [...next.samples, [atMs, counted]];
  // Base de la ventana: la lectura más reciente que tenga al menos WINDOW_MS de antigüedad.
  let baseIndex = -1;
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    if (atMs - samples[i][0] >= WINDOW_MS) { baseIndex = i; break; }
  }
  next.samples = baseIndex > 0 ? samples.slice(baseIndex) : samples;

  let lpm = null;
  if (baseIndex >= 0) {
    const [baseAt, baseCounted] = samples[baseIndex];
    const minutes = (atMs - baseAt) / 60000;
    lpm = minutes > 0 ? ((counted - baseCounted) / pulsesPerLiter) / minutes : null;
  }
  const step = next.lastAt === null ? 0 : Math.min(atMs - next.lastAt, MAX_STEP_MS);
  next.lastAt = atMs;
  next.lastLpm = lpm === null ? null : round2(lpm);

  const warmedUp = atMs - next.firstAt >= WARMUP_MS;
  if (warmedUp && lpm !== null && lpm > MIN_MOVING_LPM && lpm < lowLpm) {
    next.lowMs += step;
    next.lowSum += lpm;
    next.lowCount += 1;
    next.minLpm = next.minLpm === null ? round2(lpm) : Math.min(next.minLpm, round2(lpm));
  }

  const alert = !next.alerted && next.lowMs >= lowSeconds * 1000;
  if (alert) next.alerted = true;
  return { state: next, alert };
}

function summary(state) {
  if (!state) return null;
  return {
    lowSeconds: Math.round(state.lowMs / 1000),
    minLpm: state.minLpm,
    avgLowLpm: state.lowCount ? round2(state.lowSum / state.lowCount) : null,
    lastLpm: state.lastLpm,
    thresholdLpm: LOW_LPM,
  };
}

/* ---------------- estado en memoria (servidor) ---------------- */
const states = new Map(); // txId -> estado

// active: [[txId, tracker]] de dispenseMeter para esa máquina. onAlert(txId, resumen) se llama una vez.
function observeActive(active, atMs, onAlert) {
  const alive = new Set();
  for (const [txId, tracker] of active || []) {
    alive.add(txId);
    if (!tracker || tracker.unreliable || tracker.last === null) continue;
    const { state, alert } = observe(states.get(txId), { atMs, counted: tracker.counted, pulsesPerLiter: tracker.pulsesPerLiter });
    states.set(txId, state);
    if (alert && typeof onAlert === 'function') onAlert(txId, summary(state));
  }
  return alive;
}

function forget(txId) { states.delete(txId); }

function prune(activeIds) {
  for (const txId of states.keys()) if (!activeIds.has(txId)) states.delete(txId);
}

// Llamado en cada trama de telemetría (socket o HTTP). Nunca lanza.
function watchFrame(hardwareId, atMs = Date.now()) {
  try {
    const dispenseMeter = require('./dispenseMeter');
    observeActive(dispenseMeter.activeTrackers(hardwareId), atMs, (txId, stats) => {
      require('./machineAlerts').raiseLowFlow(txId, stats)
        .catch((error) => console.error('[flow] Error creando alerta de flujo bajo', error));
    });
    prune(dispenseMeter.trackerIds());
  } catch (error) {
    console.error('[flow] Error vigilando caudal', error);
  }
}

module.exports = { watchFrame, LOW_LPM, LOW_SECONDS, WINDOW_MS, WARMUP_MS, emptyState, observe, summary, observeActive, forget, prune };
