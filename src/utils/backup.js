// src/utils/backup.js
// Respaldo diario gratis de la base de datos: copia todas las tablas de la app a un JSON
// comprimido y lo manda por correo a los administradores. No sustituye los respaldos del plan
// Pro de Supabase, pero deja una copia fuera del proveedor por si algo se borra.
const zlib = require('zlib');

const db = () => require('../db').prisma;
// Claves del servidor (p. ej. las de notificaciones): no salen en un correo.
const SKIP_MODELS = new Set(['AppSecret']);
const MARK_KEY = 'backup:lastDay';
const RUN_EVERY_MS = 60 * 60 * 1000;
const SEND_FROM_HOUR_MX = 3; // de madrugada, con el día anterior completo
const PAGE = 1000;

function delegateName(model) { return model.charAt(0).toLowerCase() + model.slice(1); }

function modelNames() {
  const { Prisma } = require('@prisma/client');
  return Object.values(Prisma.ModelName || {}).filter((name) => !SKIP_MODELS.has(name));
}

function mxDay(now = new Date()) {
  return new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function readAll(delegate) {
  const rows = [];
  for (let skip = 0; ; skip += PAGE) {
    const page = await delegate.findMany({ skip, take: PAGE });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function exportDatabase(client = db(), now = new Date(), models = modelNames()) {
  const tables = {};
  const counts = {};
  for (const model of models.filter((name) => !SKIP_MODELS.has(name))) {
    const delegate = client[delegateName(model)];
    if (!delegate?.findMany) continue;
    try {
      tables[model] = await readAll(delegate);
      counts[model] = tables[model].length;
    } catch (error) {
      if (error?.code === 'P2021') continue; // tabla aún no creada
      throw error;
    }
  }
  const json = JSON.stringify({ app: 'Agua/24 EVA', createdAt: now.toISOString(), counts, tables }, (key, value) => (typeof value === 'bigint' ? value.toString() : value));
  return { gzip: zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 }), counts, rawBytes: Buffer.byteLength(json) };
}

function mxHour(now = new Date()) {
  return new Date(now.getTime() - 6 * 60 * 60 * 1000).getUTCHours();
}

async function sendDailyBackup(now = new Date(), { force = false } = {}, client = db()) {
  const day = mxDay(now);
  if (!force) {
    if (mxHour(now) < SEND_FROM_HOUR_MX) return { skipped: true, reason: 'antes de las 3 a.m.', day };
    const mark = await client.appSecret.findUnique({ where: { key: MARK_KEY } });
    if (mark?.value === day) return { skipped: true, day };
  }
  const { adminUserIds } = require('./push');
  const { sendEmail } = require('./email');
  const ids = await adminUserIds(client);
  const users = ids.length ? await client.user.findMany({ where: { id: { in: ids } }, select: { email: true } }) : [];
  const to = [...new Set(users.map((user) => user.email).filter(Boolean))];
  if (!to.length) return { skipped: true, reason: 'sin administradores', day };

  const { gzip, counts, rawBytes } = await exportDatabase(client, now);
  const lines = Object.entries(counts).filter(([, n]) => n > 0).map(([name, n]) => `- ${name}: ${n}`).join('\n');
  await sendEmail({
    to: to.join(','),
    subject: `Respaldo diario Agua/24 · ${day}`,
    text: `Respaldo diario de la base de datos de la app (${(gzip.length / 1024).toFixed(0)} KB comprimido, ${(rawBytes / 1024 / 1024).toFixed(1)} MB sin comprimir).\n\n`
      + 'Guarda este correo: el archivo adjunto tiene una copia de saldos, despachos, cortes, bitácoras y el resto de las tablas. '
      + 'No lo reenvíes: trae datos de clientes.\n\nRegistros por tabla:\n' + lines,
    attachments: [{ filename: `respaldo-agua24-${day}.json.gz`, content: gzip, contentType: 'application/gzip' }],
  });
  await client.appSecret.upsert({ where: { key: MARK_KEY }, create: { key: MARK_KEY, value: day }, update: { value: day } });
  return { sent: true, day, bytes: gzip.length, to: to.length };
}

function startBackupJob() {
  const run = () => sendDailyBackup().then((out) => { if (out?.sent) console.log('[backup] Respaldo diario enviado', out.day, out.bytes); })
    .catch((error) => { if (error?.code !== 'P2021') console.error('[backup]', error); });
  setTimeout(run, 5 * 60 * 1000);
  return setInterval(run, RUN_EVERY_MS);
}

module.exports = { exportDatabase, sendDailyBackup, startBackupJob, mxDay, mxHour, modelNames, SKIP_MODELS };
