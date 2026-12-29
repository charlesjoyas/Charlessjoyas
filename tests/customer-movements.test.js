'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { browserHarness } = require('./helpers');

test('renderCustomersTable includes Movimientos button for every customer regardless of debt', () => {
  const { app, App, inputs } = browserHarness();
  const els = inputs({ 'customers-tbody': '' });
  app.data.customers = [
    { id: 'CLI-001', name: 'Ana Gómez', document: '1010', creditLimit: 1000000, creditBalance: 0, status: 'Active' },
    { id: 'CLI-002', name: 'Luis Pérez', document: '2020', creditLimit: 2000000, creditBalance: 500000, status: 'Active' }
  ];
  App.prototype.renderCustomersTable.call(app);
  const html = els['customers-tbody'].innerHTML;
  assert.match(html, /openCustomerMovementsModal\('CLI-001'\)/);
  assert.match(html, /openCustomerMovementsModal\('CLI-002'\)/);
  assert.match(html, /exportCustomerPaymentsPdf\('CLI-001'\)/);
  assert.match(html, /exportCustomerPaymentsPdf\('CLI-002'\)/);
  assert.match(html, /Movimientos/);
  assert.match(html, /PDF Movimientos/);
});

test('getCustomerMovementsReport aggregates independent sales, separe deposits, mixed payments, and abonosVentas without cross-customer leaks', () => {
  const { app } = browserHarness();
  app.data.customers = [
    { id: 'CLI-001', name: 'Ana Gómez', docType: 'CC', document: '1010', phone: '3001112233', creditLimit: 2000000, creditBalance: 450000, status: 'Active' },
    { id: 'CLI-002', name: 'Otro Cliente', docType: 'CC', document: '9999', creditLimit: 500000, creditBalance: 100000, status: 'Active' }
  ];
  app.data.recentTransactions = [
    {
      id: 'TX-101',
      timestamp: 1000,
      date: '01/12/2026',
      time: '10:00',
      customer: 'Ana Gómez',
      paymentMethod: 'Efectivo',
      total: 300000,
      items: [{ name: 'Anillo Oro 18K', qty: 1 }],
      status: 'completed'
    },
    {
      id: 'TX-102',
      timestamp: 2000,
      date: '02/12/2026',
      time: '11:00',
      customer: 'Ana Gómez',
      paymentMethod: 'Plan Separe',
      total: 1000000,
      separeAbono: 250000,
      separePending: 750000,
      items: [{ name: 'Cadena Cubana', qty: 1 }],
      status: 'completed'
    },
    {
      id: 'TX-103',
      timestamp: 3000,
      date: '03/12/2026',
      time: '12:00',
      customer: 'Ana Gómez',
      paymentMethod: 'Pago Mixto',
      mixedPayments: [
        { method: 'Transferencia', targetAccount: 'Cuenta Carlos', amount: 150000 },
        { method: 'Crédito', amount: 250000 }
      ],
      total: 400000,
      items: [{ name: 'Aretes Plata', qty: 2 }],
      status: 'completed'
    },
    {
      id: 'TX-104',
      timestamp: 3500,
      date: '04/12/2026',
      customer: 'Ana Gómez',
      paymentMethod: 'Efectivo',
      total: 999999,
      status: 'Reversada'
    },
    {
      id: 'TX-999',
      timestamp: 4000,
      date: '04/12/2026',
      customer: 'Otro Cliente',
      paymentMethod: 'Efectivo',
      total: 500000,
      status: 'completed'
    }
  ];
  app.data.customerCredits = [
    { id: 'SEP-001', txId: 'TX-102', customer: 'Ana Gómez', operationType: 'Plan Separe', totalGranted: 1000000, currentBalance: 200000, status: 'Plan Separe' },
    { id: 'CC-001', txId: 'TX-103', customer: 'Ana Gómez', totalGranted: 250000, currentBalance: 250000, status: 'Al Día' },
    { id: 'CC-999', txId: 'TX-999', customer: 'Otro Cliente', totalGranted: 100000, currentBalance: 100000, status: 'Al Día' }
  ];
  app.data.abonosVentas = [
    {
      id: 'AB-V-001',
      timestamp: 5000,
      date: '2026-12-05',
      time: '15:30',
      customer: 'Ana Gómez',
      customerId: 'CLI-001',
      creditId: 'SEP-001',
      invoiceId: 'TX-102',
      amount: 550000,
      method: 'Transferencia',
      targetAccount: 'CUENTA CHARLES JOYAS SAS',
      cashier: 'Cajero',
      status: 'Confirmado'
    },
    {
      id: 'AB-V-002',
      timestamp: 5500,
      date: '2026-12-06',
      customer: 'Ana Gómez',
      creditId: 'SEP-001',
      amount: 0,
      status: 'Reversado'
    },
    {
      id: 'AB-V-999',
      timestamp: 6000,
      date: '2026-12-06',
      customer: 'Otro Cliente',
      creditId: 'CC-999',
      amount: 80000,
      method: 'Efectivo',
      status: 'Confirmado'
    }
  ];

  const report = app.getCustomerMovementsReport('CLI-001');
  assert.ok(report);
  assert.equal(report.totalBilled, 1700000);
  assert.equal(report.totalPaid, 1250000);
  assert.equal(report.currentDebt, 450000);
  assert.equal(report.availableCredit, 1550000);
  assert.equal(report.counts.all, 6);
  assert.equal(report.counts.payments, 4);
  assert.equal(report.counts.sales, 4);
  assert.ok(report.movements.every(m => !String(m.reference).includes('999')));
});

test('renderCustomerMovementsModal filters payment rows and toggles action buttons', () => {
  const { app, App, inputs } = browserHarness();
  const els = inputs({
    'cust-mov-modal-title': '',
    'cust-mov-modal-subtitle': '',
    'cust-mov-total-billed': '',
    'cust-mov-total-paid': '',
    'cust-mov-pending-balance': '',
    'cust-mov-available-credit': '',
    'cust-mov-count-all': '',
    'cust-mov-count-payments': '',
    'cust-mov-count-sales': '',
    'cust-mov-tab-all': '',
    'cust-mov-tab-payments': '',
    'cust-mov-tab-sales': '',
    'cust-mov-tbody': '',
    'cust-mov-abono-btn': ''
  });
  app.data.customers = [
    { id: 'CLI-001', name: 'Ana Gómez', docType: 'CC', document: '1010', creditLimit: 1000000, creditBalance: 200000, status: 'Active' }
  ];
  app.data.recentTransactions = [
    { id: 'TX-201', timestamp: 1000, date: '01/12/2026', customer: 'Ana Gómez', paymentMethod: 'Crédito', total: 200000, status: 'completed' }
  ];
  app.data.abonosVentas = [
    { id: 'AB-V-201', timestamp: 2000, date: '2026-12-02', customer: 'Ana Gómez', creditId: 'CC-001', amount: 100000, method: 'Efectivo', status: 'Confirmado' }
  ];

  app._currentCustomerMovementsId = 'CLI-001';
  app._currentCustomerMovementsFilter = 'payments';
  assert.equal(App.prototype.renderCustomerMovementsModal.call(app), true);

  assert.equal(els['cust-mov-count-all'].textContent, '2');
  assert.equal(els['cust-mov-count-payments'].textContent, '1');
  assert.equal(els['cust-mov-count-sales'].textContent, '1');
  assert.match(els['cust-mov-tbody'].innerHTML, /AB-V-201/);
  assert.doesNotMatch(els['cust-mov-tbody'].innerHTML, /TX-201/);
  assert.equal(els['cust-mov-abono-btn'].style.display, 'inline-flex');
});

test('getCustomerMovementsReport matches legacy abonos by invoiceId and sorts same-day records by time when timestamp is absent', () => {
  const { app } = browserHarness();
  app.data.customers = [
    { id: 'CLI-001', name: 'Carlos Ruiz', creditLimit: 1000000, creditBalance: 100000, status: 'Active' }
  ];
  app.data.recentTransactions = [
    { id: 'TX-301', date: '10/12/2026', time: '09:15:00 a. m.', customer: 'Carlos Ruiz', paymentMethod: 'Crédito', total: 300000, status: 'completed' }
  ];
  app.data.abonosVentas = [
    { id: 'AB-V-301', date: '2026-12-10', time: '04:45:00 p. m.', invoiceId: 'TX-301', amount: 200000, method: 'Efectivo', status: 'Confirmado' }
  ];

  const report = app.getCustomerMovementsReport('CLI-001');
  assert.equal(report.totalPaid, 200000);
  assert.equal(report.movements.length, 2);
  assert.equal(report.movements[0].reference, 'AB-V-301');
  assert.equal(report.movements[1].reference, 'TX-301');
});

test('buildCustomerPaymentsPdfHtml renders Charles Joyas header, all movements with payment methods, escaped customer data, and credit summary', () => {
  const { app } = browserHarness();
  app.data.store = {
    name: 'Charles Joyas',
    legalName: 'Inversiones Charles Joyas S.A.S',
    taxId: '901838998-0',
    address: 'Carrera 53 # 47 - 21',
    phone: '323 491 3454'
  };
  app.data.customers = [
    { id: 'CLI-001', name: 'María <script>alert(1)</script> López', docType: 'CC', document: '123456', phone: '3001234567', creditLimit: 1500000, creditBalance: 450000, status: 'Active' }
  ];
  app.data.customerCredits = [
    { id: 'SEP-001', txId: 'TX-401', customer: 'María <script>alert(1)</script> López', operationType: 'Plan Separe', totalGranted: 800000, currentBalance: 300000, dueDate: '2026-12-30', status: 'Plan Separe' },
    { id: 'CC-001', txId: 'TX-402', customer: 'María <script>alert(1)</script> López', operationType: 'Crédito Directo', totalGranted: 150000, currentBalance: 150000, dueDate: '2026-12-31', status: 'Al Día' }
  ];
  app.data.recentTransactions = [
    { id: 'TX-400', timestamp: 500, date: '04/12/2026', customer: 'María <script>alert(1)</script> López', paymentMethod: 'Efectivo', total: 120000, status: 'completed' },
    { id: 'TX-401', timestamp: 1000, date: '05/12/2026', customer: 'María <script>alert(1)</script> López', paymentMethod: 'Plan Separe', total: 800000, separeAbono: 200000, status: 'completed' },
    { id: 'TX-402', timestamp: 1500, date: '06/12/2026', customer: 'María <script>alert(1)</script> López', paymentMethod: 'Crédito', total: 150000, status: 'completed' }
  ];
  app.data.abonosVentas = [
    { id: 'AB-V-401', timestamp: 2000, date: '2026-12-12', customer: 'María <script>alert(1)</script> López', creditId: 'SEP-001', invoiceId: 'TX-401', amount: 300000, method: 'Transferencia', targetAccount: 'CUENTA CHARLES JOYAS SAS', status: 'Confirmado' },
    { id: 'AB-V-6515a7a8-b802-4c61-a587-6c7c91e80d95-1', timestamp: 2500, date: '2026-12-20', customer: 'María <script>alert(1)</script> López', creditId: 'CC-001', invoiceId: 'TX-402', amount: 50000, method: 'Efectivo', targetAccount: 'Efectivo', status: 'Confirmado' }
  ];

  const built = app.buildCustomerPaymentsPdfHtml('CLI-001');
  assert.ok(built);
  assert.match(built.filename, /^Historial_Movimientos_Maria_.*_Charles_Joyas_/);
  assert.match(built.html, /Charles Joyas/);
  assert.match(built.html, /Inversiones Charles Joyas S\.A\.S/);
  assert.match(built.html, /901838998-0/);
  assert.match(built.html, /TX-400/);
  assert.match(built.html, /TX-401/);
  assert.match(built.html, /TX-402/);
  assert.match(built.html, /AB-V-401/);
  assert.match(built.html, /Efectivo/);
  assert.match(built.html, /Plan Separe/);
  assert.match(built.html, /Crédito/);
  assert.match(built.html, /Transferencia/);
  assert.match(built.html, /SEP-001/);
  assert.match(built.html, /TOTALES CONSOLIDADOS DEL CLIENTE:/);
  assert.match(built.html, /table-layout: fixed/);
  assert.match(built.html, /word-break: break-all/);
  assert.doesNotMatch(built.html, /Efectivo · Efectivo/);
  assert.doesNotMatch(built.html, /<script>alert\(1\)<\/script>/);
  assert.match(built.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test('renderFinCreditosClientesTable supports search bar (by customer, ID, or product), status tabs, and renders Ver Productos button', () => {
  const { app, App, inputs } = browserHarness();
  app.renderFinCreditosClientesTable = App.prototype.renderFinCreditosClientesTable.bind(app);
  const els = inputs({
    'fin-cred-cli-tbody': '',
    'badge-cust-cred-all': '',
    'badge-cust-cred-pending': '',
    'badge-cust-cred-paid': '',
    'cust-cred-search-input': '',
    'cust-cred-tab-all': '',
    'cust-cred-tab-pending': '',
    'cust-cred-tab-paid': ''
  });
  app.data.customers = [
    { id: 'CLI-005', name: 'Juan castaño', document: '123456789', phone: '12345688' },
    { id: 'CLI-006', name: 'Ana María', document: '987654', phone: '300111' }
  ];
  app.data.customerCredits = [
    { id: 'CC-004', customer: 'Juan castaño', totalGranted: 1500000, currentBalance: 800000, dueDate: '2026-12-30', status: 'Al Día', mergedTxIds: ['TX-10', 'TX-11'] },
    { id: 'CC-005', customer: 'Ana María', totalGranted: 500000, currentBalance: 0, dueDate: '2026-12-15', status: 'Saldado', txId: 'TX-12' }
  ];
  app.data.recentTransactions = [
    { id: 'TX-10', status: 'completed', total: 600000, items: [{ sku: '1203', name: 'ANILLO SOLITARIO ESMERALDA', qty: 1.35 }] },
    { id: 'TX-11', status: 'completed', total: 900000, items: [{ sku: '804', name: 'CADENA 3 X 1', qty: 2 }] },
    { id: 'TX-12', status: 'completed', total: 500000, items: [{ sku: '555', name: 'TOPOS ORO', qty: 0.5 }] }
  ];

  App.prototype.renderFinCreditosClientesTable.call(app);
  assert.equal(els['badge-cust-cred-all'].innerText, '2');
  assert.equal(els['badge-cust-cred-pending'].innerText, '1');
  assert.equal(els['badge-cust-cred-paid'].innerText, '1');
  assert.match(els['fin-cred-cli-tbody'].innerHTML, /viewCustomerCreditDetail\('CC-004'\)/);
  assert.match(els['fin-cred-cli-tbody'].innerHTML, /2 factura\(s\) · 2 producto\(s\)/);

  // Filter by product SKU inside credit
  els['cust-cred-search-input'].value = '1203';
  App.prototype.filterCustomerCreditsTable.call(app);
  assert.match(els['fin-cred-cli-tbody'].innerHTML, /CC-004/);
  assert.doesNotMatch(els['fin-cred-cli-tbody'].innerHTML, /CC-005/);

  // Filter by paid tab
  els['cust-cred-search-input'].value = '';
  App.prototype.setCustomerCreditFilter.call(app, 'paid');
  assert.doesNotMatch(els['fin-cred-cli-tbody'].innerHTML, /CC-004/);
  assert.match(els['fin-cred-cli-tbody'].innerHTML, /CC-005/);
});

test('getCustomerCreditDetailReport and viewCustomerCreditDetail show products per invoice and per-invoice pending balances', () => {
  const { app, App, inputs } = browserHarness();
  const els = inputs({
    'cust-cred-detail-title': '',
    'cust-cred-detail-subtitle': '',
    'cust-cred-detail-granted': '',
    'cust-cred-detail-paid': '',
    'cust-cred-detail-pending': '',
    'cust-cred-detail-counts': '',
    'cust-cred-detail-tx-tbody': '',
    'cust-cred-detail-abonos-tbody': '',
    'cust-cred-detail-mov-btn': '',
    'cust-cred-detail-pdf-btn': '',
    'cust-cred-detail-abono-btn': ''
  });
  app.data.customers = [
    { id: 'CLI-005', docType: 'CC', document: '123456789', name: 'Juan castaño', phone: '12345688' }
  ];
  app.data.customerCredits = [
    { id: 'CC-004', customer: 'Juan castaño', totalGranted: 1931200, currentBalance: 817900, dueDate: '2026-12-30', status: 'Al Día', mergedTxIds: ['TX-98952', 'TX-99012', 'TX-99038', 'TX-98926'] }
  ];
  app.data.recentTransactions = [
    { id: 'TX-98952', timestamp: 100, date: '15/12/2026', paymentMethod: 'Crédito', total: 245700, status: 'completed', items: [{ sku: '835', name: 'TOPOS VAN CLIF', qty: 0.63, unit: 'g', total: 245700 }] },
    { id: 'TX-99012', timestamp: 200, date: '19/12/2026', paymentMethod: 'Crédito', total: 518700, status: 'completed', items: [{ sku: '904', name: 'DIJE VIRGEN GUADALUPE', qty: 1.33, unit: 'g', total: 518700 }] },
    { id: 'TX-99038', timestamp: 300, date: '22/12/2026', paymentMethod: 'Crédito', total: 487500, status: 'completed', items: [{ sku: '1065', name: 'DIJE LIBELULA', qty: 0.54, unit: 'g', total: 210600 }, { sku: '677', name: 'TOPO BOLA', qty: 0.71, unit: 'g', total: 276900 }] },
    { id: 'TX-98926', timestamp: 150, date: '12/12/2026', paymentMethod: 'Crédito', total: 316000, status: 'Reversada', items: [{ sku: '1233', name: 'DIIJE PLACA', qty: 0.81, unit: 'g', total: 316000 }] }
  ];
  app.data.abonosVentas = [
    {
      id: 'AB-V-1',
      timestamp: 400,
      date: '2026-12-22',
      customer: 'Juan castaño',
      creditId: 'CC-004',
      amount: 434000,
      method: 'Transferencia',
      targetAccount: 'Cuenta Sharick',
      cashier: 'ZHARICK CAROLINA',
      allocations: [
        { invoiceId: 'TX-98952', creditId: 'CC-004', amount: 245700, reversedAmount: 0 },
        { invoiceId: 'TX-99012', creditId: 'CC-004', amount: 188300, reversedAmount: 0 }
      ],
      status: 'Confirmado'
    }
  ];

  const report = app.getCustomerCreditDetailReport('CC-004');
  assert.equal(report.activeInvoicesCount, 3);
  assert.equal(report.itemsCount, 4);
  const tx99012 = report.invoices.find(r => r.tx.id === 'TX-99012');
  assert.equal(tx99012.paidForTx, 188300);
  assert.equal(tx99012.pendingForTx, 330400);
  assert.equal(tx99012.invoiceStatus, 'Abono parcial');

  App.prototype.viewCustomerCreditDetail.call(app, 'CC-004');
  assert.match(els['cust-cred-detail-tx-tbody'].innerHTML, /DIJE LIBELULA/);
  assert.match(els['cust-cred-detail-tx-tbody'].innerHTML, /TOPO BOLA/);
  assert.match(els['cust-cred-detail-abonos-tbody'].innerHTML, /AB-V-1/);
  assert.equal(els['cust-cred-detail-abono-btn'].style.display, 'inline-flex');
});

test('customer movements modal and PDF display grams for every product without truncating multi-item invoices', () => {
  const { app, App, inputs } = browserHarness();
  const els = inputs({
    'cust-mov-modal-title': '',
    'cust-mov-modal-subtitle': '',
    'cust-mov-total-billed': '',
    'cust-mov-total-paid': '',
    'cust-mov-pending-balance': '',
    'cust-mov-available-credit': '',
    'cust-mov-count-all': '',
    'cust-mov-count-payments': '',
    'cust-mov-count-sales': '',
    'cust-mov-tab-all': '',
    'cust-mov-tab-payments': '',
    'cust-mov-tab-sales': '',
    'cust-mov-tbody': '',
    'cust-mov-abono-btn': ''
  });
  app.data.customers = [
    { id: 'CLI-010', name: 'Juan Castaño', docType: 'CC', document: '10102020', creditLimit: 5000000, creditBalance: 0, status: 'Active' }
  ];
  app.data.products = [
    { id: 'P-835', sku: '835', name: 'TOPOS VAN CLIF', measureType: 'Pesaje', weightUnit: 'g' },
    { id: 'P-904', sku: '904', name: 'DIJE VIRGEN GUADALUPE', measureType: 'Pesaje', weightUnit: 'g' },
    { id: 'P-1216', sku: '1216', name: 'ANILLO GUCCI', measureType: 'Unidades', pieceWeight: 0.49 },
    { id: 'P-MAN', sku: 'M01', name: 'MANILLA TEJIDA', measureType: 'Unidades', isExtra: true }
  ];
  app.data.recentTransactions = [
    {
      id: 'TX-500',
      timestamp: 1000,
      date: '28/12/2026',
      time: '03:15 p. m.',
      customer: 'Juan Castaño',
      customerId: 'CLI-010',
      paymentMethod: 'Efectivo',
      total: 1200000,
      status: 'completed',
      items: [
        { id: 'P-835', sku: '835', name: 'TOPOS VAN CLIF', qty: 0.63, unit: 'g', measureType: 'Pesaje' },
        { id: 'P-904', sku: '904', name: 'DIJE VIRGEN GUADALUPE', qty: 1.33, measureType: 'Pesaje' },
        { id: 'P-1216', sku: '1216', name: 'ANILLO GUCCI', qty: 0.98, unit: 'g', measureType: 'Unidades', pieceWeight: 0.49 },
        { id: 'P-MAN', sku: 'M01', name: 'MANILLA TEJIDA', qty: 2, unit: 'u.', isExtra: true }
      ]
    }
  ];

  const report = app.getCustomerMovementsReport('CLI-010');
  assert.equal(report.movements.length, 1);
  assert.equal(report.movements[0].itemLines.length, 4);
  assert.match(report.movements[0].detail, /0\.63 g/);
  assert.match(report.movements[0].detail, /1\.33 g/);
  assert.match(report.movements[0].detail, /0\.98 g/);
  assert.match(report.movements[0].detail, /MANILLA TEJIDA.*2 u\./);

  app._currentCustomerMovementsId = 'CLI-010';
  app._currentCustomerMovementsFilter = 'all';
  App.prototype.renderCustomerMovementsModal.call(app);
  const modalHtml = els['cust-mov-tbody'].innerHTML;
  assert.match(modalHtml, /\[835\].*TOPOS VAN CLIF.*0\.63 g/);
  assert.match(modalHtml, /\[904\].*DIJE VIRGEN GUADALUPE.*1\.33 g/);
  assert.match(modalHtml, /\[1216\].*ANILLO GUCCI.*0\.98 g/);
  assert.match(modalHtml, /\[M01\].*MANILLA TEJIDA.*2 u\./);

  const builtPdf = app.buildCustomerPaymentsPdfHtml('CLI-010');
  assert.ok(builtPdf);
  assert.match(builtPdf.html, /TOPOS VAN CLIF/);
  assert.match(builtPdf.html, /0\.63 g/);
  assert.match(builtPdf.html, /1\.33 g/);
  assert.match(builtPdf.html, /0\.98 g/);
  assert.match(builtPdf.html, /MANILLA TEJIDA/);
});
