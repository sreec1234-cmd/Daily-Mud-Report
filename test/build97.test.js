'use strict';
// Build 97: the navigation panel lists every page once, with an icon of the set, and no page was lost.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const R = path.join(__dirname, '..', 'renderer');
const html = fs.readFileSync(path.join(R, 'index.html'), 'utf8');
const all = [...html.matchAll(/<button data-view="([^"]+)"/g)].map((m) => m[1]);

test('every page of the earlier menu is in the navigation panel, once', () => {
  const before = ['dashboard', 'reports', 'wells', 'products', 's1-new', 's1-master', 's1-config', 's1-inventory', 's1-obm', 's1-engineers', 's1-pddp', 's1-mudprog', 's1-survey', 's1-pits', 's1-pumps', 's1-solids', 's1-formations', 's1-units', 's1-currency', 's1-validate', 's1-users', 's1-audit', 'settings'];
  assert.deepEqual([...all].sort(), [...before].sort());
});
test('pages for some roles only stay marked', () => {
  assert.match(html, /data-view="s1-new"[^>]*data-perm="edit"/);
  assert.match(html, /data-view="s1-users"[^>]*data-perm="admin"/);
});
test('every icon used is in the set', () => {
  const set = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  const js = ['app.js', 'shell.js'].map((f) => fs.readFileSync(path.join(R, f), 'utf8')).join('\n');
  const used = [...`${html}${js}`.matchAll(/["']#(i-[a-z]+)["']/g)].map((m) => m[1]).concat([...js.matchAll(/icon\('([a-z]+)'\)/g)].map((m) => `i-${m[1]}`));
  assert.ok(used.length > 25);
  used.forEach((u) => assert.ok(set.has(u), u));
});
