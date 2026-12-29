'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { browserHarness } = require('./helpers');

function unstubRenderers(app, App, names) {
  for (const name of names) {
    app[name] = App.prototype[name].bind(app);
  }
}

test('renderFinVentasTable paginates in batches of 60, keeps full totals, and resets limit on filter/search', () => {
  const { app, App, inputs } = browserHarness();
  unstubRenderers(app, App, ['renderFinVentasTable']);
  app.finVentasPeriod = 'all';
  app.finVentasDateFrom = '';
  app.finVentasDateTo = '';
  app.finVentasSearch = '';

  const els = inputs({
    'fin-ventas-tbody': '',
    'fin-ventas-count-badge': '',
    'fin-ventas-total-badge': '',
    'fin-ventas-period-badge': ''
  });

  app.data.recentTransactions = Array.from({ length: 135 }, (_, idx) => {
    const n = String(idx + 1).padStart(3, '0');
    return {
      id: `TX-${n}`,
      date: idx < 100 ? '2026-12-28' : '2026-12-29',
      time: '10:00:00 a. m.',
      cashier: 'Cajero',
      customer: `Cliente ${n}`,
      type: 'Venta POS',
      items: [{ sku: n, name: `Producto ${n}`, qty: 1, measureType: 'Unidades', subtotal: 10000 }],
      paymentMethod: 'Efectivo',
      total: 10000,
      status: idx === 134 ? 'Reversada' : 'Completado'
    };
  });

  app.renderFinVentasTable();
  let html = els['fin-ventas-tbody'].innerHTML;
  assert.match(html, /TX-001/);
  assert.match(html, /TX-060/);
  assert.doesNotMatch(html, /TX-061/);
  assert.match(html, /fin-ventas-load-more-row/);
  assert.match(html, /Mostrando 60 de 135 ventas/);
  assert.match(html, /Mostrar 60 más/);
  assert.match(html, /Ver todos \(135\)/);
  assert.equal(els['fin-ventas-count-badge'].textContent, '135 Ventas encontradas');
  assert.match(els['fin-ventas-total-badge'].textContent, /1\.340\.000/);

  app.loadMoreTableRows('finVentas', 'renderFinVentasTable', 60);
  html = els['fin-ventas-tbody'].innerHTML;
  assert.match(html, /TX-120/);
  assert.doesNotMatch(html, /TX-121/);
  assert.match(html, /Mostrando 120 de 135 ventas/);
  assert.match(html, /Mostrar 15 más/);

  app.loadAllTableRows('finVentas', 135, 'renderFinVentasTable');
  html = els['fin-ventas-tbody'].innerHTML;
  assert.match(html, /TX-135/);
  assert.doesNotMatch(html, /fin-ventas-load-more-row/);

  app.onFinVentasSearch('Cliente');
  assert.equal(app.getTableRenderLimit('finVentas', 60), 60);
  html = els['fin-ventas-tbody'].innerHTML;
  assert.match(html, /Mostrando 60 de 135 ventas/);
  assert.doesNotMatch(html, /TX-061/);

  app.loadMoreTableRows('finVentas', 'renderFinVentasTable', 60);
  assert.equal(app.getTableRenderLimit('finVentas', 60), 120);
  app.setFinVentasPeriod('all');
  assert.equal(app.getTableRenderLimit('finVentas', 60), 60);
});

test('other large module tables paginate by 60 rows while preserving full KPIs and badges', () => {
  const { app, App, inputs } = browserHarness();
  unstubRenderers(app, App, [
    'renderCustomersTable',
    'renderSuppliersTable',
    'renderExpensesTable',
    'renderFinComprasTable',
    'renderFinCreditosClientesTable',
    'renderFinCreditosProveedoresTable',
    'renderAbonosVentasTable',
    'renderAbonosComprasTable',
    'renderDashboardRecentSales'
  ]);
  app.suppliersSearch = '';
  app.currentCustomerCreditFilter = 'all';
  app.currentSupplierCreditFilter = 'all';

  const els = inputs({
    'customers-tbody': '',
    'suppliers-tbody': '',
    'suppliers-count-badge': '',
    'expenses-tbody': '',
    'fin-compras-tbody': '',
    'fin-cred-cli-tbody': '',
    'badge-cust-cred-all': '',
    'badge-cust-cred-pending': '',
    'badge-cust-cred-paid': '',
    'fin-cred-prv-tbody': '',
    'supplier-kpi-total-pending': '',
    'supplier-kpi-suppliers-count': '',
    'supplier-kpi-pos-count': '',
    'badge-supp-cred-pending': '',
    'badge-supp-cred-paid': '',
    'badge-supp-cred-all': '',
    'abonos-ventas-tbody': '',
    'abonos-compras-tbody': '',
    'dashboard-recent-sales-tbody': ''
  });

  app.data.customers = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `CLI-${n}`, name: `Cliente ${n}`, document: `100${n}`, phone: '3001112233', creditLimit: 5000000, creditBalance: 10000, status: 'Active' };
  });
  app.data.suppliers = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `PRV-${n}`, name: `Proveedor ${n}`, nit: `900${n}`, phone: '3101112233', creditBalance: 5000, status: 'Active' };
  });
  app.data.expenses = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `GAS-${n}`, date: '2026-12-28', description: `Gasto ${n}`, category: 'Servicios', method: 'Efectivo', amount: 15000, status: 'Pagado' };
  });
  app.data.purchases = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `OC-${n}`, date: '2026-12-28', supplier: `Proveedor ${n}`, productName: `Joyeria ${n}`, quantity: 1, unitCost: 50000, total: 50000, paidAmount: 50000, status: 'Recibido' };
  });
  app.data.customerCredits = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `CC-${n}`, customerId: `CLI-${n}`, customer: `Cliente ${n}`, totalGranted: 100000, currentBalance: 50000, dueDate: '2027-01-15', status: 'Pendiente' };
  });
  app.data.supplierCredits = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `CP-${n}`, supplier: `Proveedor ${n}`, supplierId: `PRV-${n}`, totalOwed: 10000, paidAmount: 0, pendingAmount: 10000, date: '2026-12-28', purchaseOrderIds: [`OC-${n}`], status: 'Pendiente' };
  });
  app.data.abonosVentas = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `ABV-${n}`, date: '2026-12-28', customer: `Cliente ${n}`, invoiceId: `TX-${n}`, amount: 10000, method: 'Efectivo', status: 'Confirmado' };
  });
  app.data.abonosCompras = Array.from({ length: 75 }, (_, i) => {
    const n = String(i + 1).padStart(3, '0');
    return { id: `ABC-${n}`, date: '2026-12-28', supplier: `Proveedor ${n}`, poId: `OC-${n}`, amount: 10000, method: 'Efectivo', status: 'Confirmado' };
  });
  app.data.recentTransactions = Array.from({ length: 8 }, (_, i) => ({
    id: `TX-D${i + 1}`, date: '2026-12-28', time: '09:00', cashier: 'Cajero', customer: 'Mostrador', paymentMethod: 'Efectivo', total: 20000, status: 'Completado'
  }));

  const checks = [
    ['renderCustomersTable', 'customers', 'customers-tbody', 'CLI-001', 'CLI-060', 'CLI-061', 'CLI-075', 'customers-load-more-row', 'Mostrando 60 de 75 clientes'],
    ['renderSuppliersTable', 'suppliers', 'suppliers-tbody', 'PRV-001', 'PRV-060', 'PRV-061', 'PRV-075', 'suppliers-load-more-row', 'Mostrando 60 de 75 proveedores'],
    ['renderExpensesTable', 'expenses', 'expenses-tbody', 'GAS-001', 'GAS-060', 'GAS-061', 'GAS-075', 'expenses-load-more-row', 'Mostrando 60 de 75 gastos'],
    ['renderFinComprasTable', 'finCompras', 'fin-compras-tbody', 'OC-001', 'OC-060', 'OC-061', 'OC-075', 'fin-compras-load-more-row', 'Mostrando 60 de 75 compras'],
    ['renderFinCreditosClientesTable', 'creditosClientes', 'fin-cred-cli-tbody', 'CC-001', 'CC-060', 'CC-061', 'CC-075', 'fin-cred-cli-load-more-row', 'Mostrando 60 de 75 créditos'],
    ['renderFinCreditosProveedoresTable', 'creditosProveedores', 'fin-cred-prv-tbody', 'CP-001', 'CP-060', 'CP-061', 'CP-075', 'fin-cred-prv-load-more-row', 'Mostrando 60 de 75 créditos'],
    ['renderAbonosVentasTable', 'abonosVentas', 'abonos-ventas-tbody', 'ABV-001', 'ABV-060', 'ABV-061', 'ABV-075', 'abonos-ventas-load-more-row', 'Mostrando 60 de 75 abonos'],
    ['renderAbonosComprasTable', 'abonosCompras', 'abonos-compras-tbody', 'ABC-001', 'ABC-060', 'ABC-061', 'ABC-075', 'abonos-compras-load-more-row', 'Mostrando 60 de 75 abonos']
  ];

  for (const [fn, key, tbodyId, firstId, sixtyId, sixtyOneId, lastId, rowId, labelText] of checks) {
    app[fn]();
    let html = els[tbodyId].innerHTML;
    assert.match(html, new RegExp(firstId), `${fn} should show first row`);
    assert.match(html, new RegExp(sixtyId), `${fn} should show 60th row`);
    assert.doesNotMatch(html, new RegExp(sixtyOneId), `${fn} should hide 61st row initially`);
    assert.match(html, new RegExp(rowId), `${fn} should show load-more row`);
    assert.ok(html.includes(labelText), `${fn} should include "${labelText}"`);

    app.loadMoreTableRows(key, fn, 60);
    html = els[tbodyId].innerHTML;
    assert.match(html, new RegExp(lastId), `${fn} should show last row after loadMore`);
    assert.doesNotMatch(html, new RegExp(rowId), `${fn} should remove load-more row once all rows shown`);
  }

  // Full counters and KPIs stay intact regardless of 60-row slice
  assert.equal(els['suppliers-count-badge'].textContent, '75 proveedores');
  assert.equal(els['badge-cust-cred-all'].innerText, '75');
  assert.equal(els['badge-cust-cred-pending'].innerText, '75');
  assert.equal(els['badge-supp-cred-all'].innerText, '75');
  assert.match(els['supplier-kpi-total-pending'].innerText, /750\.000/);

  // Dashboard recent sales keeps working untouched (slice 6)
  app.renderDashboardRecentSales();
  const dashHtml = els['dashboard-recent-sales-tbody'].innerHTML;
  assert.match(dashHtml, /TX-D1/);
  assert.doesNotMatch(dashHtml, /TX-D7/);
  assert.doesNotMatch(dashHtml, /load-more-row/);
});

test('renderFinVentasTable shows per-product grams in rows and total sold grams across filtered period excluding reversed sales', () => {
  const { app, App, inputs } = browserHarness();
  unstubRenderers(app, App, ['renderFinVentasTable']);
  app.finVentasPeriod = 'all';
  app.finVentasDateFrom = '';
  app.finVentasDateTo = '';
  app.finVentasSearch = '';

  const els = inputs({
    'fin-ventas-tbody': '',
    'fin-ventas-count-badge': '',
    'fin-ventas-grams-badge': '',
    'fin-ventas-total-badge': '',
    'fin-ventas-period-badge': ''
  });

  app.data.products = [
    { id: 'P-1', sku: '835', name: 'TOPOS VAN CLIF', measureType: 'Pesaje', weightUnit: 'g' },
    { id: 'P-2', sku: '1216', name: 'ANILLO GUCCI', measureType: 'Unidades', pieceWeight: 0.49 },
    { id: 'P-3', sku: 'M01', name: 'MANILLA TEJIDA', measureType: 'Unidades', isExtra: true }
  ];

  app.data.recentTransactions = [
    {
      id: 'TX-V1',
      date: '2026-12-29',
      time: '10:00:00',
      customer: 'Cliente 1',
      paymentMethod: 'Efectivo',
      total: 500000,
      status: 'Completado',
      items: [
        { id: 'P-1', sku: '835', name: 'TOPOS VAN CLIF', qty: 0.635, unit: 'g', measureType: 'Pesaje' },
        { id: 'P-2', sku: '1216', name: 'ANILLO GUCCI', qty: 0.98, unit: 'g', measureType: 'Unidades', pieceWeight: 0.49 },
        { id: 'P-3', sku: 'M01', name: 'MANILLA TEJIDA', qty: 2, unit: 'u.', isExtra: true }
      ]
    },
    {
      id: 'TX-V2',
      date: '2026-12-29',
      time: '11:00:00',
      customer: 'Cliente 2',
      paymentMethod: 'Efectivo',
      total: 900000,
      status: 'Reversada',
      items: [
        { id: 'P-1', sku: '835', name: 'TOPOS VAN CLIF', qty: 5, unit: 'g', measureType: 'Pesaje' }
      ]
    }
  ];

  app.renderFinVentasTable();
  assert.equal(els['fin-ventas-grams-badge'].textContent, '⚖️ Total Gramaje: 1.615 g');
  const html = els['fin-ventas-tbody'].innerHTML;
  assert.match(html, /\[835\].*TOPOS VAN CLIF.*0\.635 g/);
  assert.match(html, /\[1216\].*ANILLO GUCCI.*0\.98 g/);
  assert.match(html, /\[M01\].*MANILLA TEJIDA.*2 u\./);
});
