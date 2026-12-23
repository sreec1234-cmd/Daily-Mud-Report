'use strict';
// Build 81: whipstocks, milling assemblies / mills and UBHO subs in the Drill String Master and the BHA picker.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MudDatabase } = require('../src/db');
const T = require('../src/stage2/tubulars');
const BHA = require('../src/services/bha');

const IN = 25.4;
async function adminDb(file = null) {
  const db = await MudDatabase.open(file);
  db.createFirstAdmin({ username: 'admin', full_name: 'Admin', password: 'secret1' });
  return db;
}

test('a new database has whipstocks, mills and UBHO subs with their own types', async () => {
  const db = await adminDb();
  const byType = (t) => db.listDrillStringMaster({ category: 'Downhole tool' }).filter((m) => m.component_type === t);
  const whip = byType('Whipstock'); const mill = byType('Mill'); const ubho = byType('UBHO sub');
  assert.equal(whip.length, T.whipstockRows().length);
  assert.equal(mill.length, T.millRows().length);
  assert.equal(ubho.length, T.BODY_SIZES.length * 3);
  for (const cfg of ['one-trip whipstock with window milling assembly', 'hydraulic-set whipstock', 'mechanical-set whipstock', 'retrievable whipstock', 'whipstock with packer', 'open-hole whipstock']) {
    assert.ok(whip.some((w) => w.description.includes(cfg)), cfg);
  }
  for (const m of ['window milling assembly', 'lead (window / starting) mill', 'follow mill', 'watermelon (string) mill', 'taper mill', 'junk mill', 'pilot mill', 'section mill']) {
    assert.ok(mill.some((w) => w.description.includes(m)), m);
  }
  // A 9-5/8" 47 lb/ft window mill passes the drift (8.525 in).
  const w = mill.find((m) => m.description.startsWith('8-1/2" lead'));
  assert.ok(w.od_mm < 8.525 * IN && w.id_mm > 0 && w.length_m > 0 && w.connection);
  assert.ok(ubho.some((u) => u.description === '6-3/4" orienting (UBHO) sub'));
  assert.equal(db.listDrillStringMaster().filter((m) => m.component_type === 'Sub' && /UBHO/.test(m.description)).length, 0);
  // Every row is recognised as its own type from the description alone.
  for (const r of T.millingToolRows()) assert.equal(BHA.classify(r.description), r.component_type, r.description);
});

test('upgrading a version 37 database retypes the UBHO subs and adds the new rows once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dmr81-'));
  const file = path.join(dir, 'mud.db');
  const db = await adminDb(file);
  db.db.run("DELETE FROM drillstring_master WHERE component_type IN ('Whipstock', 'Mill') OR description LIKE '%non-magnetic UBHO sub' OR description LIKE '%UBHO sub with float bore'");
  db.db.run("UPDATE drillstring_master SET component_type = 'Sub' WHERE component_type = 'UBHO sub'");
  db.db.run('PRAGMA user_version = 37');
  db.save();
  const up = await MudDatabase.open(file);
  assert.equal(up._scalar('PRAGMA user_version'), 40);
  const types = up.listDrillStringMaster().map((m) => m.component_type);
  assert.equal(types.filter((t) => t === 'Whipstock').length, T.whipstockRows().length);
  assert.equal(types.filter((t) => t === 'UBHO sub').length, T.BODY_SIZES.length * 3);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.v37-backup-')));
  assert.deepEqual(up.loadDownholeTools(), { added: 0, filled: 0 });
});

test('a milling BHA with a mill or whipstock at the bottom needs no bit', () => {
  const row = (description, od, id, len) => ({ description, od_mm: od * IN, id_mm: id * IN, length_m: len });
  const milling = [row('8-1/2" window milling assembly', 8.5, 2, 4.6), row('6-1/2" UBHO sub', 6.5, 2.8125, 0.9), row('6-1/2" drill collar', 6.5, 2.8125, 9.1)];
  let v = BHA.validate(milling);
  assert.equal(v.general.filter((g) => /No bit/.test(g.message)).length, 0);
  assert.deepEqual(v.types.slice(0, 2), ['Mill', 'UBHO sub']);
  v = BHA.validate([...milling].reverse());
  assert.equal(v.order, 'top-down');
  v = BHA.validate([row('9-5/8" hydraulic-set whipstock', 8, 2, 7.3), ...milling.slice(1)]);
  assert.equal(v.general.filter((g) => /No bit/.test(g.message)).length, 0);
  v = BHA.validate(milling.slice(1));
  assert.ok(v.general.some((g) => /No bit/.test(g.message)));
});
