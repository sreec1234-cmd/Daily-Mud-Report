'use strict';
// Spell check (build 77), main process side: the right-click menu of the text boxes and the list of mud terms.
// The checking itself is the one built into Electron, which on Windows is the Windows spell checker. Two things follow:
// - Words all in capitals (RADHUMA, QXAN, KOC) are never flagged.
// - "Add to dictionary" adds the word to the Windows dictionary of the user, shared with other programs. So nothing is
//   added without the user asking: the mud terms are offered in the menu, not loaded at the start.
const LANGUAGE = 'en-US';

// Terms the Windows dictionary does not know when they are not all in capitals.
const MUD_TERMS = ['Marrat', 'Najmah', 'Sargelu', 'Mishrif', 'Ratawi', 'Minagish', 'Radhuma', 'Burgan', 'Zubair', 'Shuaiba', 'Mauddud', 'Ahmadi', 'Wara', 'Tayarat', 'Dammam',
  'bbl', 'bbls', 'ppg', 'ppb', 'KCl', 'NaCl', 'CaCl', 'Desander', 'Desilter', 'desander', 'desilter', 'Stratalube', 'barite', 'bentonite', 'xanthan', 'defoamer', 'biocide',
  'flowline', 'washout', 'overpull', 'programme', 'colour', 'centre', 'litre', 'litres', 'metre', 'metres'];

// The menu for a right click. p: the context-menu parameters of Electron. o: { on, missing (mud terms not added yet) }.
// act: { replace(word), add(word), addTerms(), toggle(), edit(role) }. null = no menu (nothing to do there).
function menuTemplate(p, o, act) {
  const f = p.editFlags || {};
  if (!p.isEditable) return (p.selectionText || '').trim() ? [{ label: 'Copy', enabled: f.canCopy !== false, click: () => act.edit('copy') }] : null;
  const items = [];
  const word = o.on ? p.misspelledWord : '';
  if (word) {
    const sug = p.dictionarySuggestions || [];
    if (sug.length) sug.forEach((s) => items.push({ label: s, click: () => act.replace(s) }));
    else items.push({ label: 'No suggestions', enabled: false });
    items.push({ type: 'separator' }, { label: `Add "${word}" to dictionary`, click: () => act.add(word) });
    if (o.missing) items.push({ label: 'Add the usual mud terms to dictionary…', click: () => act.addTerms() });
    items.push({ type: 'separator' });
  }
  items.push({ label: 'Cut', enabled: !!f.canCut, click: () => act.edit('cut') }, { label: 'Copy', enabled: !!f.canCopy, click: () => act.edit('copy') },
    { label: 'Paste', enabled: !!f.canPaste, click: () => act.edit('paste') }, { label: 'Select all', enabled: f.canSelectAll !== false, click: () => act.edit('selectAll') },
    { type: 'separator' }, { label: 'Check spelling', type: 'checkbox', checked: !!o.on, click: () => act.toggle() });
  return items;
}

// Connects a window: languages, the menu, and the on / off switch of the toolbar (app:spell).
function install({ win, ipcMain, Menu, dialog }) {
  const wc = win.webContents; const ses = wc.session;
  let on = true;
  if (process.platform !== 'darwin') ses.setSpellCheckerLanguages([LANGUAGE]);
  ipcMain.handle('app:spell', async (_e, v, at) => {
    on = !!v;
    ses.setSpellCheckerEnabled(on);
    // Text already in a box is checked only once a click moves the cursor in it: switched on from its toolbar, click the
    // points given for the user (the last one is where the cursor was), once the window has taken the new setting.
    if (on && Array.isArray(at) && at.length) {
      await new Promise((r) => { setTimeout(r, 500); });
      if (!on || wc.isDestroyed()) return on;
      const z = wc.getZoomFactor();
      for (const p of at.slice(0, 3)) {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'left', x: Math.round(p.x * z), y: Math.round(p.y * z), clickCount: 1 });
      }
    }
    return on;
  });
  wc.on('context-menu', async (_e, p) => {
    let missing = [];
    if (p.isEditable && p.misspelledWord && on) {
      try { const has = new Set(await ses.listWordsInSpellCheckerDictionary()); missing = MUD_TERMS.filter((w) => !has.has(w)); } catch (err) { missing = []; }
    }
    const t = menuTemplate(p, { on, missing: missing.length }, {
      replace: (w) => wc.replaceMisspelling(w),
      add: (w) => ses.addWordToSpellCheckerDictionary(w),
      addTerms: async () => {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question', buttons: ['Add the terms', 'Cancel'], defaultId: 0, cancelId: 1, title: 'Daily Mud Report',
          message: `Add ${missing.length} mud terms to the dictionary?`,
          detail: `${missing.join(', ')}\n\nThey are added to your Windows dictionary, so other programs that use it will accept them too.`,
        });
        if (response === 0) missing.forEach((w) => ses.addWordToSpellCheckerDictionary(w));
      },
      toggle: () => wc.send('app:spell-toggle'),
      edit: (role) => wc[role](),
    });
    if (t && !win.isDestroyed()) Menu.buildFromTemplate(t).popup({ window: win });
  });
}

module.exports = { LANGUAGE, MUD_TERMS, menuTemplate, install };
