// src/utils/machineAlerts.js
// Alertas de operación por máquina. Hoy: flujo bajo al llenar (la máquina sigue despachando).
// Cada alerta queda pendiente en el panel hasta que el administrador la marque atendida, y se
// avisa al celular (notificación push) y por correo.
const { prisma } = require('../db');
const push = require('./push');
const { sendEmail } = require('./email');

function fail(message, statusCode = 400) { return Object.assign(new Error(message), { statusCode }); }

function requireAdmin(principal) {
  if (principal?.role !== 'ADMIN' || !principal.active) throw fail('Solo el administrador ve las alertas', 403);
}

function lowFlowText({ machineName, machineId, liters, customer, stats }) {
  const who = customer?.name || customer?.email || 'Un cliente';
  const speed = stats?.avgLowLpm ?? stats?.minLpm;
  const title = `Flujo bajo en ${machineName || machineId}`;
  const message = `${who} está llenando ${liters ?? '?'} L y el agua sale a ${speed ?? '?'} L/min (lo normal es más de ${stats?.thresholdLpm ?? 2.5}). `
    + 'Puede quedarle corto el garrafón: revisa la máquina (válvula de rechazo) y compénsalo.';
  return { title, message };
}

async function raiseLowFlow(txId, stats, client = prisma) {
  const externalId = `LOW_FLOW:${txId}`;
  const existing = await client.machineAlert.findUnique({ where: { externalId } });
  if (existing) return { alert: existing, created: false };
  const dispense = await client.dispense.findUnique({ where: { id: txId }, select: { id: true, userId: true, machineId: true, liters: true, createdAt: true } });
  const machineId = dispense?.machineId || 'SIN-MAQUINA';
  const [machine, customer] = await Promise.all([
    client.machine.findUnique({ where: { id: machineId }, select: { name: true } }).catch(() => null),
    dispense?.userId ? client.user.findUnique({ where: { id: dispense.userId }, select: { id: true, name: true, email: true, phone: true } }) : null,
  ]);
  const { title, message } = lowFlowText({ machineName: machine?.name, machineId, liters: dispense?.liters, customer, stats });
  let alert;
  try {
    alert = await client.machineAlert.create({ data: {
      externalId, machineId, type: 'LOW_FLOW', severity: 'WARNING', title, message,
      dispenseId: dispense?.id || txId, customerUserId: dispense?.userId || null,
      data: { ...stats, liters: dispense?.liters ?? null, dispenseStartedAt: dispense?.createdAt || null },
    } });
  } catch (error) {
    const again = await client.machineAlert.findUnique({ where: { externalId } });
    if (again) return { alert: again, created: false };
    throw error;
  }
  notify(alert, client).catch((error) => console.error('[alerts] Error avisando alerta', error));
  return { alert, created: true };
}

async function notify(alert, client = prisma) {
  const result = await push.sendToAdmins({
    title: `⚠️ ${alert.title}`, body: alert.message, tag: `alert-${alert.id}`,
    url: '/water-monitor?view=alerts', alertId: alert.id, requireInteraction: true,
  }, client);
  // Respaldo por correo (por si el celular no tiene activadas las notificaciones).
  const ids = await push.adminUserIds(client);
  const users = ids.length ? await client.user.findMany({ where: { id: { in: ids } }, select: { email: true } }) : [];
  const to = [...new Set(users.map((user) => user.email).filter(Boolean))];
  if (to.length) await sendEmail({ to: to.join(','), subject: `⚠️ ${alert.title}`, text: `${alert.message}\n\nÁbrela en el panel: https://app.agua24.com.mx/water-monitor?view=alerts` }).catch(() => {});
  return result;
}

async function withCustomers(rows, client = prisma) {
  const ids = [...new Set(rows.map((row) => row.customerUserId).filter(Boolean))];
  const users = ids.length ? await client.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true, phone: true } }) : [];
  return rows.map((row) => ({ ...row, customer: users.find((user) => user.id === row.customerUserId) || null }));
}

async function listAlerts(principal, { status } = {}, client = prisma) {
  requireAdmin(principal);
  const where = status === 'all' ? {} : status === 'resolved' ? { resolvedAt: { not: null } } : { resolvedAt: null };
  const rows = await client.machineAlert.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
  return withCustomers(rows, client);
}

async function openCount(principal, client = prisma) {
  if (principal?.role !== 'ADMIN' || !principal.active) return 0;
  return client.machineAlert.count({ where: { resolvedAt: null } });
}

async function updateAlert(principal, id, body = {}, client = prisma) {
  requireAdmin(principal);
  const alert = await client.machineAlert.findUnique({ where: { id: String(id || '') } });
  if (!alert) throw fail('Alerta no encontrada', 404);
  const data = {};
  if (body.courtesyId) data.courtesyId = String(body.courtesyId).slice(0, 100);
  if (body.resolved === true) {
    data.resolvedAt = new Date(); data.resolvedById = principal.userId; data.resolvedByName = principal.name || principal.email || 'Administrador';
    if (body.note) data.resolutionNote = String(body.note).trim().slice(0, 500);
  } else if (body.resolved === false) {
    Object.assign(data, { resolvedAt: null, resolvedById: null, resolvedByName: null });
  }
  const updated = await client.machineAlert.update({ where: { id: alert.id }, data });
  return (await withCustomers([updated], client))[0];
}

// Arranque trabado: se mandó iniciar y la máquina no soltó agua. action: 'RESET' (se reinició sola) o 'GAVE_UP'.
function stuckStartText({ machineName, machineId, customer, action, count, seconds }) {
  const who = customer?.name || customer?.email || 'Un cliente';
  const name = machineName || machineId;
  if (action === 'GAVE_UP') {
    return { title: `Máquina trabada en ${name}`,
      message: `${who} intentó llenar y la máquina no arrancó. Ya van ${count} veces seguidas, así que dejé de reiniciarla sola: revísala con Germán. No se le cobró al cliente.` };
  }
  return { title: `Reinicio automático en ${name}`,
    message: `${who} tocó iniciar y la máquina no soltó agua en ${seconds} s. Se reinició sola y no se le cobró; puede volver a intentar.${count > 1 ? ` Es el reinicio ${count} seguido.` : ''}` };
}

async function raiseStuckStart(txId, { action, count, seconds }, client = prisma) {
  const externalId = `STUCK_START:${txId}`;
  const existing = await client.machineAlert.findUnique({ where: { externalId } });
  if (existing) return { alert: existing, created: false };
  const dispense = await client.dispense.findUnique({ where: { id: txId }, select: { id: true, userId: true, machineId: true, liters: true, createdAt: true } });
  const machineId = dispense?.machineId || 'SIN-MAQUINA';
  const [machine, customer] = await Promise.all([
    client.machine.findUnique({ where: { id: machineId }, select: { name: true } }).catch(() => null),
    dispense?.userId ? client.user.findUnique({ where: { id: dispense.userId }, select: { id: true, name: true, email: true, phone: true } }) : null,
  ]);
  const { title, message } = stuckStartText({ machineName: machine?.name, machineId, customer, action, count, seconds });
  let alert;
  try {
    alert = await client.machineAlert.create({ data: {
      externalId, machineId, type: action === 'GAVE_UP' ? 'STUCK_MACHINE' : 'AUTO_RESET', severity: action === 'GAVE_UP' ? 'CRITICAL' : 'WARNING',
      title, message, dispenseId: dispense?.id || txId, customerUserId: dispense?.userId || null,
      data: { action, count, seconds, liters: dispense?.liters ?? null, dispenseStartedAt: dispense?.createdAt || null },
    } });
  } catch (error) {
    const again = await client.machineAlert.findUnique({ where: { externalId } });
    if (again) return { alert: again, created: false };
    throw error;
  }
  notify(alert, client).catch((error) => console.error('[alerts] Error avisando alerta', error));
  return { alert, created: true };
}

// Pieza por cambiar (filtro, membrana, UV, resina): 15 días antes, cuando ya toca o si el agua indica desgaste.
async function raiseComponentAlert(machine, item, client = prisma) {
  const level = item.status === 'DUE' ? 'DUE' : item.status === 'CHECK' ? 'CHECK' : 'SOON';
  const externalId = `PART:${machine.id}:${item.key}:${new Date(item.installedAt).toISOString().slice(0, 10)}:${level}`;
  const existing = await client.machineAlert.findUnique({ where: { externalId } });
  if (existing) return { alert: existing, created: false };
  const name = machine.name || machine.id;
  const date = new Date(item.dueAt).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'America/Mexico_City' });
  const title = level === 'DUE' ? `Toca cambiar: ${item.label} · ${name}` : level === 'CHECK' ? `Revisar ${item.label} · ${name}` : `Pronto: ${item.label} · ${name}`;
  const message = level === 'DUE' ? `${item.label} ya cumplió su vida (${item.usedDays} días de uso, ${item.liters} L despachados). Cámbiala y regístralo en Mantenimiento.`
    : level === 'CHECK' ? `${item.qualityNote}. Lleva ${item.usedDays} días de uso.`
    : `${item.label} se cambia alrededor del ${date} (faltan ${item.daysLeft} días). Compra la pieza con tiempo.`;
  let alert;
  try {
    alert = await client.machineAlert.create({ data: { externalId, machineId: machine.id, type: 'PART_' + level,
      severity: level === 'SOON' ? 'INFO' : 'WARNING', title, message,
      data: { component: item.key, usedDays: item.usedDays, lifeDays: item.lifeDays, liters: item.liters, dueAt: item.dueAt } } });
  } catch (error) {
    const again = await client.machineAlert.findUnique({ where: { externalId } });
    if (again) return { alert: again, created: false };
    throw error;
  }
  notify(alert, client).catch((error) => console.error('[alerts] aviso de pieza', error));
  return { alert, created: true };
}

module.exports = { raiseComponentAlert, raiseStuckStart, stuckStartText, raiseLowFlow, lowFlowText, listAlerts, openCount, updateAlert, notify };
