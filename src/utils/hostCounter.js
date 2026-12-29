// src/utils/hostCounter.js
// Venta de mostrador: el socio anfitrión despacha desde su cuenta sin escanear el QR
// (el QR sigue funcionando igual). Esos despachos se marcan COUNTER para separar en el panel
// lo que vende el anfitrión en su barra de lo que compran los clientes con su propia app.
// Base de datos perezosa: permite probar las funciones sin el motor de Prisma.
const db = () => require('../db').prisma;

const CHANNELS = Object.freeze({ APP: 'APP', COUNTER: 'COUNTER' });

// Máquina habilitada que tiene asignada un socio anfitrión (la primera, si tuviera varias).
async function hostMachineFor(userId, client = db()) {
  if (!userId) return null;
  const user = await client.user.findUnique({ where: { id: userId }, select: { role: true, partnerType: true, managementAccessActive: true } });
  if (!user || user.role !== 'PARTNER' || user.partnerType === 'OWNER' || user.managementAccessActive === false) return null;
  const machine = await client.machine.findFirst({
    where: { partnerId: userId, isActive: true },
    orderBy: { id: 'asc' },
    select: { id: true, name: true, location: true, hardwareId: true },
  });
  return machine || null;
}

// Canal del despacho: COUNTER si quien despacha es el socio asignado a esa máquina.
async function dispenseChannel(userId, machineId, client = db()) {
  if (!userId || !machineId) return CHANNELS.APP;
  const machine = await client.machine.findUnique({ where: { id: String(machineId) }, select: { partnerId: true } }).catch(() => null);
  return machine?.partnerId && machine.partnerId === userId ? CHANNELS.COUNTER : CHANNELS.APP;
}

// Resumen del mes por canal (piloto EVA): despachos, litros y ventas; clientes distintos con app.
function summarizeChannels(rows) {
  const blank = () => ({ dispenses: 0, liters: 0, salesCents: 0 });
  const out = { app: blank(), counter: blank(), appCustomers: 0 };
  const customers = new Set();
  for (const row of rows) {
    const bucket = row.channel === CHANNELS.COUNTER ? out.counter : out.app;
    bucket.dispenses += 1;
    bucket.liters += Math.max(0, Number(row.liters) || 0);
    bucket.salesCents += Math.max(0, Number(row.totalCents) || 0);
    if (row.channel !== CHANNELS.COUNTER && row.userId) customers.add(row.userId);
  }
  out.app.liters = Math.round(out.app.liters * 100) / 100;
  out.counter.liters = Math.round(out.counter.liters * 100) / 100;
  out.appCustomers = customers.size;
  const total = out.app.dispenses + out.counter.dispenses;
  out.appShare = total ? Math.round((out.app.dispenses / total) * 1000) / 10 : null;
  return out;
}

function monthRange(month) {
  const [y, m] = String(month).split('-').map(Number);
  // Meses en hora de Ciudad de México (UTC-6).
  return { start: new Date(Date.UTC(y, m - 1, 1, 6)), end: new Date(Date.UTC(y, m, 1, 6)) };
}

async function channelStats({ month, machineIds = null }, client = db()) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw Object.assign(new Error('Mes inválido'), { statusCode: 400 });
  const { start, end } = monthRange(month);
  const rows = await client.dispense.findMany({
    where: { status: 'COMPLETED', createdAt: { gte: start, lt: end }, ...(machineIds ? { machineId: { in: machineIds } } : {}) },
    select: { id: true, machineId: true, channel: true, liters: true, totalCents: true, userId: true },
  });
  // Sin cortesías ni pruebas del equipo Agua/24: solo venta real.
  const C = require('./courtesies');
  const skip = new Set([...(await C.courtesyDispenseIds(rows.map((r) => r.id), client)), ...(await C.testDispenseIds(rows, client))]);
  for (let i = rows.length - 1; i >= 0; i -= 1) if (skip.has(rows[i].id)) rows.splice(i, 1);
  const byMachine = new Map();
  for (const row of rows) {
    const key = row.machineId || 'SIN-MAQUINA';
    if (!byMachine.has(key)) byMachine.set(key, []);
    byMachine.get(key).push(row);
  }
  return {
    month,
    total: summarizeChannels(rows),
    machines: [...byMachine].map(([machineId, list]) => ({ machineId, ...summarizeChannels(list) })).sort((a, b) => a.machineId.localeCompare(b.machineId)),
  };
}

module.exports = { CHANNELS, hostMachineFor, dispenseChannel, summarizeChannels, channelStats, monthRange };
