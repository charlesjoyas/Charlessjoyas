'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTelemetryService } = require('../lib/telemetry');
const { createStateApi } = require('../lib/state-api');
const { browserHarness, product, clone } = require('./helpers');

function setupWithTelemetry({ failStorage = false } = {}) {
  const { seed } = browserHarness();
  seed.products = [
    product({ id: 'P1', sku: '891', name: 'ARO TREBOL VC 1', measureType: 'Unidades', weightUnit: 'u.', unit: 'u.', pieceWeight: 7.38, weight: 7.38, stock: 1, cost: 400000, price: 0 }),
    product({ id: 'P2', sku: '1265', name: 'anillos Gucci', measureType: 'Pesaje', weightUnit: 'g', unit: 'g', pieceWeight: 0, weight: 0, stock: 5, cost: 350000, price: 420000 })
  ];
  seed.cashShiftLog = { status: 'Abierto', shiftId: 'SHIFT-TEL-1', openingCash: 100000 };
  let state = clone(seed);

  const telemetry = createTelemetryService({
    collection: async () => {
      if (failStorage) throw new Error('Telemetry disk full');
      return null; // uses in-memory store safely
    },
    enabled: true
  });

  const api = createStateApi({
    read: async () => clone(state),
    compareAndSwap: async (base, next) => {
      if (base !== state.updatedAt) return false;
      state = clone(next);
      return true;
    },
    secret: 'test-only-signing-secret-more-than-32-characters',
    onTelemetry: telemetry.fromStateEvent
  });

  const call = async (handler, body = {}, session = '', query = {}, method = null) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = clone(data); return this; }
    };
    const isGet = method ? method === 'GET' : ['get', 'session', 'query'].includes(handler);
    const fn = handler === 'ingest'
      ? (req, r) => api.authorizeTelemetry(req, r, () => telemetry.ingest(req, r))
      : handler === 'query'
        ? (req, r) => api.authorizeSuperTelemetry(req, r, () => telemetry.query(req, r))
        : api[handler];
    await fn({
      method: isGet ? 'GET' : 'POST',
      ip: '127.0.0.1',
      headers: { 'x-nexus-client': 'stabilized-v1', 'user-agent': 'NodeTest/1.0', cookie: session },
      body: clone(body),
      query
    }, res);
    res.cookie = res.headers['set-cookie']?.split(';')[0];
    return res;
  };

  const login = async (role = 'admin') => {
    const r = await call('login', { email: `${role}@example.test`, password: `audit-${role}-password` });
    assert.equal(r.statusCode, 200);
    return r.cookie;
  };

  return { telemetry, call, login, get state() { return clone(state); } };
}

test('telemetry captures failed sale attempts, catalog diffs with before/after, and bulk lot sales', async () => {
  const { call, login } = setupWithTelemetry();
  const adminCookie = await login('admin');
  const cashierCookie = await login('cashier');

  // 1. Cashier fails a sale (invalid/insufficient stock -> 400)
  const base = (await call('get', {}, cashierCookie)).body;
  const badSale = clone(base);
  badSale.products[0].stock = 0;
  badSale.recentTransactions.push({
    id: 'TX-FAIL-1',
    shiftId: 'SHIFT-TEL-1',
    date: '30/12/2026',
    timestamp: 1798664000000,
    status: 'completed',
    subtotal: 2000000,
    tax: 0,
    total: 2000000,
    paymentMethod: 'Efectivo',
    customer: 'Cliente Mostrador',
    items: [{ id: 'P1', sku: '891', name: 'ARO TREBOL VC 1', qty: 5.0, quantity: 5.0, price: 400000, total: 2000000, unit: 'g', measureType: 'Unidades', pieceWeight: 7.38 }]
  });
  const failRes = await call('post', { baseUpdatedAt: base.updatedAt, data: badSale }, cashierCookie);
  assert.equal(failRes.statusCode, 400);

  // 2. Admin edits SKU 891 name (like ARO TREBOL -> CADENA PLANA)
  const adminBase = (await call('get', {}, adminCookie)).body;
  const edited = clone(adminBase);
  edited.products[0].name = 'CADENA PLANA 60 CM';
  const editRes = await call('post', { baseUpdatedAt: adminBase.updatedAt, data: edited }, adminCookie);
  assert.equal(editRes.statusCode, 200);

  // 3. Cashier sells bulk lot SKU 1265
  const afterEdit = (await call('get', {}, cashierCookie)).body;
  const lotSale = clone(afterEdit);
  lotSale.products[1].stock = 4;
  lotSale.recentTransactions.push({
    id: 'TX-LOT-1',
    shiftId: 'SHIFT-TEL-1',
    date: '30/12/2026',
    timestamp: 1798664100000,
    status: 'completed',
    subtotal: 420000,
    tax: 0,
    total: 420000,
    paymentMethod: 'Efectivo',
    customer: 'Cliente Mostrador',
    items: [{ id: 'P2', sku: '1265', name: 'anillos Gucci', qty: 1, quantity: 1, price: 420000, total: 420000, unit: 'g', measureType: 'Pesaje', pieceWeight: 0 }]
  });
  const lotRes = await call('post', { baseUpdatedAt: afterEdit.updatedAt, data: lotSale }, cashierCookie);
  assert.equal(lotRes.statusCode, 200);

  // 4. Failed login never stores password
  await call('login', { email: 'cashier@example.test', password: 'super-secret-wrong-password' });

  // Wait a tick for non-blocking dispatch
  await new Promise((r) => setTimeout(r, 20));

  // Query telemetry as Super Admin
  const qRes = await call('query', {}, adminCookie, {}, 'GET');
  assert.equal(qRes.statusCode, 200);
  const { events, stats } = qRes.body;

  const failEvent = events.find((e) => e.eventType === 'SERVER_TX_REJECTED');
  assert.ok(failEvent);
  assert.equal(failEvent.actorName, 'Audit Cashier');
  assert.ok(failEvent.skus.includes('891'));
  assert.equal(failEvent.statusCode, 400);

  const diffEvent = events.find((e) => e.eventType === 'PRODUCT_MODIFIED');
  assert.ok(diffEvent);
  assert.equal(diffEvent.actorName, 'Audit Admin');
  assert.ok(diffEvent.details.diffs.some((d) => d.field === 'name' && d.before === 'ARO TREBOL VC 1' && d.after === 'CADENA PLANA 60 CM'));

  const lotEvent = events.find((e) => e.eventType === 'SALE_COMMITTED' && e.category === 'bulk_lot');
  assert.ok(lotEvent);
  assert.ok(lotEvent.skus.includes('1265'));

  const authFail = events.find((e) => e.eventType === 'AUTH_LOGIN_FAILED');
  assert.ok(authFail);
  assert.equal(JSON.stringify(authFail).includes('super-secret-wrong-password'), false);

  assert.ok(stats.failures >= 1);
  assert.ok(stats.catalogDiffs >= 1);
  assert.ok(stats.bulkLotUses >= 1);
});

test('telemetry enforces Super Admin access on read and survives storage outages silently', async () => {
  const { call, login } = setupWithTelemetry({ failStorage: true });
  const adminCookie = await login('admin');
  const cashierCookie = await login('cashier');

  // Cashier can ingest client POS events -> 202
  const ingestRes = await call('ingest', { eventType: 'POS_CART_REMOVE', sku: '891', summary: 'Quitado del carrito SKU 891' }, cashierCookie, {}, 'POST');
  assert.equal(ingestRes.statusCode, 202);

  // Cashier CANNOT read telemetry -> 403
  const forbiddenRes = await call('query', {}, cashierCookie, {}, 'GET');
  assert.equal(forbiddenRes.statusCode, 403);

  // Super Admin CAN read telemetry -> 200 even during Mongo outage (memory fallback)
  await new Promise((r) => setTimeout(r, 15));
  const okRes = await call('query', {}, adminCookie, { sku: '891' }, 'GET');
  assert.equal(okRes.statusCode, 200);
  assert.ok(okRes.body.events.some((e) => e.eventType === 'POS_CART_REMOVE' && e.skus.includes('891')));
});
