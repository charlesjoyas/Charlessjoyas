'use strict';

const crypto = require('crypto');
const inventory = require('../js/safety');

const BULK_LOT_SKUS = new Set(['1265', '1266', 'cad 001', '2026', '2027']);
const WATCHED_PRODUCT_FIELDS = [
  'sku',
  'name',
  'measureType',
  'weightUnit',
  'unit',
  'pieceWeight',
  'weight',
  'stock',
  'cost',
  'price',
  'status',
  'category',
  'categoryName'
];

const CLIENT_ALLOWED_EVENTS = new Set([
  'POS_CART_ADD',
  'POS_CART_REMOVE',
  'POS_CART_CLEAR',
  'POS_CART_QTY_CHANGE',
  'POS_PRICE_EDIT',
  'POS_CHECKOUT_ATTEMPT',
  'POS_CHECKOUT_FAILED',
  'POS_BULK_LOT_USED',
  'POS_BELOW_COST',
  'RECEIPT_PRINT',
  'PDF_EXPORT'
]);

const MAX_MEMORY_EVENTS = 1000;

function colombiaIsoDate(ts) {
  const adjusted = new Date(Number(ts) - 5 * 3600 * 1000);
  return adjusted.toISOString().slice(0, 10);
}

function normSku(value) {
  return inventory.sku(value);
}

function extractSkus(values = []) {
  const seen = new Set();
  for (const val of values) {
    const raw = String(val || '').trim();
    if (!raw) continue;
    seen.add(raw);
    const n = normSku(raw);
    if (n && n !== raw.toLowerCase()) seen.add(n);
  }
  return [...seen].slice(0, 40);
}

function isBulkLotSku(sku, name = '') {
  const n = normSku(sku);
  return BULK_LOT_SKUS.has(n) || /\blote\b/i.test(String(name || ''));
}

function moneyCop(value) {
  const n = Math.round(Number(value) || 0);
  return '$ ' + n.toLocaleString('es-CO');
}

function safeReqMeta(req) {
  if (!req || typeof req !== 'object') return {};
  const headers = req.headers || {};
  const fwd = String(headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.ip || req.socket?.remoteAddress || '';
  const ua = String(headers['user-agent'] || '').slice(0, 180);
  return {
    ip: String(ip).slice(0, 64),
    userAgent: ua
  };
}

function sanitizeValue(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[truncated]';
  if (typeof value === 'string') return value.length > 400 ? value.slice(0, 400) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => sanitizeValue(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(value)) {
      if (count >= 30) break;
      if (/password|hash|secret|cookie|apikey|token|authorization/i.test(k)) continue;
      out[k] = sanitizeValue(v, depth + 1);
      count++;
    }
    return out;
  }
  return String(value).slice(0, 120);
}

function diffProduct(before, after) {
  const diffs = [];
  for (const field of WATCHED_PRODUCT_FIELDS) {
    const a = before ? before[field] : undefined;
    const b = after ? after[field] : undefined;
    if (String(a ?? '') !== String(b ?? '') && !(Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Number(a) === Number(b))) {
      diffs.push({ field, before: a ?? null, after: b ?? null });
    }
  }
  return diffs;
}

function createTelemetryService({ collection, enabled = true, background, now = Date.now, retentionDays = 365 } = {}) {
  const memoryEvents = [];

  const dispatch = (job) => {
    try {
      const p = Promise.resolve().then(job).catch(() => {});
      if (typeof background === 'function') background(p);
    } catch (_) {}
  };

  async function writeEvent(doc) {
    if (!enabled) return;
    memoryEvents.unshift(doc);
    if (memoryEvents.length > MAX_MEMORY_EVENTS) memoryEvents.length = MAX_MEMORY_EVENTS;
    if (typeof collection === 'function') {
      try {
        const col = await collection();
        if (col && typeof col.insertOne === 'function') {
          await col.insertOne(doc);
        }
      } catch (_) {
        // Telemetry storage outage must never affect business operations.
      }
    }
  }

  function buildDoc(payload) {
    const ts = Number(payload.timestamp) || now();
    return {
      id: payload.id || crypto.randomUUID(),
      timestamp: ts,
      isoDate: colombiaIsoDate(ts),
      expiresAt: new Date(ts + retentionDays * 86400 * 1000),
      source: payload.source === 'client' ? 'client' : 'server',
      category: String(payload.category || 'other'),
      eventType: String(payload.eventType || 'EVENT'),
      severity: ['info', 'warn', 'critical'].includes(payload.severity) ? payload.severity : 'info',
      actorId: payload.actorId ? String(payload.actorId) : null,
      actorName: payload.actorName ? String(payload.actorName).slice(0, 120) : 'Sistema / Anónimo',
      actorRole: payload.actorRole ? String(payload.actorRole).slice(0, 60) : '',
      shiftId: payload.shiftId ? String(payload.shiftId) : null,
      skus: extractSkus(payload.skus || []),
      txId: payload.txId ? String(payload.txId) : null,
      operationId: payload.operationId ? String(payload.operationId) : null,
      statusCode: Number.isFinite(Number(payload.statusCode)) ? Number(payload.statusCode) : null,
      error: payload.error ? String(payload.error).slice(0, 300) : null,
      summary: String(payload.summary || payload.eventType || '').slice(0, 500),
      details: sanitizeValue(payload.details || {})
    };
  }

  function record(payload) {
    if (!enabled) return;
    const doc = buildDoc(payload);
    dispatch(() => writeEvent(doc));
  }

  function summarizeStateFailure({ endpoint, actor, reqBody, previous, err, reqMeta }) {
    const events = [];
    const status = Number(err?.status) || 503;
    const errMsg = err?.status ? err.message : (err?.message || 'Error interno de guardado');
    const shiftId = previous?.cashShiftLog?.shiftId || null;

    if (endpoint === '/api/data' && reqBody?.data && previous) {
      const prevTxIds = new Set((previous.recentTransactions || []).map((t) => t.id));
      const nextTxs = Array.isArray(reqBody.data.recentTransactions) ? reqBody.data.recentTransactions : [];
      const attemptedTxs = nextTxs.filter((t) => t && !prevTxIds.has(t.id));

      if (attemptedTxs.length > 0) {
        for (const tx of attemptedTxs) {
          const items = Array.isArray(tx.items) ? tx.items : [];
          const skus = items.map((i) => i.sku).filter(Boolean);
          events.push({
            source: 'server',
            category: 'failure',
            eventType: 'SERVER_TX_REJECTED',
            severity: 'critical',
            actorId: actor?.id || null,
            actorName: actor?.name || tx.cashier || 'Desconocido',
            actorRole: actor?.role || '',
            shiftId: tx.shiftId || shiftId,
            skus,
            txId: tx.id || null,
            statusCode: status,
            error: errMsg,
            summary: `Venta rechazada (${status}) por ${actor?.name || tx.cashier || 'cajero'}: ${moneyCop(tx.total)} [${skus.join(', ') || 'sin SKU'}] — ${errMsg}`,
            details: {
              endpoint,
              paymentMethod: tx.paymentMethod,
              total: tx.total,
              customer: tx.customer,
              items: items.map((i) => ({ sku: i.sku, name: i.name, qty: i.qty, price: i.price, total: i.total })),
              ...reqMeta
            }
          });
        }
        return events;
      }
    }

    if (endpoint === '/api/operations') {
      const opType = reqBody?.type || 'unknown';
      const args = reqBody?.args || {};
      const skus = [args.sku, args.productSku].filter(Boolean);
      events.push({
        source: 'server',
        category: 'failure',
        eventType: 'SERVER_OP_REJECTED',
        severity: 'critical',
        actorId: actor?.id || null,
        actorName: actor?.name || 'Desconocido',
        actorRole: actor?.role || '',
        shiftId,
        skus,
        operationId: reqBody?.operationId || null,
        txId: args.txId || args.saleId || null,
        statusCode: status,
        error: errMsg,
        summary: `Operación ${opType} rechazada (${status}) por ${actor?.name || 'usuario'}${skus.length ? ` [SKU ${skus.join(', ')}]` : ''} — ${errMsg}`,
        details: { endpoint, opType, args: sanitizeValue(args), ...reqMeta }
      });
      return events;
    }

    events.push({
      source: 'server',
      category: 'failure',
      eventType: 'SERVER_STATE_REJECTED',
      severity: status === 409 ? 'warn' : 'critical',
      actorId: actor?.id || null,
      actorName: actor?.name || 'Desconocido',
      actorRole: actor?.role || '',
      shiftId,
      statusCode: status,
      error: errMsg,
      summary: `Guardado rechazado (${status}) en ${endpoint} por ${actor?.name || 'usuario'} — ${errMsg}`,
      details: { endpoint, ...reqMeta }
    });
    return events;
  }

  function summarizeStateCommit({ endpoint, actor, previous, next, operationType, operationArgs, audit, reqMeta }) {
    const events = [];
    if (!previous || !next) return events;
    const shiftId = next.cashShiftLog?.shiftId || previous.cashShiftLog?.shiftId || null;

    // 1. Product creations, deletions & field-level diffs (skip pure stock deductions already tied to a sale)
    const prevProds = new Map((previous.products || []).map((p) => [p.id, p]));
    const nextProds = new Map((next.products || []).map((p) => [p.id, p]));

    const prevTxIds = new Set((previous.recentTransactions || []).map((t) => t.id));
    const newSales = (next.recentTransactions || []).filter((t) => t && !prevTxIds.has(t.id));
    const soldProdIds = new Set();
    for (const tx of newSales) {
      for (const it of tx.items || []) if (it.id) soldProdIds.add(it.id);
    }

    for (const [id, p] of nextProds) {
      if (!prevProds.has(id)) {
        events.push({
          source: 'server',
          category: 'catalog',
          eventType: 'PRODUCT_CREATED',
          severity: 'info',
          actorId: actor?.id || null,
          actorName: actor?.name || 'Usuario',
          actorRole: actor?.role || '',
          shiftId,
          skus: [p.sku],
          operationId: audit?.id || null,
          summary: `Producto creado SKU ${p.sku}: ${p.name} (${p.pieceWeight || p.stock || 0} ${p.unit || 'g'}) por ${actor?.name || 'usuario'}`,
          details: { endpoint, operationType, product: { id: p.id, sku: p.sku, name: p.name, measureType: p.measureType, pieceWeight: p.pieceWeight, stock: p.stock, cost: p.cost, supplier: p.supplier }, ...reqMeta }
        });
      } else {
        const before = prevProds.get(id);
        const diffs = diffProduct(before, p);
        // Ignore pure stock/status reduction caused solely by a sale in the same commit
        const nonSaleDiffs = soldProdIds.has(id)
          ? diffs.filter((d) => !['stock', 'status'].includes(d.field))
          : diffs;
        if (nonSaleDiffs.length > 0) {
          const isIdentityChange = nonSaleDiffs.some((d) => ['name', 'sku', 'pieceWeight', 'weight', 'measureType'].includes(d.field));
          events.push({
            source: 'server',
            category: 'catalog',
            eventType: 'PRODUCT_MODIFIED',
            severity: isIdentityChange ? 'warn' : 'info',
            actorId: actor?.id || null,
            actorName: actor?.name || 'Usuario',
            actorRole: actor?.role || '',
            shiftId,
            skus: [before.sku, p.sku],
            operationId: audit?.id || null,
            summary: `Producto modificado SKU ${p.sku} (${p.name}): ${nonSaleDiffs.map((d) => `${d.field}: ${d.before} → ${d.after}`).join('; ')}`,
            details: { endpoint, operationType, productId: id, diffs: nonSaleDiffs, ...reqMeta }
          });
        }
      }
    }
    for (const [id, before] of prevProds) {
      if (!nextProds.has(id)) {
        events.push({
          source: 'server',
          category: 'catalog',
          eventType: 'PRODUCT_DELETED',
          severity: 'critical',
          actorId: actor?.id || null,
          actorName: actor?.name || 'Usuario',
          actorRole: actor?.role || '',
          shiftId,
          skus: [before.sku],
          operationId: audit?.id || null,
          summary: `Producto ELIMINADO SKU ${before.sku} (${before.name}, stock ${before.stock}) por ${actor?.name || 'usuario'}`,
          details: { endpoint, operationType, deletedProduct: { id: before.id, sku: before.sku, name: before.name, stock: before.stock, pieceWeight: before.pieceWeight }, ...reqMeta }
        });
      }
    }

    // 2. New sales (flag below-cost or bulk-lot usage automatically)
    for (const tx of newSales) {
      const items = Array.isArray(tx.items) ? tx.items : [];
      const skus = items.map((i) => i.sku).filter(Boolean);
      const belowCostItems = items.filter((i) => Number(i.cost) > 0 && Number(i.price) > 0 && Number(i.price) < Number(i.cost));
      const bulkItems = items.filter((i) => isBulkLotSku(i.sku, i.name));
      const severity = belowCostItems.length > 0 || bulkItems.length > 0 ? 'warn' : 'info';
      const category = bulkItems.length > 0 ? 'bulk_lot' : 'sale';
      const flags = [];
      if (belowCostItems.length > 0) flags.push(`BAJO COSTO (${belowCostItems.map((i) => i.sku).join(',')})`);
      if (bulkItems.length > 0) flags.push(`LOTE (${bulkItems.map((i) => i.sku).join(',')})`);
      events.push({
        source: 'server',
        category,
        eventType: 'SALE_COMMITTED',
        severity,
        actorId: actor?.id || null,
        actorName: actor?.name || tx.cashier || 'Cajero',
        actorRole: actor?.role || '',
        shiftId: tx.shiftId || shiftId,
        skus,
        txId: tx.id,
        summary: `Venta ${tx.id} por ${moneyCop(tx.total)} (${tx.paymentMethod}) — SKUs: ${skus.join(', ')}${flags.length ? ` [${flags.join(' | ')}]` : ''}`,
        details: {
          endpoint,
          customer: tx.customer,
          total: tx.total,
          paymentMethod: tx.paymentMethod,
          items: items.map((i) => ({ sku: i.sku, name: i.name, qty: i.qty, unit: i.unit, price: i.price, cost: i.cost, total: i.total })),
          ...reqMeta
        }
      });
    }

    // 3. Shift open/close changes
    const prevShift = previous.cashShiftLog || {};
    const nextShift = next.cashShiftLog || {};
    if (prevShift.shiftId !== nextShift.shiftId || prevShift.status !== nextShift.status) {
      if (nextShift.shiftId) {
        const isClosed = nextShift.status === 'Cerrado';
        const diff = Number(nextShift.difference || 0);
        events.push({
          source: 'server',
          category: 'shift',
          eventType: isClosed ? 'SHIFT_CLOSED' : 'SHIFT_OPENED',
          severity: isClosed && Math.abs(diff) > 100 ? 'critical' : 'info',
          actorId: actor?.id || null,
          actorName: actor?.name || 'Cajero',
          actorRole: actor?.role || '',
          shiftId: nextShift.shiftId,
          summary: isClosed
            ? `Turno ${nextShift.shiftId} CERRADO por ${actor?.name || nextShift.closedBy || 'usuario'} (Diferencia: ${moneyCop(diff)})`
            : `Turno ${nextShift.shiftId} ABIERTO por ${actor?.name || nextShift.openedBy || 'usuario'} (Base: ${moneyCop(nextShift.openingCash)})`,
          details: { endpoint, shiftId: nextShift.shiftId, status: nextShift.status, openingCash: nextShift.openingCash, closingCash: nextShift.closingCash, difference: nextShift.difference, ...reqMeta }
        });
      }
    }

    // 4. Server documented operations (reversals, purchases, expenses, payments)
    if (endpoint === '/api/operations' && operationType) {
      const skus = [operationArgs?.sku, operationArgs?.productSku].filter(Boolean);
      const isRiskyOp = ['reverseSale', 'reversePurchase', 'voidExpense', 'voidSupplierPayment', 'adjustSupplierDebt', 'editPurchase', 'editExpense'].includes(operationType);
      events.push({
        source: 'server',
        category: operationType.includes('Purchase') ? 'purchase' : 'other',
        eventType: `OP_${operationType.toUpperCase()}`,
        severity: isRiskyOp ? 'warn' : 'info',
        actorId: actor?.id || null,
        actorName: actor?.name || 'Usuario',
        actorRole: actor?.role || '',
        shiftId,
        skus,
        operationId: audit?.id || null,
        txId: operationArgs?.txId || operationArgs?.saleId || null,
        summary: `Operación ${operationType} ejecutada por ${actor?.name || 'usuario'}${skus.length ? ` [SKU ${skus.join(', ')}]` : ''}`,
        details: { operationType, args: sanitizeValue(operationArgs), reason: audit?.reason, ...reqMeta }
      });
    }

    return events;
  }

  function fromStateEvent(evt) {
    if (!enabled || !evt) return;
    try {
      const reqMeta = safeReqMeta(evt.req);
      if (evt.kind === 'auth.login.failed') {
        record({
          source: 'server',
          category: 'auth',
          eventType: 'AUTH_LOGIN_FAILED',
          severity: 'warn',
          actorName: evt.identity || 'Desconocido',
          statusCode: evt.status || 401,
          error: evt.error,
          summary: `Intento de login fallido para "${evt.identity || '?'}" (${evt.status || 401})`,
          details: { identity: evt.identity, ...reqMeta }
        });
        return;
      }
      if (evt.kind === 'auth.login.success') {
        record({
          source: 'server',
          category: 'auth',
          eventType: 'AUTH_LOGIN_SUCCESS',
          severity: 'info',
          actorId: evt.user?.id,
          actorName: evt.user?.name,
          actorRole: evt.user?.role,
          summary: `Inicio de sesión: ${evt.user?.name} (${evt.user?.role})`,
          details: reqMeta
        });
        return;
      }
      if (evt.kind === 'auth.logout') {
        record({
          source: 'server',
          category: 'auth',
          eventType: 'AUTH_LOGOUT',
          severity: 'info',
          actorId: evt.user?.id,
          actorName: evt.user?.name,
          actorRole: evt.user?.role,
          summary: `Cierre de sesión: ${evt.user?.name}`,
          details: reqMeta
        });
        return;
      }
      if (evt.kind === 'state.commit') {
        const list = summarizeStateCommit({ ...evt, reqMeta });
        for (const item of list) record(item);
        return;
      }
      if (evt.kind === 'state.failure') {
        const list = summarizeStateFailure({ ...evt, reqMeta });
        for (const item of list) record(item);
      }
    } catch (_) {
      // Never propagate telemetry faults.
    }
  }

  async function ingest(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const user = req.telemetryUser;
      const body = req.body || {};
      const eventType = String(body.eventType || '').trim();
      if (!CLIENT_ALLOWED_EVENTS.has(eventType)) {
        res.status(202).json({ ok: true, ignored: true });
        return;
      }
      const rawSkus = Array.isArray(body.skus) ? body.skus : (body.sku ? [body.sku] : []);
      const categoryMap = {
        POS_CART_ADD: 'cart',
        POS_CART_REMOVE: 'cart',
        POS_CART_CLEAR: 'cart',
        POS_CART_QTY_CHANGE: 'cart',
        POS_PRICE_EDIT: 'cart',
        POS_CHECKOUT_ATTEMPT: 'sale',
        POS_CHECKOUT_FAILED: 'failure',
        POS_BULK_LOT_USED: 'bulk_lot',
        POS_BELOW_COST: 'cart',
        RECEIPT_PRINT: 'print',
        PDF_EXPORT: 'print'
      };
      const defaultSeverity =
        eventType === 'POS_CHECKOUT_FAILED' ? 'critical'
        : ['POS_CART_REMOVE', 'POS_CART_CLEAR', 'POS_BULK_LOT_USED', 'POS_BELOW_COST', 'POS_PRICE_EDIT'].includes(eventType) ? 'warn'
        : 'info';
      record({
        source: 'client',
        category: body.category || categoryMap[eventType] || 'other',
        eventType,
        severity: body.severity || defaultSeverity,
        actorId: user?.id || null,
        actorName: user?.name || 'Cajero',
        actorRole: user?.role || '',
        shiftId: body.shiftId || req.telemetryState?.cashShiftLog?.shiftId || null,
        skus: rawSkus,
        txId: body.txId || null,
        statusCode: body.statusCode || null,
        error: body.error || null,
        summary: body.summary || eventType,
        details: { ...(typeof body.details === 'object' && body.details ? body.details : {}), ...safeReqMeta(req) }
      });
    } catch (_) {}
    res.status(202).json({ ok: true });
  }

  async function query(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const q = req.query || {};
      const limit = Math.min(300, Math.max(10, parseInt(q.limit, 10) || 120));
      const skuFilter = String(q.sku || '').trim();
      const actorFilter = String(q.actor || '').trim().toLowerCase();
      const categoryFilter = String(q.category || '').trim();
      const severityFilter = String(q.severity || '').trim();
      const searchFilter = String(q.q || '').trim().toLowerCase();
      const fromFilter = String(q.from || '').trim();
      const toFilter = String(q.to || '').trim();

      const filterObj = {};
      if (categoryFilter && categoryFilter !== 'ALL') filterObj.category = categoryFilter;
      if (severityFilter && severityFilter !== 'ALL') filterObj.severity = severityFilter;
      if (fromFilter || toFilter) {
        filterObj.isoDate = {};
        if (fromFilter) filterObj.isoDate.$gte = fromFilter;
        if (toFilter) filterObj.isoDate.$lte = toFilter;
      }
      if (skuFilter) {
        const n = normSku(skuFilter);
        filterObj.skus = { $in: [skuFilter, skuFilter.toUpperCase(), n] };
      }
      if (actorFilter) {
        const safeActor = actorFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filterObj.actorName = new RegExp(safeActor, 'i');
      }

      let rows = [];
      if (typeof collection === 'function') {
        try {
          const col = await collection();
          if (col && typeof col.find === 'function') {
            rows = await col.find(filterObj).sort({ timestamp: -1 }).limit(Math.max(limit * 3, 500)).toArray();
          }
        } catch (_) {
          rows = [];
        }
      }
      if (!rows.length && memoryEvents.length) {
        rows = memoryEvents.slice();
      }

      const filtered = rows.filter((ev) => {
        if (categoryFilter && categoryFilter !== 'ALL' && ev.category !== categoryFilter) return false;
        if (severityFilter && severityFilter !== 'ALL' && ev.severity !== severityFilter) return false;
        if (fromFilter && String(ev.isoDate || '') < fromFilter) return false;
        if (toFilter && String(ev.isoDate || '') > toFilter) return false;
        if (skuFilter) {
          const n = normSku(skuFilter);
          const hasSku = (ev.skus || []).some((s) => normSku(s) === n || String(s).toLowerCase() === skuFilter.toLowerCase());
          if (!hasSku && !String(ev.summary || '').toLowerCase().includes(skuFilter.toLowerCase())) return false;
        }
        if (actorFilter) {
          const matchActor = String(ev.actorName || '').toLowerCase().includes(actorFilter) || String(ev.actorId || '').toLowerCase().includes(actorFilter);
          if (!matchActor) return false;
        }
        if (searchFilter) {
          const hay = `${ev.summary || ''} ${ev.actorName || ''} ${ev.eventType || ''} ${(ev.skus || []).join(' ')} ${ev.error || ''} ${ev.txId || ''}`.toLowerCase();
          if (!hay.includes(searchFilter)) return false;
        }
        return true;
      });

      const stats = {
        totalMatched: filtered.length,
        failures: filtered.filter((e) => e.category === 'failure' || e.severity === 'critical').length,
        cartAbandons: filtered.filter((e) => ['POS_CART_REMOVE', 'POS_CART_CLEAR'].includes(e.eventType)).length,
        catalogDiffs: filtered.filter((e) => e.category === 'catalog').length,
        bulkLotUses: filtered.filter((e) => e.category === 'bulk_lot' || e.eventType === 'POS_BULK_LOT_USED').length
      };

      res.json({
        events: filtered.slice(0, limit).map((e) => {
          const copy = { ...e };
          delete copy._id;
          return copy;
        }),
        stats
      });
    } catch (err) {
      res.status(500).json({ error: 'No se pudo consultar la telemetría.' });
    }
  }

  return {
    record,
    fromStateEvent,
    ingest,
    query,
    get memoryCount() {
      return memoryEvents.length;
    }
  };
}

module.exports = {
  createTelemetryService,
  isBulkLotSku,
  diffProduct
};
