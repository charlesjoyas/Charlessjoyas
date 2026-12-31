'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const safety = require('../js/safety');
const { browserHarness, memoryApi, product, clone } = require('./helpers');

test('validUnitSaleQuantity rejects fractional grams on Unidades and allows full pieces', () => {
  const unitProd = product({ id: 'U1', sku: '961', measureType: 'Unidades', weightUnit: 'u.', unit: 'u.', pieceWeight: 7.39, weight: 7.39, stock: 1 });
  assert.equal(safety.validUnitSaleQuantity(unitProd, 7.1), false);
  assert.equal(safety.validUnitSaleQuantity(unitProd, 0.5), false);
  assert.equal(safety.validUnitSaleQuantity(unitProd, 7.39), true);
  assert.equal(safety.validUnitSaleQuantity(unitProd, 14.78), true);

  const plainUnit = product({ id: 'U2', sku: 'U2', measureType: 'Unidades', weightUnit: 'u.', unit: 'u.', pieceWeight: 0, weight: 0, stock: 2 });
  assert.equal(safety.validUnitSaleQuantity(plainUnit, 0.32), false);
  assert.equal(safety.validUnitSaleQuantity(plainUnit, 1), true);
  assert.equal(safety.validUnitSaleQuantity(plainUnit, 2), true);
});

test('server rejects fractional unit sale and accepts full-unit sale deducting stock cleanly to 0', async () => {
  const { seed } = browserHarness();
  seed.products = [product({ id: 'U961', sku: '961', name: 'ANILLO HERRADURA', measureType: 'Unidades', weightUnit: 'u.', unit: 'u.', pieceWeight: 7.39, weight: 7.39, stock: 1, cost: 350000 })];
  seed.cashShiftLog = { status: 'Abierto', shiftId: 'AUDIT', openingCash: 0 };
  const api = memoryApi(seed);
  const session = await api.login();
  const base = (await api.request('get', {}, session)).body;

  // Fractional gram sale (7.1 g instead of 7.39 g) must be rejected with 400
  const bad = clone(base);
  bad.products[0].stock = 0.039242;
  bad.recentTransactions.push({
    id: 'TX-BAD-UNIT',
    shiftId: 'AUDIT',
    date: '30/12/2026',
    timestamp: 1798663973887,
    status: 'completed',
    subtotal: 2840000,
    tax: 0,
    total: 2840000,
    paymentMethod: 'Efectivo',
    items: [{ id: 'U961', sku: '961', qty: 7.1, quantity: 7.1, price: 400000, total: 2840000, unit: 'g', measureType: 'Unidades', pieceWeight: 7.39 }]
  });
  const badRes = await api.request('post', { baseUpdatedAt: base.updatedAt, data: bad }, session);
  assert.equal(badRes.statusCode, 400);

  // Full piece sale (7.39 g = 1 full unit) must succeed and leave stock = 0
  const good = clone(base);
  good.products[0].stock = 0;
  good.recentTransactions.push({
    id: 'TX-GOOD-UNIT',
    shiftId: 'AUDIT',
    date: '30/12/2026',
    timestamp: 1798663973887,
    status: 'completed',
    subtotal: 2956000,
    tax: 0,
    total: 2956000,
    paymentMethod: 'Efectivo',
    items: [{ id: 'U961', sku: '961', qty: 7.39, quantity: 7.39, price: 400000, total: 2956000, unit: 'g', measureType: 'Unidades', pieceWeight: 7.39 }]
  });
  const goodRes = await api.request('post', { baseUpdatedAt: base.updatedAt, data: good }, session);
  assert.equal(goodRes.statusCode, 200);
  const after = (await api.request('get', {}, session)).body;
  assert.equal(after.products[0].stock, 0);
});
