'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { browserHarness } = require('./helpers');

test('renderCategoryPills displays units for extras categories instead of 0.00g and grams for weighted categories', () => {
  const { app, App, inputs } = browserHarness();
  const els = inputs({ 'pos-category-pills': '' });
  app.selectedCategory = 'all';
  app.data.categories = [
    { id: 'oro18k', name: 'Oro 18K', type: 'general', availableGrams: 12.5 },
    { id: 'esmeraldas', name: 'ESMERALDAS', type: 'general', inventoryScope: 'extra', availableGrams: 56.21 },
    { id: 'manillastejidas', name: 'manillas tejidas', type: 'extras', isExtra: true, availableUnits: 100, availableGrams: 0 }
  ];

  App.prototype.renderCategoryPills.call(app);
  const html = els['pos-category-pills'].innerHTML;
  assert.match(html, /Oro 18K.*12,50g/);
  assert.match(html, /ESMERALDAS.*56,21g/);
  assert.match(html, /manillas tejidas.*100 u\./);
  assert.doesNotMatch(html, /manillas tejidas.*0\.00g/);
});

test('renderPOSProducts explains uncreated products for populated extras categories and matches categoryName fallback', () => {
  const { app, App, inputs } = browserHarness();
  const els = inputs({ 'pos-products-grid': '', 'pos-product-search': '' });
  app.data.categories = [
    { id: 'manillastejidas', name: 'manillas tejidas', type: 'extras', isExtra: true, availableUnits: 100, availableGrams: 0 }
  ];
  app.data.products = [];
  app.selectedCategory = 'manillastejidas';

  App.prototype.renderPOSProducts.call(app);
  assert.match(els['pos-products-grid'].innerHTML, /tiene 100 u\. iniciales, pero aún no tiene productos creados/);

  app.data.products = [
    { id: 'PRD-901', sku: 'MAN-001', name: 'Manilla Tejida Oro', category: '', categoryName: 'manillas tejidas', measureType: 'Unidades', weightUnit: 'u.', stock: 100, cost: 6000, price: 0, isExtra: true, status: 'active' }
  ];
  App.prototype.renderPOSProducts.call(app);
  assert.match(els['pos-products-grid'].innerHTML, /Manilla Tejida Oro/);
  assert.match(els['pos-products-grid'].innerHTML, /100 u\./);
});
