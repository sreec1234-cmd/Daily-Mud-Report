'use strict';
// Master Inventory: one central product list shared by every well, with per-well product assignment.
const { isBlank, num, str } = require('./core');

const STATUSES = ['Active', 'Inactive', 'Discontinued'];
const FIELDS = [
  { key: 'code', label: 'Product Code', required: true, synonyms: ['code', 'item code', 'product id', 'material code', 'sap code', 'part number'] },
  { key: 'name', label: 'Product Name', required: true, synonyms: ['name', 'product', 'item', 'material', 'trade name'] },
  { key: 'description', label: 'Product Description', synonyms: ['description', 'desc', 'details'] },
  { key: 'category', label: 'Product Category', synonyms: ['category', 'function', 'class'] },
  { key: 'product_group', label: 'Product Group', synonyms: ['group', 'family', 'product family'] },
  { key: 'unit', label: 'Unit of Measurement', required: true, synonyms: ['uom', 'unit', 'units', 'unit of measure', 'packing unit'] },
  { key: 'sg', label: 'Specific Gravity', type: 'number', min: 0.1, max: 10, synonyms: ['sg', 's.g.', 'spec gravity', 'specific gravity'] },
  { key: 'density_kgm3', label: 'Density', type: 'number', quantity: 'density', unit: 'kg/m3', synonyms: ['density', 'bulk density'] },
  { key: 'packaging', label: 'Packaging Type', synonyms: ['packaging', 'package', 'pack size', 'unit size', 'packing'] },
  { key: 'pack_size', label: 'Pack Size', type: 'number', min: 0, synonyms: ['pack qty', 'net content', 'net weight', 'net quantity', 'size per unit', 'qty per unit'] },
  { key: 'pack_unit', label: 'Pack Size Unit', synonyms: ['pack unit', 'pack size unit', 'net content unit', 'net unit'] },
  { key: 'consumption_unit', label: 'Standard Consumption Unit', synonyms: ['consumption unit', 'usage unit', 'treatment unit'] },
  { key: 'supplier', label: 'Supplier', synonyms: ['supplier', 'vendor', 'manufacturer'] },
  { key: 'unit_price', label: 'Product Cost', type: 'number', min: 0, synonyms: ['cost', 'price', 'unit price', 'unit cost', 'rate'] },
  { key: 'currency', label: 'Currency', synonyms: ['currency', 'curr', 'ccy'] },
  { key: 'status', label: 'Product Status', type: 'enum', options: STATUSES, synonyms: ['status', 'active'] },
];
const COLS = FIELDS.map((f) => f.key);

const methods = {
  listProductCategories() { return this._all('SELECT c.*, (SELECT COUNT(*) FROM products WHERE category_id = c.id) AS products FROM product_categories c ORDER BY name'); },
  _categoryId(name) {
    if (isBlank(name)) return null;
    const n = String(name).trim();
    return this._scalar('SELECT id FROM product_categories WHERE name = ?', [n]) || this._run('INSERT INTO product_categories(name) VALUES (?)', [n]);
  },

  listProductMaster({ search = '', status = '', category = '', wellId = null } = {}) {
    const q = `%${String(search).trim()}%`;
    return this._all(`
      SELECT p.*, wp.id AS well_link_id, wp.unit_price AS well_price, wp.min_stock AS well_min_stock, wp.status AS well_status,
        (SELECT COUNT(*) FROM product_usage u WHERE u.product_id = p.id) AS usage_count
      FROM products p LEFT JOIN well_products wp ON wp.product_id = p.id AND wp.well_id = ?1
      WHERE (p.code LIKE ?2 OR p.name LIKE ?2 OR COALESCE(p.description,'') LIKE ?2 OR COALESCE(p.supplier,'') LIKE ?2)
        AND (?3 = '' OR p.status = ?3) AND (?4 = '' OR p.category = ?4)
      ORDER BY p.category, p.name`, [wellId, q, status || '', category || '']);
  },

  // The master product list as an Excel file, in the import template's columns so it can be edited and imported
  // again. The filter is the one on the Master product list tab; with none, every product is in the file.
  async exportProductMaster({ search = '', status = '', category = '' } = {}) {
    const rows = this.listProductMaster({ search, status, category }).map((p) => ({ ...p, status: p.status || 'Active' }));
    const info = [];
    if (String(search).trim()) info.push(['Search', String(search).trim()]);
    if (category) info.push(['Category', category]);
    if (status) info.push(['Status', status]);
    return require('../services/importer').listWorkbook(importSpecs.inventory, rows, { title: 'Master product list', info });
  },

  saveProductMaster(p) {
    if (isBlank(p.code) || isBlank(p.name)) throw new Error('Product code and name are required.');
    if (!isBlank(p.status) && !STATUSES.includes(p.status)) throw new Error(`Status must be one of ${STATUSES.join(', ')}.`);
    return this._tx(() => {
      const code = String(p.code).trim();
      const clash = this._get('SELECT id FROM products WHERE code = ? AND id IS NOT ?', [code, p.id || null]);
      if (clash) throw new Error(`Product code ${code} already exists.`);
      if (p.id) this._checkVersion('products', p.id, p.row_version);
      const id = this._writeProduct(p.id || null, p, 'manual');
      return id;
    });
  },
  _writeProduct(id, p, how, batchId = null) {
    const vals = {
      code: String(p.code).trim(), name: String(p.name).trim(), description: str(p.description), category: str(p.category),
      category_id: this._categoryId(p.category), product_group: str(p.product_group), unit: str(p.unit), sg: num(p.sg),
      density_kgm3: num(p.density_kgm3) ?? (num(p.sg) !== null ? num(p.sg) * 1000 : null), packaging: str(p.packaging),
      unit_size: str(p.packaging), pack_size: num(p.pack_size), pack_unit: str(p.pack_unit), consumption_unit: str(p.consumption_unit), supplier: str(p.supplier),
      unit_price: num(p.unit_price) ?? 0, currency: str(p.currency) ? String(p.currency).toUpperCase() : null,
      status: str(p.status) || 'Active',
    };
    vals.active = vals.status === 'Active' ? 1 : 0;
    const cols = Object.keys(vals);
    if (id) {
      const before = this._get('SELECT * FROM products WHERE id = ?', [id]);
      this._run(`UPDATE products SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now','localtime'), updated_by = ?, import_batch_id = COALESCE(?, import_batch_id), row_version = row_version + 1 WHERE id = ?`,
        [...Object.values(vals), this._user(), batchId, id]);
      if (how === 'manual') this._audit({ module: 'inventory', action: 'update-product', entity: 'products', entity_id: id, details: { code: vals.code, before } });
      return id;
    }
    const newId = this._run(`INSERT INTO products(${cols.join(', ')}, created_at, updated_at, updated_by, import_batch_id) VALUES (${cols.map(() => '?').join(', ')}, datetime('now','localtime'), datetime('now','localtime'), ?, ?)`,
      [...Object.values(vals), this._user(), batchId]);
    if (how === 'manual') this._audit({ module: 'inventory', action: 'create-product', entity: 'products', entity_id: newId, details: { code: vals.code } });
    return newId;
  },

  listWellProducts(wellId) {
    return this._all(`SELECT wp.*, p.code, p.name, p.category, p.unit, p.packaging, p.unit_price AS master_price, p.currency AS master_currency, p.status AS master_status
      FROM well_products wp JOIN products p ON p.id = wp.product_id WHERE wp.well_id = ? ORDER BY p.category, p.name`, [wellId]);
  },
  // Assign (or remove) master products to a well; the master record is never copied.
  setWellProducts(wellId, productIds, assigned = true) {
    return this._tx(() => {
      this._wellOrThrow(wellId);
      for (const pid of productIds) {
        if (assigned) {
          this._run(`INSERT INTO well_products(well_id, product_id, created_by, updated_by) VALUES (?,?,?,?)
            ON CONFLICT(well_id, product_id) DO UPDATE SET status = 'Active', updated_at = datetime('now','localtime'), updated_by = excluded.updated_by`, [wellId, pid, this._user(), this._user()]);
        } else {
          const used = this._scalar('SELECT COUNT(*) FROM product_usage u JOIN reports r ON r.id = u.report_id WHERE r.well_id = ? AND u.product_id = ?', [wellId, pid]);
          if (used) this._run("UPDATE well_products SET status = 'Inactive', updated_by = ? WHERE well_id = ? AND product_id = ?", [this._user(), wellId, pid]);
          else this._run('DELETE FROM well_products WHERE well_id = ? AND product_id = ?', [wellId, pid]);
        }
      }
      this._audit({ well_id: wellId, module: 'inventory', action: assigned ? 'assign-products' : 'unassign-products', details: { count: productIds.length } });
      this._touchModule(wellId, 'inventory');
      return this.listWellProducts(wellId).length;
    });
  },
  updateWellProduct(wellId, productId, { unit_price, currency, min_stock, status }) {
    return this._tx(() => {
      this._run(`UPDATE well_products SET unit_price = ?, currency = ?, min_stock = ?, status = COALESCE(?, status), updated_at = datetime('now','localtime'), updated_by = ?, row_version = row_version + 1
        WHERE well_id = ? AND product_id = ?`, [num(unit_price), str(currency), num(min_stock), str(status), this._user(), wellId, productId]);
      this._audit({ well_id: wellId, module: 'inventory', action: 'update-well-product', entity: 'products', entity_id: productId, details: { unit_price, currency, min_stock, status } });
      this._touchModule(wellId, 'inventory');
      return true;
    });
  },
};

const importSpecs = {
  inventory: {
    title: 'Master Inventory / Product List',
    sheetName: 'Products',
    // Product lists kept in their own layout (no codes, pack size over two columns, price column named with
    // its currency) are read into the template's columns.
    extract: (doc, sheets) => require('../services/masters').productsForImport(sheets),
    pdf: false,
    fields: FIELDS,
    keyFields: ['code'],
    recordLabel: 'Product code',
    wellScoped: false,
    examples: [
      { code: 'BAR-4.2', name: 'Barite API 4.2', description: 'Weighting agent', category: 'Weighting agent', product_group: 'Weighting', unit: 'sack', sg: 4.2, packaging: '100 lb sack', consumption_unit: 'lb', supplier: 'Supplier A', unit_price: 12.5, currency: 'USD', status: 'Active' },
      { code: 'EMUL-P', name: 'Primary emulsifier', category: 'Emulsifier', product_group: 'OBM chemicals', unit: 'drum', sg: 0.94, packaging: '55 gal drum', consumption_unit: 'gal', supplier: 'Supplier B', unit_price: 640, currency: 'USD', status: 'Active' },
    ],
    validate(records, ctx) {
      const currencies = new Set(this.listCurrencies().map((c) => c.code));
      const update = ctx.options.updateExisting !== false;
      for (const r of records) {
        if (r.currency && !currencies.has(String(r.currency).toUpperCase())) r._errors.push({ type: 'value', field: 'currency', message: `Currency ${r.currency} is not set up` });
        const existing = r.code ? this._get('SELECT id FROM products WHERE code = ?', [String(r.code).trim()]) : null;
        if (existing) {
          if (update) r._warnings.push({ message: 'Existing product: will be updated' });
          else r._errors.push({ type: 'duplicate', field: 'code', message: `Product code ${r.code} already exists in the master list` });
          r._existing = existing.id;
        }
      }
      return [];
    },
    commit(rows, ctx) {
      let imported = 0; let updated = 0;
      const undo = { inserted: [], updated: [], linked: [] };
      // Codes made from product names (the list had none): a product already in the master list with the
      // same name is updated under its own code instead of being added twice.
      const generated = ctx.sheet && ctx.sheet.generatedCodes;
      for (const r of rows) {
        if (generated && generated.has(String(r.code).trim())) {
          const byName = this._get('SELECT code FROM products WHERE lower(name) = lower(?)', [String(r.name).trim()]);
          if (byName) r.code = byName.code;
        }
        const existing = this._get('SELECT * FROM products WHERE code = ?', [String(r.code).trim()]);
        if (existing) {
          // Only the columns present in the file replace master values; blank cells keep what is there.
          const merged = { ...existing };
          for (const k of COLS) if (r[k] !== null && r[k] !== undefined) merged[k] = r[k];
          merged.category = r.category ?? existing.category;
          this._writeProduct(existing.id, merged, 'import', ctx.batchId);
          undo.updated.push(existing);
          updated++;
        } else {
          undo.inserted.push(this._writeProduct(null, r, 'import', ctx.batchId));
          imported++;
        }
        if (ctx.wellId && ctx.options.linkToWell !== false) {
          const pid = this._scalar('SELECT id FROM products WHERE code = ?', [String(r.code).trim()]);
          if (!this._get('SELECT id FROM well_products WHERE well_id = ? AND product_id = ?', [ctx.wellId, pid])) {
            this._run('INSERT INTO well_products(well_id, product_id, created_by) VALUES (?,?,?)', [ctx.wellId, pid, this._user()]);
            undo.linked.push(pid);
          }
        }
      }
      return { imported, updated, target_table: 'products', undo };
    },
    undo(u, batch) {
      for (const pid of u.linked || []) this._run('DELETE FROM well_products WHERE well_id = ? AND product_id = ?', [batch.well_id, pid]);
      for (const id of u.inserted || []) {
        const used = this._scalar('SELECT COUNT(*) FROM product_usage WHERE product_id = ?', [id]) + this._scalar('SELECT COUNT(*) FROM well_products WHERE product_id = ?', [id]);
        if (used) this._run("UPDATE products SET status = 'Inactive', active = 0 WHERE id = ?", [id]);
        else this._run('DELETE FROM products WHERE id = ?', [id]);
      }
      for (const before of u.updated || []) {
        const { id, ...rest } = before;
        const cols = Object.keys(rest);
        this._run(`UPDATE products SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...Object.values(rest), id]);
      }
    },
  },
};

const perms = {
  listProductCategories: 'read', listProductMaster: 'read', exportProductMaster: 'read', saveProductMaster: 'edit',
  listWellProducts: 'read', setWellProducts: 'edit', updateWellProduct: 'edit',
};

module.exports = { methods, perms, importSpecs, STATUSES };
