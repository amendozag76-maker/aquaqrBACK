// src/utils/components.js
// Vida de las piezas de cada máquina (filtros, membrana, lámpara UV, resina): cuándo se instalaron, cuánto
// llevan de uso (días y litros), cuándo toca cambiarlas y el historial de cuánto duraron con el agua de ese lugar.
//   - Instalación: eventos de mantenimiento (cambio de pieza) o la revisión técnica ("Se cambió").
//   - priorUseDays: días de uso que la pieza ya traía (p. ej. equipo que estuvo en otra ubicación).
//   - Vida de referencia: etiquetas del fabricante (filtro mixto 18 meses, suavizador 2 años), lámpara UV 9,000 h (~12 meses);
//     cartuchos pulidor y carbón block de 10" después de la ósmosis, 6 meses. La membrana 18 meses.
//   - Vida esperada: la de referencia hasta tener historial; con cambios registrados se usa el promedio real.
//   - Calidad del agua: el cloro después del suavizador agota carbón/mixto; la dureza de salida, la resina.
const { prisma } = require('../db');

const DAY_MS = 24 * 60 * 60 * 1000;
const SOON_DAYS = 15;

const COMPONENTS = [
  { key: 'SEDIMENT', label: 'Cartucho pulidor (sedimentos 5 µm)', lifeDays: 180, events: ['SEDIMENT_FILTER'], review: (d) => d.sedimentFilter === 'Se cambió' },
  { key: 'CARBON', label: 'Cartucho de carbón block', lifeDays: 180, events: ['CARBON_FILTER'], review: (d) => d.carbonFilter === 'Se cambió',
    quality: (r) => (Number(r.chlorineSoft) > 0.1 ? `Hay cloro después del suavizador (${r.chlorineSoft} mg/L): el carbón se está agotando` : null) },
  { key: 'MIXED', label: 'Filtro mixto (medios)', lifeDays: 540, events: ['MIXED_FILTER'], review: () => false,
    quality: (r) => (Number(r.chlorineSoft) > 0.1 ? `Hay cloro después del suavizador (${r.chlorineSoft} mg/L): revisa también el filtro mixto` : null) },
  { key: 'RESIN', label: 'Resina del suavizador', lifeDays: 730, events: ['SOFTENER_RESIN'], review: () => false,
    quality: (r) => (Number(r.hardnessOut) > 50 ? `La dureza después del suavizador está en ${r.hardnessOut} mg/L: revisa la regeneración o la resina` : null) },
  { key: 'MEMBRANE', label: 'Membrana', lifeDays: 540, events: ['MEMBRANE'], review: (d) => d.membraneReplaced === true },
  { key: 'UV', label: 'Lámpara UV (Polaris UVA-4C)', lifeDays: 365, events: ['UV_LAMP'], review: (d) => d.uvReplaced === true,
    quality: (r) => (r.uvOn === false ? 'La lámpara UV no enciende' : null) },
];

// Ajuste por la calidad del agua de entrada (promedio de las revisiones técnicas): a más carga, menos vida.
// nominal = agua "típica" para la que aplica la vida de referencia; el factor se limita entre 0.5 y 1.5.
const WATER_ADJUST = {
  MIXED: { field: 'chlorineIn', nominal: 1.0, name: 'cloro de entrada', unit: 'mg/L' },
  CARBON: { field: 'chlorineIn', nominal: 1.0, name: 'cloro de entrada', unit: 'mg/L' },
  RESIN: { field: 'hardnessIn', nominal: 300, name: 'dureza de entrada', unit: 'mg/L' },
  MEMBRANE: { field: 'tdsIn', nominal: 500, name: 'TDS de entrada', unit: 'ppm' },
};
function waterFactor(key, water) {
  const rule = WATER_ADJUST[key];
  const value = rule && water ? Number(water[rule.field]) : NaN;
  if (!rule || !Number.isFinite(value) || value <= 0) return { factor: 1, note: null };
  const factor = Math.min(1.5, Math.max(0.5, rule.nominal / value));
  return { factor, note: `Ajustada por ${rule.name} promedio de ${value} ${rule.unit} (referencia ${rule.nominal})` };
}

const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

// Instalaciones de cada pieza, en orden, a partir de eventos y revisiones técnicas.
function installsFor(component, records) {
  const list = [];
  for (const record of records) {
    const data = record.data || {};
    const isEvent = record.kind === 'EVENT' && component.events.includes(data.eventType);
    const isReview = record.kind === 'TECHNICAL' && component.review(data);
    if (!isEvent && !isReview) continue;
    list.push({ at: new Date(record.performedAt), priorUseDays: Math.max(0, Number(data.priorUseDays) || 0),
      source: isEvent ? 'Registro de cambio' : 'Revisión técnica', notes: record.notes || null, initial: data.initial === true,
      // Nota interna (p. ej. de dónde venía la pieza): se ve en el panel, no en la bitácora de COFEPRIS.
      internalNote: data.internalNote || null });
  }
  return list.sort((a, b) => a.at - b.at);
}

function litersBetween(dispenses, from, to) {
  return dispenses.reduce((sum, d) => (d.at >= from && d.at < to ? sum + d.liters : sum), 0);
}

function waterBetween(reviews, from, to) {
  const inRange = reviews.filter((r) => r.at >= from && r.at <= to);
  const pick = (key) => round1(avg(inRange.map((r) => Number(r.data[key])).filter((v) => Number.isFinite(v))));
  return { reviews: inRange.length, tdsIn: pick('tdsIn'), hardnessIn: pick('hardnessIn'), chlorineIn: pick('chlorineIn'), tdsOut: pick('tdsOut') };
}

// Estado de las piezas de una máquina. records: MaintenanceRecord (EVENT y TECHNICAL); dispenses: [{ at, liters }].
function computeComponents({ records, dispenses, now = new Date() }) {
  const reviews = records.filter((r) => r.kind === 'TECHNICAL').map((r) => ({ at: new Date(r.performedAt), data: r.data || {} }))
    .sort((a, b) => a.at - b.at);
  const lastReview = reviews[reviews.length - 1] || null;
  const components = [];
  const history = [];
  for (const component of COMPONENTS) {
    const installs = installsFor(component, records);
    // Historial: cada instalación hasta la siguiente.
    const lived = [];
    for (let i = 0; i < installs.length - 1; i += 1) {
      const from = installs[i].at, to = installs[i + 1].at;
      const days = Math.round((to - from) / DAY_MS) + installs[i].priorUseDays;
      lived.push(days);
      history.push({ component: component.key, label: component.label, installedAt: from, replacedAt: to, days,
        priorUseDays: installs[i].priorUseDays, internalNote: installs[i].internalNote, liters: Math.round(litersBetween(dispenses, from, to)),
        water: waterBetween(reviews, from, to), reason: installs[i + 1].notes || installs[i + 1].source });
    }
    const current = installs[installs.length - 1] || null;
    const learned = lived.length ? Math.round(avg(lived)) : null;
    // Sin historial propio: vida de referencia ajustada por el agua de entrada real de esta máquina.
    const waterNow = current ? waterBetween(reviews, current.at, now) : null;
    const adjust = learned ? { factor: 1, note: null } : waterFactor(component.key, waterNow);
    const lifeDays = learned || Math.round(component.lifeDays * adjust.factor);
    const base = { key: component.key, label: component.label, referenceLifeDays: component.lifeDays, learnedLifeDays: learned,
      lifeDays, waterFactor: Math.round(adjust.factor * 100) / 100,
      basis: learned ? `Promedio real de ${lived.length} cambio(s)` : adjust.note || 'Vida de referencia del fabricante' };
    if (!current) { components.push({ ...base, status: 'UNKNOWN', installedAt: null }); continue; }
    const usedDays = Math.max(0, Math.floor((now - current.at) / DAY_MS)) + current.priorUseDays;
    const dueAt = new Date(current.at.getTime() + (lifeDays - current.priorUseDays) * DAY_MS);
    const daysLeft = Math.ceil((dueAt - now) / DAY_MS);
    const qualityNote = component.quality && lastReview && lastReview.at >= current.at ? component.quality(lastReview.data) : null;
    const status = daysLeft <= 0 ? 'DUE' : qualityNote ? 'CHECK' : daysLeft <= SOON_DAYS ? 'SOON' : 'OK';
    components.push({ ...base, status, installedAt: current.at, priorUseDays: current.priorUseDays, internalNote: current.internalNote, usedDays,
      percent: Math.min(999, Math.round(usedDays / lifeDays * 100)), dueAt, daysLeft,
      liters: Math.round(litersBetween(dispenses, current.at, now)), qualityNote, water: waterNow });
  }
  history.sort((a, b) => b.replacedAt - a.replacedAt);
  return { components, history };
}

async function machineComponents(machineId, now = new Date(), client = prisma) {
  const records = await client.maintenanceRecord.findMany({
    where: { machineId, kind: { in: ['EVENT', 'TECHNICAL'] } }, orderBy: { performedAt: 'asc' },
    select: { kind: true, performedAt: true, data: true, notes: true },
  });
  const first = records[0]?.performedAt || now;
  const rows = await client.dispense.findMany({
    where: { machineId, status: 'COMPLETED', createdAt: { gte: new Date(first.getTime() - 400 * DAY_MS) } },
    select: { createdAt: true, liters: true },
  });
  const dispenses = rows.map((d) => ({ at: new Date(d.createdAt), liters: Number(d.liters) || 0 }));
  return computeComponents({ records, dispenses, now });
}

// Avisos: 15 días antes y cuando ya toca (una vez por instalación y nivel).
async function checkComponentAlerts(now = new Date(), client = prisma) {
  const { raiseComponentAlert } = require('./machineAlerts');
  const machines = await client.machine.findMany({ where: { isActive: true }, select: { id: true, name: true } });
  for (const machine of machines) {
    const { components } = await machineComponents(machine.id, now, client);
    for (const item of components) {
      if (!item.installedAt || !['SOON', 'DUE', 'CHECK'].includes(item.status)) continue;
      await raiseComponentAlert(machine, item, client).catch((error) => console.error('[components] alerta', machine.id, item.key, error?.message || error));
    }
  }
}

module.exports = { COMPONENTS, SOON_DAYS, computeComponents, machineComponents, checkComponentAlerts };
