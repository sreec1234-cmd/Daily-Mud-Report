'use strict';
// Report logos of a well (Well configuration → Company logo / Customer logo): a PNG or JPEG picture each, shown in
// the header of GENERATE DMR (company logo on the left, customer logo on the right of both sheets).
const { str } = require('../stage1/core');

const KINDS = { company: 'Company logo', customer: 'Customer logo' };
const MAX_BYTES = 2 * 1024 * 1024;

const V20_SQL = `
CREATE TABLE well_logos (
  well_id    INTEGER NOT NULL REFERENCES wells(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('company','customer')),
  file_name  TEXT,
  mime       TEXT NOT NULL,
  width      INTEGER NOT NULL,
  height     INTEGER NOT NULL,
  data       BLOB NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_by TEXT,
  PRIMARY KEY (well_id, kind)
);
`;

// Type and size in pixels of a PNG or JPEG picture; null for anything else.
function imageInfo(buf) {
  const b = Buffer.from(buf);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('ascii', 12, 16) === 'IHDR') {
    return { mime: 'image/png', ext: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      // Start of frame (baseline, progressive ...), not DHT (c4), JPG (c8) or DAC (cc).
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { mime: 'image/jpeg', ext: 'jpeg', width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

const methods = {
  // Both logos of the well, with the picture as bytes for the preview.
  getWellLogos(wellId) {
    if (!this._get('SELECT id FROM wells WHERE id = ?', [wellId])) throw new Error('Well not found.');
    const rows = this._all('SELECT * FROM well_logos WHERE well_id = ?', [wellId]);
    return Object.fromEntries(Object.keys(KINDS).map((k) => {
      const r = rows.find((x) => x.kind === k);
      return [k, r ? { kind: k, label: KINDS[k], file_name: r.file_name, mime: r.mime, width: r.width, height: r.height, bytes: new Uint8Array(r.data), updated_at: r.updated_at, updated_by: r.updated_by } : null];
    }));
  },
  _wellLogo(wellId, kind) {
    const r = this._get('SELECT * FROM well_logos WHERE well_id = ? AND kind = ?', [wellId, kind]);
    if (!r) return null;
    const info = imageInfo(r.data);
    return info ? { ...info, data: Buffer.from(r.data) } : null;
  },
  saveWellLogo(wellId, kind, { bytes, name = null } = {}) {
    const well = this._get('SELECT id FROM wells WHERE id = ?', [wellId]);
    if (!well) throw new Error('Well not found.');
    if (!KINDS[kind]) throw new Error('Choose the company or the customer logo.');
    if (!bytes || !bytes.length) throw new Error('Choose a picture.');
    if (bytes.length > MAX_BYTES) throw new Error('The picture is larger than 2 MB: save it smaller and try again.');
    const info = imageInfo(bytes);
    if (!info) throw new Error('The logo must be a PNG or JPEG picture.');
    if (!(info.width > 0 && info.height > 0)) throw new Error('The picture has no size.');
    return this._tx(() => {
      this._run(`INSERT INTO well_logos(well_id, kind, file_name, mime, width, height, data, updated_at, updated_by) VALUES (?,?,?,?,?,?,?, datetime('now','localtime'), ?)
        ON CONFLICT(well_id, kind) DO UPDATE SET file_name = excluded.file_name, mime = excluded.mime, width = excluded.width, height = excluded.height,
          data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
      [wellId, kind, str(name), info.mime, info.width, info.height, new Uint8Array(bytes), this._user()]);
      this._audit({ well_id: wellId, module: 'well', action: 'save-logo', entity: 'wells', entity_id: wellId, details: { kind, file: str(name), width: info.width, height: info.height } });
      return { saved: true, kind, ...info };
    });
  },
  deleteWellLogo(wellId, kind) {
    if (!KINDS[kind]) throw new Error('Choose the company or the customer logo.');
    return this._tx(() => {
      this._run('DELETE FROM well_logos WHERE well_id = ? AND kind = ?', [wellId, kind]);
      this._audit({ well_id: wellId, module: 'well', action: 'delete-logo', entity: 'wells', entity_id: wellId, details: { kind } });
      return { deleted: true };
    });
  },
};

const perms = { getWellLogos: 'read', saveWellLogo: 'edit', deleteWellLogo: 'edit' };
module.exports = { methods, perms, V20_SQL, imageInfo, KINDS };
