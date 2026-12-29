// src/utils/startWatchdog.js
// Vigila el arranque de cada llenado: si a los pocos segundos de mandar "iniciar" la máquina no
// soltó agua (sin pulsos y sin bomba ni válvula de llenado abiertas), se considera trabada.
// Entonces se cancela sin cobro, se reinicia la máquina y se avisa al administrador. Nunca reinicia
// si está saliendo agua. Si se traba varias veces seguidas deja de reiniciar y solo avisa.

const CHECK_SECONDS = Number(process.env.STUCK_START_SECONDS) > 0 ? Number(process.env.STUCK_START_SECONDS) : 5;
const MAX_RESETS = Number(process.env.STUCK_START_MAX_RESETS) > 0 ? Number(process.env.STUCK_START_MAX_RESETS) : 2;
const STREAK_WINDOW_MS = 15 * 60 * 1000;
const MIN_FLOW_LITERS = 0.03;

// ¿Arrancó? measurement: dispenseMeter.measureDispense; telemetry: lectura parseada más reciente (o null).
function started(measurement, telemetry) {
  if (measurement?.measured && Number(measurement.dispensedLiters) >= MIN_FLOW_LITERS) return true;
  if (telemetry && (telemetry.pumpOn || telemetry.fillValveOn)) return true;
  return false;
}

const streaks = new Map(); // hardwareId -> { count, lastAt }

// Decide qué hacer con un arranque trabado y registra la racha. Devuelve { action: 'RESET'|'GAVE_UP', count }.
function onStuck(hardwareId, nowMs = Date.now()) {
  const prev = streaks.get(hardwareId);
  const count = prev && nowMs - prev.lastAt <= STREAK_WINDOW_MS ? prev.count + 1 : 1;
  streaks.set(hardwareId, { count, lastAt: nowMs });
  return { action: count > MAX_RESETS ? 'GAVE_UP' : 'RESET', count };
}

function onStarted(hardwareId) { streaks.delete(hardwareId); }
function reset() { streaks.clear(); }

module.exports = { CHECK_SECONDS, MAX_RESETS, started, onStuck, onStarted, reset };
