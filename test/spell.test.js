'use strict';
// Build 77: the right-click menu of the text boxes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { menuTemplate, MUD_TERMS } = require('../src/spell');

const FLAGS = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };
const spy = () => { const calls = []; const f = (k) => (...a) => calls.push([k, ...a]); return { calls, replace: f('replace'), add: f('add'), addTerms: f('addTerms'), toggle: f('toggle'), edit: f('edit') }; };
const labels = (t) => t.filter((i) => i.type !== 'separator').map((i) => i.label);

test('a misspelled word shows its suggestions and Add to dictionary, then the edit commands', () => {
  const act = spy();
  const t = menuTemplate({ isEditable: true, misspelledWord: 'maintan', dictionarySuggestions: ['maintain', 'maintains'], editFlags: FLAGS }, { on: true, missing: 3 }, act);
  assert.deepEqual(labels(t), ['maintain', 'maintains', 'Add "maintan" to dictionary', 'Add the usual mud terms to dictionary…', 'Cut', 'Copy', 'Paste', 'Select all', 'Check spelling']);
  t[0].click(); t.find((i) => /^Add "/.test(i.label)).click(); t.find((i) => i.label === 'Paste').click();
  assert.deepEqual(act.calls, [['replace', 'maintain'], ['add', 'maintan'], ['edit', 'paste']]);
});

test('no suggestions, terms already added, spell check off, correct word', () => {
  const p = { isEditable: true, misspelledWord: 'zzqx', dictionarySuggestions: [], editFlags: FLAGS };
  const none = menuTemplate(p, { on: true, missing: 0 }, spy());
  assert.equal(none[0].label, 'No suggestions'); assert.equal(none[0].enabled, false);
  assert.ok(!labels(none).some((l) => /mud terms/.test(l)));
  const edit = ['Cut', 'Copy', 'Paste', 'Select all', 'Check spelling'];
  const off = menuTemplate(p, { on: false, missing: 3 }, spy());
  assert.deepEqual(labels(off), edit); assert.equal(off.at(-1).checked, false);
  assert.deepEqual(labels(menuTemplate({ ...p, misspelledWord: '' }, { on: true, missing: 3 }, spy())), edit);
});

test('outside a text box: Copy for selected text, else no menu', () => {
  assert.deepEqual(labels(menuTemplate({ isEditable: false, selectionText: 'abc', editFlags: FLAGS }, { on: true }, spy())), ['Copy']);
  assert.equal(menuTemplate({ isEditable: false, selectionText: ' ', editFlags: FLAGS }, { on: true }, spy()), null);
});

test('the mud terms have no duplicates and none all in capitals (never flagged)', () => {
  assert.equal(new Set(MUD_TERMS).size, MUD_TERMS.length);
  assert.ok(MUD_TERMS.every((w) => w !== w.toUpperCase()));
});
