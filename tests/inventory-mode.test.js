'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createInventoryModeService } = require('../lib/inventory-mode');
const { createStateApi } = require('../lib/state-api');
const { browserHarness, product, clone } = require('./helpers');

function setupInventoryModeServer() {
  const { seed } = browserHarness();
  seed.products = [
    product({ id: 'P1', sku: '0775', name: 'Pulso Gucci Oro', measureType: 'Pesaje', weightUnit: 'g', unit: 'g', pieceWeight: 0, weight: 0, stock: 2.06, cost: 350000, price: 420000 }),
    product({ id: 'P2', sku: '891', name: 'Aro Trebol VC', measureType: 'Unidades', weightUnit: 'u.', unit: 'u.', pieceWeight: 1.5, weight: 1.5, stock: 1, cost: 400000, price: 0 })
  ];
  seed.cashShiftLog = { status: 'Abierto', shiftId: 'SHIFT-INV-1', openingCash: 100000 };
  let state = clone(seed);

  const inventorySvc = createInventoryModeService({
    collection: async () => null,
    readState: async () => clone(state)
  });

  const api = createStateApi({
    read: async () => clone(state),
    compareAndSwap: async (base, next) => {
      if (base !== state.updatedAt) return false;
      state = clone(next);
      return true;
    },
    secret: 'test-only-signing-secret-more-than-32-characters'
  });

  const call = async (handler, body = {}, session = '', query = {}, method = null, extraHeaders = null) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = clone(data); return this; }
    };
    const isGet = method ? method === 'GET' : ['get', 'session', 'getSession'].includes(handler);
    const fn = handler === 'getSession'
      ? (req, r) => api.authorizeSuperAdmin(req, r, () => inventorySvc.getSession(req, r))
      : handler === 'saveMark'
        ? (req, r) => api.authorizeSuperAdmin(req, r, () => inventorySvc.saveMark(req, r))
        : api[handler];
    await fn({
      method: isGet ? 'GET' : 'POST',
      ip: '127.0.0.1',
      headers: extraHeaders || { 'x-nexus-client': 'stabilized-v1', 'user-agent': 'NodeTest/1.0', cookie: session },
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

  return { inventorySvc, call, login, get state() { return clone(state); } };
}

test('inventory mode locks non-super-admin writes with 423 and restores after unlock', async () => {
  const { call, login } = setupInventoryModeServer();
  const adminCookie = await login('admin');
  const cashierCookie = await login('cashier');

  // 1. Cashier cannot toggle inventory mode via operation
  const deniedOp = await call('operation', {
    type: 'toggleInventoryMode',
    args: { active: true, reason: 'Intento no autorizado' },
    operationId: 'op-inv-denied-1',
    baseUpdatedAt: (await call('get', {}, cashierCookie)).body.updatedAt
  }, cashierCookie);
  assert.equal(deniedOp.statusCode, 403);

  // 2. Cashier cannot toggle store.inventoryMode via direct /api/data post
  const snapBefore = (await call('get', {}, cashierCookie)).body;
  const tampered = clone(snapBefore);
  tampered.store.inventoryMode = { active: true, sessionId: 'FAKE' };
  const deniedPost = await call('post', { data: tampered, baseUpdatedAt: snapBefore.updatedAt }, cashierCookie);
  assert.equal(deniedPost.statusCode, 403);

  // 3. Super Admin activates Modo Inventario
  const activate = await call('operation', {
    type: 'toggleInventoryMode',
    args: { active: true, note: 'Conteo vitrina principal', reason: 'Inicio inventario físico' },
    operationId: 'op-inv-start-1',
    baseUpdatedAt: snapBefore.updatedAt
  }, adminCookie);
  assert.equal(activate.statusCode, 200);
  assert.equal(activate.body.data.store.inventoryMode.active, true);
  assert.ok(activate.body.data.store.inventoryMode.sessionId);

  // 4. Cashier POS sale via post fails with 423 Locked while active
  const lockedState = (await call('get', {}, cashierCookie)).body;
  const taxRate = Number(lockedState.store?.taxRate || 0) / 100;
  const subtotal = Math.round(420000 * 2.06);
  const tax = Math.round(subtotal * taxRate);
  const saleAttempt = clone(lockedState);
  saleAttempt.products[0].stock = 0;
  saleAttempt.products[0].status = 'out_of_stock';
  saleAttempt.recentTransactions.push({
    id: 'TX-LOCKED-1',
    shiftId: 'SHIFT-INV-1',
    date: '30/12/2026',
    timestamp: 1798664000000,
    status: 'completed',
    subtotal,
    tax,
    total: subtotal + tax,
    paymentMethod: 'Efectivo',
    items: [{ id: 'P1', sku: '0775', name: 'Pulso Gucci Oro', qty: 2.06, quantity: 2.06, measureType: 'Pesaje', unit: 'g', pieceWeight: 0, price: 420000, total: subtotal }]
  });
  const lockedSale = await call('post', { data: saleAttempt, baseUpdatedAt: lockedState.updatedAt }, cashierCookie);
  assert.equal(lockedSale.statusCode, 423);

  // 5. Cashier operation fails with 423 while active
  const lockedOp = await call('operation', {
    type: 'createPurchase',
    args: { supplierId: 'SUP-1', reason: 'Compra en modo inventario' },
    operationId: 'op-inv-locked-po',
    baseUpdatedAt: lockedState.updatedAt
  }, cashierCookie);
  assert.equal(lockedOp.statusCode, 423);

  // 6. Super Admin deactivates Modo Inventario -> cashier sale succeeds again
  const close = await call('operation', {
    type: 'toggleInventoryMode',
    args: { active: false, reason: 'Fin del conteo físico' },
    operationId: 'op-inv-stop-1',
    baseUpdatedAt: lockedState.updatedAt
  }, adminCookie);
  assert.equal(close.statusCode, 200);
  assert.equal(close.body.data.store.inventoryMode.active, false);

  const unlockedState = (await call('get', {}, cashierCookie)).body;
  const unlockedAttempt = clone(unlockedState);
  unlockedAttempt.products[0].stock = 0;
  unlockedAttempt.products[0].status = 'out_of_stock';
  unlockedAttempt.recentTransactions.push(saleAttempt.recentTransactions[0]);
  const unlockedSale = await call('post', { data: unlockedAttempt, baseUpdatedAt: unlockedState.updatedAt }, cashierCookie);
  assert.equal(unlockedSale.statusCode, 200);
});

test('inventory_counts service isolates marks, surpluses and rejects non-super-admin', async () => {
  const { call, login, state: initialState } = setupInventoryModeServer();
  const adminCookie = await login('admin');
  const cashierCookie = await login('cashier');

  const act = await call('operation', {
    type: 'toggleInventoryMode',
    args: { active: true, sessionId: 'INV-SESS-99', reason: 'Prueba conteo' },
    operationId: 'op-inv-sess-99',
    baseUpdatedAt: initialState.updatedAt
  }, adminCookie);
  assert.equal(act.statusCode, 200);

  // Cashier cannot query or save inventory marks
  const deniedGet = await call('getSession', {}, cashierCookie, {}, 'GET');
  assert.equal(deniedGet.statusCode, 403);
  const deniedMark = await call('saveMark', { productId: 'P1', sku: '0775', status: 'verified' }, cashierCookie);
  assert.equal(deniedMark.statusCode, 403);

  // Super Admin marks verified, missing, surplus
  const m1 = await call('saveMark', { productId: 'P1', sku: '0775', productName: 'Pulso Gucci Oro', expectedGrams: 2.06, status: 'verified' }, adminCookie);
  assert.equal(m1.statusCode, 200);

  const m2 = await call('saveMark', { productId: 'P2', sku: '891', productName: 'Aro Trebol VC', expectedGrams: 1.5, status: 'missing', note: 'No visto en vitrina' }, adminCookie);
  assert.equal(m2.statusCode, 200);

  const surp = await call('saveMark', { sku: '0435', productName: 'Anillo Encontrado', actualGrams: '1,15', status: 'surplus', note: 'En exhibidor aunque BD dice 0' }, adminCookie);
  assert.equal(surp.statusCode, 200);
  assert.equal(surp.body.entry.actualGrams, 1.15);

  // Missing X-Nexus-Client CSRF header on POST /api/inventory-mode/mark must return 403
  const noCsrf = await call('saveMark', { productId: 'P1', sku: '0775', status: 'verified' }, adminCookie, {}, 'POST', { cookie: adminCookie });
  assert.equal(noCsrf.statusCode, 403);

  const sess = await call('getSession', {}, adminCookie, {}, 'GET');
  assert.equal(sess.statusCode, 200);
  assert.equal(sess.body.sessionId, 'INV-SESS-99');
  assert.equal(sess.body.entries.P1.status, 'verified');
  assert.equal(sess.body.entries.P2.status, 'missing');
  assert.equal(sess.body.surpluses.length, 1);
  assert.equal(sess.body.surpluses[0].actualGrams, 1.15);

  // Clearing P1 and deleting surplus SUP:435 back to pending cleanly removes both
  const clr = await call('saveMark', { productId: 'P1', sku: '0775', status: 'pending' }, adminCookie);
  assert.equal(clr.statusCode, 200);
  assert.equal(clr.body.cleared, true);
  const clrSurp = await call('saveMark', { key: surp.body.entry.key, status: 'pending' }, adminCookie);
  assert.equal(clrSurp.statusCode, 200);
  assert.equal(clrSurp.body.cleared, true);
  const sess2 = await call('getSession', {}, adminCookie, {}, 'GET');
  assert.equal(sess2.body.entries.P1, undefined);
  assert.equal(sess2.body.surpluses.length, 0);
});

test('frontend cross-match detector, extras exclusion, escapeJsArg and PDF builder work safely', () => {
  const { app } = browserHarness();
  app.data.categories = [
    { id: 'cat-general', name: 'NACIONAL' },
    { id: 'cat-extras', name: 'MANILLAS TEJIDAS', isExtra: true, type: 'extras', inventoryScope: 'extra' }
  ];
  app.data.products = [
    product({ id: 'P10', sku: "775'A", name: 'Pulso Gucci Oro', category: 'cat-general', categoryName: 'NACIONAL', measureType: 'Pesaje', stock: 2.06, weight: 0, pieceWeight: 0 }),
    product({ id: 'P11', sku: '774', name: 'Pulso Gucci Oro', category: 'cat-general', categoryName: 'NACIONAL', measureType: 'Pesaje', stock: 0, status: 'out_of_stock' }),
    product({ id: 'P12', sku: 'EXT-1', name: 'Manilla Tejida', category: 'cat-extras', categoryName: 'MANILLAS TEJIDAS', measureType: 'Unidades', weightUnit: 'u.', unit: 'u.', stock: 100, isExtra: false })
  ];
  app.data.recentTransactions = [
    { id: 'TX-200', date: '30/12/2026', cashier: 'Zharick', status: 'completed', items: [{ id: 'P11', sku: '774', name: 'Pulso Gucci Oro', qty: 2.06, quantity: 2.06, measureType: 'Pesaje', unit: 'g', pieceWeight: 0, price: 350000, total: 721000 }] }
  ];
  app._invModeEntries = { P10: { status: 'cross_confirmed', crossSku: '774', note: 'Cruce verificado' } };
  app._invModeSurpluses = [{ key: 'SUP:0435', sku: '0435', productName: 'Dije Sol', actualGrams: 0.92, note: 'Encontrado en mostrador' }];

  const cross = app.computeInventoryCrossMatches(app.data.products[0]);
  assert.equal(cross.soldSisters.length, 1);
  assert.equal(cross.soldSisters[0].product.sku, '774');
  assert.equal(cross.sameWeightSales.length, 1);

  assert.equal(app.getInventoryProductGrams(app.data.products[2]), 0);
  const { totals } = app.computeInventoryModeMetrics();
  assert.equal(totals.softwareCount, 2);
  assert.equal(totals.softwareGrams, 2.06);
  assert.equal(totals.crossCount, 1);
  assert.equal(totals.crossGrams, 2.06);
  assert.equal(totals.surplusCount, 1);

  assert.equal(app.escapeJsArg("775'A"), '&quot;775&#039;A&quot;');
  const pdf = app.buildInventoryModePdfHtml();
  assert.match(pdf.html, /Pulso Gucci Oro/);
  assert.match(pdf.html, /0435/);
  assert.match(pdf.html, /Cruce SKU/);
});
