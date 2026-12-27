// src/routes/alerts.js
// Alertas de máquinas (solo administrador) y alta de notificaciones al celular del panel.
const express = require('express');
const { requireManagement, sendAccessError } = require('../utils/managementAccess');
const A = require('../utils/machineAlerts');
const push = require('../utils/push');
const hostCounter = require('../utils/hostCounter');

const router = express.Router();

function send(res, error, label) {
  if (error.statusCode && error.statusCode < 500) return sendAccessError(res, error);
  console.error(`[alerts] ${label}`, error);
  return res.status(500).json({ error: 'No se pudo completar la acción' });
}

router.get('/manage/count', requireManagement, async (req, res) => {
  try { res.set('Cache-Control', 'no-store'); return res.json({ open: await A.openCount(req.management) }); } catch (error) { return send(res, error, 'count'); }
});
router.get('/manage', requireManagement, async (req, res) => {
  try { res.set('Cache-Control', 'no-store'); return res.json({ items: await A.listAlerts(req.management, { status: req.query.status }) }); } catch (error) { return send(res, error, 'list'); }
});
router.patch('/manage/:id', requireManagement, async (req, res) => {
  try { return res.json({ alert: await A.updateAlert(req.management, req.params.id, req.body || {}) }); } catch (error) { return send(res, error, 'update'); }
});

// Piloto EVA: ventas del mes por canal (mostrador del anfitrión vs. clientes con app). Solo administrador.
router.get('/channels', requireManagement, async (req, res) => {
  try {
    if (req.management.role !== 'ADMIN') return res.status(403).json({ error: 'Solo el administrador' });
    res.set('Cache-Control', 'no-store');
    return res.json(await hostCounter.channelStats({ month: req.query.month }));
  } catch (error) { return send(res, error, 'channels'); }
});

router.get('/push/public-key', requireManagement, async (req, res) => {
  try { return res.json({ publicKey: await push.publicKey() }); } catch (error) { return send(res, error, 'public key'); }
});
router.post('/push/subscribe', requireManagement, async (req, res) => {
  try { await push.saveSubscription(req.management.userId, req.body?.subscription, req.get('user-agent')); return res.json({ ok: true }); } catch (error) { return send(res, error, 'subscribe'); }
});
router.post('/push/unsubscribe', requireManagement, async (req, res) => {
  try { await push.removeSubscription(req.management.userId, req.body?.endpoint); return res.json({ ok: true }); } catch (error) { return send(res, error, 'unsubscribe'); }
});
router.post('/push/test', requireManagement, async (req, res) => {
  try {
    const result = await push.sendToUsers([req.management.userId], { title: '🔔 Prueba de alerta Agua/24', body: 'Así te van a llegar las alertas de las máquinas.', tag: 'alert-test', url: '/water-monitor?view=alerts', requireInteraction: true });
    return res.json({ ok: true, ...result });
  } catch (error) { return send(res, error, 'test'); }
});

module.exports = router;
