// src/utils/push.js
// Notificaciones al celular (Web Push) para el panel de Agua/24. Las claves VAPID las genera
// el propio servidor la primera vez y las guarda en AppSecret: nadie tiene que teclearlas.
const webpush = require('web-push');
const { prisma } = require('../db');

const VAPID_KEY = 'vapid';
const SUBJECT = process.env.PUSH_CONTACT || 'https://agua24.com.mx';
let cached = null;

async function vapidKeys(client = prisma) {
  if (cached) return cached;
  let row = await client.appSecret.findUnique({ where: { key: VAPID_KEY } });
  if (!row) {
    const keys = webpush.generateVAPIDKeys();
    try {
      row = await client.appSecret.create({ data: { key: VAPID_KEY, value: JSON.stringify(keys) } });
    } catch (error) {
      // Otro proceso las creó al mismo tiempo: se usan esas.
      row = await client.appSecret.findUnique({ where: { key: VAPID_KEY } });
      if (!row) throw error;
    }
  }
  cached = JSON.parse(row.value);
  return cached;
}

async function publicKey(client = prisma) {
  return (await vapidKeys(client)).publicKey;
}

function cleanSubscription(input) {
  const sub = input && typeof input === 'object' ? input : {};
  const endpoint = String(sub.endpoint || '').trim();
  const p256dh = String(sub.keys?.p256dh || '').trim();
  const auth = String(sub.keys?.auth || '').trim();
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth || p256dh.length > 300 || auth.length > 100) {
    throw Object.assign(new Error('Suscripción de notificaciones inválida'), { statusCode: 400 });
  }
  return { endpoint, p256dh, auth };
}

async function saveSubscription(userId, input, userAgent, client = prisma) {
  const sub = cleanSubscription(input);
  const ua = userAgent ? String(userAgent).slice(0, 300) : null;
  return client.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    create: { userId, ...sub, userAgent: ua },
    update: { userId, p256dh: sub.p256dh, auth: sub.auth, userAgent: ua },
  });
}

async function removeSubscription(userId, endpoint, client = prisma) {
  return client.pushSubscription.deleteMany({ where: { userId, endpoint: String(endpoint || '') } });
}

async function sendToUsers(userIds, payload, client = prisma) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return { sent: 0, failed: 0, devices: 0 };
  const subs = await client.pushSubscription.findMany({ where: { userId: { in: ids } } });
  if (!subs.length) return { sent: 0, failed: 0, devices: 0 };
  const keys = await vapidKeys(client);
  const body = JSON.stringify(payload);
  let sent = 0, failed = 0;
  await Promise.all(subs.map(async (sub) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body, {
        TTL: 6 * 60 * 60, urgency: 'high', vapidDetails: { subject: SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
      });
      sent += 1;
      await client.pushSubscription.update({ where: { id: sub.id }, data: { lastSuccessAt: new Date() } }).catch(() => {});
    } catch (error) {
      failed += 1;
      // 404/410: el celular quitó el permiso o desinstaló; se borra.
      if (error?.statusCode === 404 || error?.statusCode === 410) await client.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
      else console.error('[push] Error enviando notificación', error?.statusCode || '', error?.body || error?.message);
    }
  }));
  return { sent, failed, devices: subs.length };
}

async function adminUserIds(client = prisma) {
  const admins = await client.user.findMany({ where: { role: 'ADMIN', managementAccessActive: true }, select: { id: true } });
  const bootstrap = String(process.env.ADMIN_CLERK_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
  return [...new Set([...admins.map((admin) => admin.id), ...bootstrap])];
}

async function sendToAdmins(payload, client = prisma) {
  return sendToUsers(await adminUserIds(client), payload, client);
}

module.exports = { publicKey, saveSubscription, removeSubscription, sendToUsers, sendToAdmins, adminUserIds, cleanSubscription };
