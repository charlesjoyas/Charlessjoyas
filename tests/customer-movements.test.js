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
