'use strict';

const inventory = require('../js/safety');

const ALLOWED_STATUSES = new Set([
  'pending',
  'verified',
  'missing',
  'note',
  'cross_confirmed',
  'surplus'
]);

const roundWeight = (n) => {
  if (n === null || n === undefined || n === '') return null;
  const num = Number(String(n).trim().replace(',', '.'));
  return Number.isFinite(num) ? Math.round(num * 1000000) / 1000000 : null;
};

function createInventoryModeService({
  collection = null,
  readState = async () => ({}),
  now = () => Date.now(),
  telemetry = null
} = {}) {
  const memoryEntries = new Map();

  async function resolveCollection() {
    if (typeof collection !== 'function') return null;
    try {
      return await collection();
    } catch (_) {
      return null;
    }
  }

  function resolveSessionId(raw, state) {
    const requested = String(raw || '').trim();
    if (requested) return requested.slice(0, 80);
    const activeId = String(state?.store?.inventoryMode?.sessionId || '').trim();
    if (activeId) return activeId.slice(0, 80);
    const lastId = String(state?.store?.inventoryMode?.lastSessionId || '').trim();
    return (lastId || 'default').slice(0, 80);
  }

  function formatRows(rows) {
    const entries = {};
    const surpluses = [];
    for (const row of rows) {
      if (!row || !row.key) continue;
      const clean = { ...row };
      delete clean._id;
      if (clean.status === 'surplus' || String(clean.key).startsWith('SUP:')) {
        surpluses.push(clean);
      } else if (clean.productId) {
        entries[clean.productId] = clean;
      } else {
        entries[clean.key] = clean;
      }
    }
    return { entries, surpluses };
  }

  async function getSession(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const state = (await readState()) || {};
      const sessionId = resolveSessionId(req.query?.sessionId, state);
      const col = await resolveCollection();
      let rows = [];
      if (col && typeof col.find === 'function') {
        rows = await col.find({ sessionId }).sort({ updatedAt: -1 }).toArray();
      } else {
        rows = [...memoryEntries.values()]
          .filter((r) => r.sessionId === sessionId)
          .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
      }
      const { entries, surpluses } = formatRows(rows);
      res.json({
        ok: true,
        sessionId,
        mode: state?.store?.inventoryMode || { active: false },
        entries,
        surpluses
      });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || 'No se pudo cargar la sesión de inventario.' });
    }
  }

  async function saveMark(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const user = req.inventoryUser || req.telemetryUser;
      if (!user) {
        return res.status(401).json({ error: 'Sesión expirada.' });
      }
      const state = (await readState()) || {};
      const body = req.body || {};
      const sessionId = resolveSessionId(body.sessionId, state);
      const status = String(body.status || '').trim();
      if (!ALLOWED_STATUSES.has(status)) {
        return res.status(400).json({ error: 'Estado de conteo inválido.' });
      }

      const productId = body.productId ? String(body.productId).trim().slice(0, 120) : null;
      const sku = String(body.sku || '').trim().slice(0, 80);
      const normSku = inventory.sku(sku);
      const bodyKey = body.key ? String(body.key).trim().slice(0, 120) : '';
      const key = status === 'pending' && bodyKey
        ? bodyKey
        : (status === 'surplus' || !productId
          ? `SUP:${normSku || productId || Date.now()}`
          : productId);

      if (!key || (!productId && !normSku && !bodyKey)) {
        return res.status(400).json({ error: 'Debes indicar el producto o código SKU.' });
      }

      const note = String(body.note || '').trim().slice(0, 400);
      const crossSku = String(body.crossSku || '').trim().slice(0, 80);
      const actualGrams = body.actualGrams === null || body.actualGrams === undefined || body.actualGrams === ''
        ? null
        : roundWeight(body.actualGrams);
      const expectedGrams = roundWeight(body.expectedGrams);
      const expectedUnits = Number.isFinite(Number(body.expectedUnits)) ? Number(body.expectedUnits) : null;
      const timestamp = now();
      const memKey = `${sessionId}::${key}`;
      const col = await resolveCollection();

      if (status === 'pending' && !note && actualGrams === null && !crossSku) {
        if (col && typeof col.deleteOne === 'function') {
          await col.deleteOne({ sessionId, key });
        } else {
          memoryEntries.delete(memKey);
        }
        return res.json({
          ok: true,
          cleared: true,
          sessionId,
          entry: { sessionId, key, productId, sku, status: 'pending', updatedAt: timestamp }
        });
      }

      const doc = {
        sessionId,
        key,
        productId,
        sku,
        normSku,
        productName: String(body.productName || '').trim().slice(0, 180),
        category: String(body.category || '').trim().slice(0, 80),
        categoryName: String(body.categoryName || '').trim().slice(0, 80),
        measureType: String(body.measureType || '').trim().slice(0, 30),
        status,
        expectedGrams,
        actualGrams,
        expectedUnits,
        note,
        crossSku,
        updatedAt: timestamp,
        updatedById: user.id,
        updatedByName: user.name || user.email || 'Super Admin'
      };

      if (col && typeof col.updateOne === 'function') {
        await col.updateOne({ sessionId, key }, { $set: doc }, { upsert: true });
      } else {
        memoryEntries.set(memKey, doc);
      }

      if (telemetry && typeof telemetry.record === 'function' && status !== 'verified') {
        telemetry.record({
          category: 'inventory_mode',
          eventType: `INVENTORY_MARK_${status.toUpperCase()}`,
          severity: status === 'missing' || status === 'surplus' ? 'warning' : 'info',
          actor: { id: user.id, name: user.name, role: user.role },
          summary: `Modo Inventario [${status}] SKU ${sku || productId}${note ? ` — ${note}` : ''}`,
          skus: sku ? [sku] : [],
          details: { sessionId, productId, sku, status, expectedGrams, actualGrams, crossSku, note },
          req
        });
      }

      res.json({ ok: true, sessionId, entry: doc });
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message || 'No se pudo guardar la marca de inventario.' });
    }
  }

  return {
    getSession,
    saveMark,
    get memoryCount() {
      return memoryEntries.size;
    }
  };
}

module.exports = {
  createInventoryModeService,
  ALLOWED_STATUSES
};
