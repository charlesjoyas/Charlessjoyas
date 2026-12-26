'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { browserHarness } = require('./helpers');

test('renderSuppliersTable includes Movimientos and PDF buttons for every supplier and filters via search bar', () => {
  const { app, App, inputs } = browserHarness();
  app.renderSuppliersTable = App.prototype.renderSuppliersTable.bind(app);
  const els = inputs({
    'suppliers-tbody': '',
    'suppliers-count-badge': '',
    'suppliers-search-input': ''
  });
  app.data.suppliers = [
    { id: 'PRV-001', nit: '900111222', name: 'Fredy Alaska', phone: '3205675131', email: 'fredy@test.com', bank: 'Bancolombia', accountNumber: '12345', creditBalance: 0, status: 'Active' },
    { id: 'PRV-002', nit: '800333444', name: 'DH Hernandez Joyeros', phone: '3112223344', email: 'dh@test.com', bank: 'Davivienda', accountNumber: '98765', creditBalance: 500000, status: 'Active' }
  ];

  App.prototype.renderSuppliersTable.call(app);
  let html = els['suppliers-tbody'].innerHTML;
  assert.match(html, /openSupplierMovementsModal\('PRV-001'\)/);
  assert.match(html, /openSupplierMovementsModal\('PRV-002'\)/);
  assert.match(html, /exportSupplierPaymentsPdf\('PRV-001'\)/);
  assert.match(html, /exportSupplierPaymentsPdf\('PRV-002'\)/);
  assert.equal(els['suppliers-count-badge'].textContent, '2 proveedores');

  App.prototype.onSuppliersSearch.call(app, 'hernandez');
  html = els['suppliers-tbody'].innerHTML;
  assert.doesNotMatch(html, /PRV-001/);
  assert.match(html, /PRV-002/);
  assert.equal(els['suppliers-count-badge'].textContent, '1 de 2 proveedores');

  App.prototype.onSuppliersSearch.call(app, 'bancolombia');
  html = els['suppliers-tbody'].innerHTML;
  assert.match(html, /PRV-001/);
  assert.doesNotMatch(html, /PRV-002/);

  App.prototype.onSuppliersSearch.call(app, 'inexistente-xyz');
  html = els['suppliers-tbody'].innerHTML;
  assert.match(html, /No se encontraron proveedores/);
  assert.equal(els['suppliers-count-badge'].textContent, '0 de 2 proveedores');

  App.prototype.resetSuppliersSearch.call(app);
  assert.equal(els['suppliers-count-badge'].textContent, '2 proveedores');
});

test('getSupplierMovementsReport aggregates credit purchases, direct legacy paid POs, abonosCompras without double-counting, and opening credits', () => {
  const { app } = browserHarness();
  app.data.suppliers = [
    { id: 'PRV-001', name: 'Fredy Alaska', nit: '900111', creditBalance: 1500000, status: 'Active' },
    { id: 'PRV-002', name: 'Otro Proveedor', nit: '800222', creditBalance: 900000, status: 'Active' }
  ];
  app.data.supplierCredits = [
    { id: 'CP-001', supplier: 'Fredy Alaska', supplierId: 'PRV-001', date: '2026-10-01', totalOwed: 5000000, paidAmount: 3500000, pendingAmount: 1500000, purchaseOrderIds: ['OC-101', 'OC-102'], status: 'Pendiente' },
    { id: 'CP-999', supplier: 'Otro Proveedor', supplierId: 'PRV-002', date: '2026-10-01', totalOwed: 900000, paidAmount: 0, pendingAmount: 900000, status: 'Pendiente' }
  ];
  app.data.purchases = [
    // Legacy direct paid PO without AB-C
    { id: 'OC-100', timestamp: 1000, date: '2026-10-05', supplier: 'Fredy Alaska', supplierId: 'PRV-001', productSku: '701', productName: 'Pulso Oro', quantity: 2, measureType: 'Pesaje', paymentMethod: 'Efectivo', paymentStatus: 'Pagado Total', paidAmount: 800000, total: 800000, status: 'Recibido' },
    // Paid on creation with linked AB-C (must NOT double-count paidAmount)
    { id: 'OC-101', timestamp: 2000, date: '2026-11-10', supplier: 'Fredy Alaska', supplierId: 'PRV-001', productSku: '702', productName: 'Cadena Cubana', quantity: 5, measureType: 'Pesaje', paymentMethod: 'Efectivo', paymentStatus: 'Pagado Total', paidAmount: 2000000, total: 2000000, debtCreditId: 'CP-001', status: 'Recibido' },
    // Credit purchase
    { id: 'OC-102', timestamp: 3000, date: '2026-11-12', supplier: 'Fredy Alaska', supplierId: 'PRV-001', productSku: '703', productName: 'Anillo', quantity: 1, measureType: 'Unidades', paymentMethod: 'Crédito Proveedor', paymentStatus: 'Pendiente', paidAmount: 0, total: 1500000, debtCreditId: 'CP-001', status: 'Recibido' },
    // Reversed purchase (excluded from totals)
    { id: 'OC-103', timestamp: 3500, date: '2026-11-13', supplier: 'Fredy Alaska', supplierId: 'PRV-001', productSku: '704', productName: 'Aretes', quantity: 1, measureType: 'Unidades', paymentMethod: 'Crédito Proveedor', total: 999999, status: 'Reversada' },
    // Other supplier purchase
    { id: 'OC-999', timestamp: 4000, date: '2026-11-14', supplier: 'Otro Proveedor', supplierId: 'PRV-002', total: 900000, paymentMethod: 'Crédito Proveedor', status: 'Recibido' }
  ];
  app.data.abonosCompras = [
    { id: 'AB-C-101', timestamp: 2100, date: '2026-11-10', supplier: 'Fredy Alaska', supplierId: 'PRV-001', creditId: 'CP-001', poId: 'CP-001', amount: 2000000, method: 'Efectivo', targetAccount: 'Caja Mostrador (Efectivo)', allocations: [{ purchaseId: 'OC-101', creditId: 'CP-001', amount: 2000000 }], status: 'Confirmado' },
    { id: 'AB-C-102', timestamp: 5000, date: '2026-12-01', supplier: 'Fredy Alaska', supplierId: 'PRV-001', creditId: 'CP-001', poId: 'CP-001', amount: 1500000, method: 'Transferencia', targetAccount: 'CUENTA CHARLES JOYAS SAS', allocations: [{ openingCreditId: 'CP-001', creditId: 'CP-001', amount: 1500000 }], status: 'Confirmado' },
    { id: 'AB-C-VOID', timestamp: 5500, date: '2026-12-02', supplier: 'Fredy Alaska', supplierId: 'PRV-001', creditId: 'CP-001', amount: 0, originalAmount: 500000, refundedAmount: 500000, method: 'Efectivo', status: 'Reversado' },
    { id: 'AB-C-OTHER', timestamp: 6000, date: '2026-12-03', supplier: 'Otro Proveedor', supplierId: 'PRV-002', creditId: 'CP-999', amount: 400000, method: 'Efectivo', status: 'Confirmado' }
  ];

  const report = app.getSupplierMovementsReport('PRV-001');
  assert.ok(report);
  // Billed: OC-100 (800k) + OC-101 (2M) + OC-102 (1.5M) + opening diff on CP-001 (5M - 3.5M = 1.5M) = 5.8M
  assert.equal(report.totalBilled, 5800000);
  // Paid: OC-100 direct (800k) + AB-C-101 (2M) + AB-C-102 (1.5M) = 4.3M (no double counting on OC-101!)
  assert.equal(report.totalPaid, 4300000);
  assert.equal(report.currentDebt, 1500000);
  assert.equal(report.counts.payments, 3);
  assert.ok(!report.movements.some(m => m.reference === 'OC-999' || m.reference === 'AB-C-OTHER'));
});

test('renderSupplierMovementsModal filters payment rows and toggles pay button', () => {
  const { app, App, inputs } = browserHarness();
  const els = inputs({
    'supp-mov-modal-title': '',
    'supp-mov-modal-subtitle': '',
    'supp-mov-total-billed': '',
    'supp-mov-total-paid': '',
    'supp-mov-pending-balance': '',
    'supp-mov-summary-counts': '',
    'supp-mov-count-all': '',
    'supp-mov-count-payments': '',
    'supp-mov-count-purchases': '',
    'supp-mov-tab-all': '',
    'supp-mov-tab-payments': '',
    'supp-mov-tab-purchases': '',
    'supp-mov-tbody': '',
    'supp-mov-abono-btn': ''
  });
  app.isAdminUser = () => true;
  app.data.suppliers = [
    { id: 'PRV-001', name: 'Aristizabal Joyero', nit: '800123', creditBalance: 2500000, bank: 'Bancolombia', accountNumber: '112233', status: 'Active' }
  ];
  app.data.purchases = [
    { id: 'OC-201', timestamp: 1000, date: '2026-12-10', supplier: 'Aristizabal Joyero', productSku: '900', productName: 'Cadena', quantity: 5, measureType: 'Pesaje', paymentMethod: 'Crédito Proveedor', total: 3500000, status: 'Recibido' }
  ];
  app.data.abonosCompras = [
    { id: 'AB-C-201', timestamp: 2000, date: '2026-12-15', supplier: 'Aristizabal Joyero', poId: 'OC-201', amount: 1000000, method: 'Transferencia', status: 'Confirmado' }
  ];

  app._currentSupplierMovementsId = 'PRV-001';
  app._currentSupplierMovementsFilter = 'payments';
  assert.equal(App.prototype.renderSupplierMovementsModal.call(app), true);

  assert.equal(els['supp-mov-count-all'].textContent, '2');
  assert.equal(els['supp-mov-count-payments'].textContent, '1');
  assert.equal(els['supp-mov-count-purchases'].textContent, '1');
  assert.match(els['supp-mov-tbody'].innerHTML, /AB-C-201/);
  assert.doesNotMatch(els['supp-mov-tbody'].innerHTML, /OC-201.*Cadena/);
  assert.equal(els['supp-mov-abono-btn'].style.display, 'inline-flex');
});

test('buildSupplierPaymentsPdfHtml renders Charles Joyas header, escaped supplier data, and fixed-layout tables', () => {
  const { app } = browserHarness();
  app.data.store = {
    name: 'Charles Joyas',
    legalName: 'Inversiones Charles Joyas S.A.S',
    taxId: '901838998-0',
    address: 'Carrera 53 # 47 - 21',
    phone: '323 491 3454'
  };
  app.data.suppliers = [
    { id: 'PRV-007', name: 'DH <script>alert(1)</script> Joyeros', docType: 'NIT', nit: '900555666', phone: '3001234567', bank: 'Bancolombia', accountType: 'Ahorros', accountNumber: '445566', creditBalance: 1200000, status: 'Active' }
  ];
  app.data.supplierCredits = [
    { id: 'CP-003', supplier: 'DH <script>alert(1)</script> Joyeros', supplierId: 'PRV-007', date: '2026-12-01', dueDate: '2026-12-31', totalOwed: 2200000, paidAmount: 1000000, pendingAmount: 1200000, purchaseOrderIds: ['OC-301'], status: 'Pendiente' }
  ];
  app.data.purchases = [
    { id: 'OC-301', timestamp: 1000, date: '2026-12-01', supplier: 'DH <script>alert(1)</script> Joyeros', supplierId: 'PRV-007', productSku: '880', productName: 'Dije Diamantado', quantity: 2, measureType: 'Unidades', paymentMethod: 'Crédito Proveedor', paymentStatus: 'Pendiente', total: 2200000, debtCreditId: 'CP-003', status: 'Recibido' }
  ];
  app.data.abonosCompras = [
    { id: 'AB-C-6d7b69d6-eb57-4175-b281-a0df19474f93-1', timestamp: 2000, date: '2026-12-26', supplier: 'DH <script>alert(1)</script> Joyeros', supplierId: 'PRV-007', creditId: 'CP-003', amount: 1000000, method: 'Efectivo', targetAccount: 'Efectivo', status: 'Confirmado' }
  ];

  const built = app.buildSupplierPaymentsPdfHtml('PRV-007');
  assert.ok(built);
  assert.match(built.filename, /^Historial_Proveedor_DH_.*_Charles_Joyas_/);
  assert.match(built.html, /Charles Joyas/);
  assert.match(built.html, /Inversiones Charles Joyas S\.A\.S/);
  assert.match(built.html, /901838998-0/);
  assert.match(built.html, /OC-301/);
  assert.match(built.html, /AB-C-6d7b69d6-eb57-4175-b281-a0df19474f93-1/);
  assert.match(built.html, /CP-003/);
  assert.match(built.html, /Bancolombia/);
  assert.match(built.html, /TOTALES CONSOLIDADOS DEL PROVEEDOR:/);
  assert.match(built.html, /table-layout: fixed/);
  assert.doesNotMatch(built.html, /Efectivo · Efectivo/);
  assert.doesNotMatch(built.html, /<script>alert\(1\)<\/script>/);
  assert.match(built.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});
