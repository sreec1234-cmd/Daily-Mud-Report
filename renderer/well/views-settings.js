'use strict';
/* global S1, s1view, can, $, $$, esc, blank, toast, call, go, main, state, wellHeader, pill, tag, dv, uu, ul, opt, kpi, progress, issuesList,
   fields, readFields, openModal, ask, dataTable, loadUnits, setWell, Units, auditTable, MODULE_VIEW,
   openImport, downloadTemplate, importHistoryHtml, bindImportHistory */
// Steps 11 and 12 (units, currency), validation and approval, users and audit log.

// ---------- 11. Units ----------
s1view('s1-units', async (selId) => {
  const h = await wellHeader('Unit settings', 'Well management · Step 11', 's1-units');
  if (!h) return;
  const [profiles, cat, wu] = await Promise.all([call('listUnitProfiles'), call('unitCatalog'), call('wellUnits', S1.wellId)]);
  const cur = profiles.find((p) => p.id === Number(selId)) || profiles.find((p) => p.id === wu.profile.id);
  const editable = !cur.builtin && can('edit');
  const reload = (id) => window.S1VIEWS['s1-units'](id);
  const sample = { depth: 3048, mud_weight: 1198.26, flow_rate: 2.271, pressure: 20684, volume: 158.987, hole_size: 311.15 };
  h.body.innerHTML = `
    <div class="notice info">Everything is stored internally in SI units. The unit system only changes how values are shown and entered, so switching it never changes the data.</div>
    <div class="panel"><div class="toolbar" style="margin:0"><div><b>This well uses:</b> ${esc(wu.profile.name)} ${tag(wu.profile.kind === 'custom' ? 'manual' : 'approved')}</div><span class="spacer"></span>
      ${can('edit') ? `<select id="wp" style="width:240px">${opt(profiles.map((p) => [p.id, p.name]), wu.profile.id)}</select><button class="btn primary" id="useP">Use for this well</button>` : ''}</div></div>
    <div class="split wide-left">
      <div class="panel"><div class="toolbar"><select id="pp" style="width:240px">${opt(profiles.map((p) => [p.id, `${p.name}${p.builtin ? ' (built-in)' : ''}`]), cur.id)}</select>
        <span class="muted">${cur.wells} wells use it</span><span class="spacer"></span>
        ${can('edit') ? '<button class="btn" id="copyP">Make a user-defined copy</button>' : ''}${editable ? '<button class="btn danger" id="delP">Delete</button><button class="btn primary" id="saveP">Save profile</button>' : ''}</div>
        ${editable ? `<div class="formrow" style="margin-bottom:10px">${fields([{ k: 'name', label: 'Profile name', req: true }], cur)}</div>` : '<p class="hint">Built-in profiles are fixed. Make a copy to choose your own units.</p>'}
        <table class="edit compact" id="ut"><thead><tr><th>Quantity</th><th>Display unit</th><th>Stored as</th></tr></thead><tbody>
        ${Object.entries(cat).map(([q, c]) => `<tr><td>${esc(c.label)}</td><td><select data-q2="${q}" ${editable ? '' : 'disabled'}>${opt(c.units.map((u) => [u, Units.label(u)]), cur.items[q])}</select></td><td class="muted">${esc(Units.label(c.canonical))}</td></tr>`).join('')}</tbody></table></div>
      <div class="panel"><h2>Preview</h2><p class="hint">Example values shown in the selected profile.</p><table class="data compact" id="prev"></table></div>
    </div>`;
  const drawPrev = () => {
    const units = Object.fromEntries($$('[data-q2]').map((s) => [s.dataset.q2, s.value]));
    $('#prev').innerHTML = Object.entries(sample).map(([q, v]) => `<tr><td>${esc(cat[q].label)}</td><td class="num">${Units.format(v, q, units[q])} ${esc(Units.label(units[q]))}</td><td class="num muted">${Units.format(v, q, cat[q].canonical)} ${esc(Units.label(cat[q].canonical))}</td></tr>`).join('');
  };
  drawPrev();
  $('#ut').onchange = drawPrev;
  $('#pp').onchange = (e) => reload(Number(e.target.value));
  if ($('#useP')) $('#useP').onclick = async () => { await call('setWellUnitProfile', S1.wellId, Number($('#wp').value)); toast('Unit system saved for this well'); reload(); };
  if ($('#copyP')) {
    $('#copyP').onclick = async () => {
      const v = await ask('New user-defined profile', [{ k: 'name', label: 'Name', req: true }], { name: `${cur.name} (custom)` }, 'Create');
      if (!v) return;
      const id = await call('saveUnitProfile', { name: v.name, items: cur.items });
      toast('Profile created'); reload(id);
    };
  }
  if ($('#saveP')) $('#saveP').onclick = async () => { await call('saveUnitProfile', { id: cur.id, name: $('[data-k="name"]').value, items: Object.fromEntries($$('[data-q2]').map((s) => [s.dataset.q2, s.value])) }); toast('Profile saved'); await loadUnits(); reload(cur.id); };
  if ($('#delP')) $('#delP').onclick = async () => { if (!confirm(`Delete profile ${cur.name}?`)) return; await call('deleteUnitProfile', cur.id); toast('Profile deleted'); reload(); };
}, 's1-units');

// ---------- 12. Currency ----------
s1view('s1-currency', async () => {
  const h = await wellHeader('Currency settings', 'Well management · Step 12', 's1-currency');
  if (!h) return;
  const [all, wc, rates] = await Promise.all([call('listCurrencies'), call('getWellCurrency', S1.wellId), call('listExchangeRates', {})]);
  const cfg = wc.config || {};
  const codes = all.map((c) => [c.code, `${c.code} · ${c.name}`]);
  const used = new Set(wc.currencies);
  const reload = () => go('s1-currency');
  const today = new Date().toISOString().slice(0, 10);
  h.body.innerHTML = `
    <div class="split">
      <div class="panel"><h2>Currencies for this well</h2><div class="formrow" id="cf">${fields([
    { k: 'default_currency', label: 'Default (cost) currency', type: 'select', options: codes, req: true },
    { k: 'reporting_currency', label: 'Reporting currency', type: 'select', options: codes, req: true },
  ], cfg)}</div>
        <label style="margin-top:10px">Other currencies used on this well</label><div class="chips" id="chips">${all.map((c) => `<span class="chip ${used.has(c.code) ? 'on' : ''}" data-c="${c.code}">${esc(c.code)}</span>`).join('')}</div>
        ${can('edit') ? '<div class="toolbar" style="margin:12px 0 0"><button class="btn" id="addCur">+ Add currency</button><span class="spacer"></span><button class="btn primary" id="saveCur">Save</button></div>' : ''}</div>
      <div class="panel"><h2>Current rates</h2><p class="hint">1 ${esc(cfg.default_currency || '')} equals:</p>
        ${dataTable([{ k: 'quote', label: 'Currency' }, { k: 'rate', label: 'Rate', num: true, d: 6 }, { k: 'effective_date', label: 'Effective from' }, { k: 'inverse', label: '', fmt: (r) => (r.rate === undefined ? '<span class="neg">No rate yet</span>' : r.inverse ? '<span class="hint">from the inverse pair</span>' : '') }], wc.rates, { empty: 'Only the default currency is used.', cls: 'data compact' })}</div>
    </div>
    <div class="panel"><div class="toolbar"><h2 style="margin:0">Exchange rate history</h2><span class="spacer"></span><span class="hint">A new effective date adds a rate; older rates are kept so past reports keep their values.</span></div>
      ${can('edit') ? `<div class="formrow" id="rf" style="margin-bottom:10px">${fields([
    { k: 'base_code', label: 'From', type: 'select', options: codes, req: true }, { k: 'quote_code', label: 'To', type: 'select', options: codes, req: true },
    { k: 'rate', label: 'Rate (1 From = ? To)', type: 'number', req: true }, { k: 'effective_date', label: 'Effective date', type: 'date', req: true },
  ], { base_code: cfg.default_currency, quote_code: cfg.reporting_currency !== cfg.default_currency ? cfg.reporting_currency : (wc.currencies.find((c) => c !== cfg.default_currency) || 'KWD'), effective_date: today })}
        <div style="display:flex;align-items:flex-end"><button class="btn primary" id="addRate">Add rate</button></div></div>` : ''}
      <div class="scroll" style="max-height:320px">${dataTable([{ k: 'base_code', label: 'From' }, { k: 'quote_code', label: 'To' }, { k: 'rate', label: 'Rate', num: true, d: 6 }, { k: 'effective_date', label: 'Effective date' }, { k: 'created_by', label: 'Entered by' }, { k: 'created_at', label: 'Entered' }], rates, { empty: 'No exchange rates yet.', cls: 'data compact' })}</div></div>`;
  $$('#chips .chip').forEach((c) => { c.onclick = () => { if (can('edit')) c.classList.toggle('on'); }; });
  if ($('#saveCur')) $('#saveCur').onclick = async () => { await call('saveWellCurrency', S1.wellId, { ...readFields($('#cf')), currencies: $$('#chips .chip.on').map((c) => c.dataset.c) }); toast('Currency settings saved'); reload(); };
  if ($('#addRate')) $('#addRate').onclick = async () => { await call('saveExchangeRate', readFields($('#rf'))); toast('Rate added'); reload(); };
  if ($('#addCur')) {
    $('#addCur').onclick = async () => {
      const v = await ask('Add currency', [{ k: 'code', label: 'ISO code (3 letters)', req: true }, { k: 'name', label: 'Name', req: true }, { k: 'symbol', label: 'Symbol' }, { k: 'decimals', label: 'Decimals', type: 'number' }], { decimals: 2 }, 'Add');
      if (!v) return;
      await call('saveCurrency', v); toast('Currency added'); reload();
    };
  }
}, 's1-currency');

// ---------- Validation and approval ----------
s1view('s1-validate', async () => {
  const h = await wellHeader('Well setup validation', 'Well management', 's1-validate');
  if (!h) return;
  const st = can('edit') ? await call('runWellValidation', S1.wellId) : await call('wellSetupStatus', S1.wellId);
  if (st.setup_status === 'Approved' && st.modules.every((m) => m.status === 'Approved' || m.not_applicable)) { completionScreen(h, st); return; }
  const openList = (items) => `<ul class="issues-list" style="margin:6px 0 0">${items.map((m) => `<li class="error"><b>Step ${m.step} ${esc(m.label)}</b>${m.required ? ' (must be complete)' : ''} · ${m.completion}%: ${esc(m.items.slice(0, 4).join('; '))}${m.items.length > 4 ? `; and ${m.items.length - 4} more` : ''}</li>`).join('')}</ul>`;
  const title = st.complete ? 'Ready for approval' : st.ready ? `${st.completion}% configured: ready for approval` : 'Not ready for approval yet';
  const sub = st.complete ? 'All mandatory checks pass. An approver can now approve the well setup and save the Well Master.'
    : st.ready ? `The well can be validated and approved from ${st.approval_min}% configured. The items below are still open and can be completed later; any change after approval sends the setup back for approval.`
      : `Approval needs at least ${st.approval_min}% of the well configuration complete, with step 1 New well information complete. Warnings (!) do not count.`;
  h.body.innerHTML = `
    <div class="panel" style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">
      <div class="ring" style="--p:${st.completion}"><span>${st.completion}%</span></div>
      <div style="flex:1;min-width:260px"><div style="font-weight:600;font-size:15px">${title}</div>
        <div class="muted">${sub}</div></div>
      <button class="btn" id="reval" ${can('edit') ? '' : 'disabled'}>Validate again</button>
      ${can('approve') ? `<button class="btn primary" id="approve" ${st.ready ? '' : `disabled title="${esc(st.blocked_reasons.join(' '))}"`}>Approve and save Well Master</button>` : '<span class="hint">An approver must approve the setup.</span>'}
    </div>
    ${st.setup_status === 'Approved' ? `<div class="notice ok">The setup is approved${st.approved_at ? ` (${esc(st.approved_at.slice(0, 16).replace('T', ' '))})` : ''}. Completing the open items and approving again saves a new Well Master revision.</div>` : ''}
    ${!st.ready ? `<div class="notice warn" id="blockMsg"><b>Approval is blocked.</b> ${st.blocked_reasons.map(esc).join(' ')}${st.open_items.length ? `<div style="margin-top:6px">What is missing:</div>${openList(st.open_items)}` : ''}</div>`
      : !st.complete ? `<div class="notice info"><b>Still open (does not block approval):</b>${openList(st.open_items)}</div>` : ''}
    ${st.modules.map((m) => `<div class="panel"><div class="toolbar" style="margin-bottom:6px"><span class="num" style="font-weight:700;color:var(--accent)">${m.step}</span><b>${esc(m.label)}</b>${pill(m.status)}
      <span style="width:120px">${progress(m.completion)}</span><span class="muted">${m.completion}%</span><span class="spacer"></span><button class="btn sm" data-go="${m.code}">Open</button></div>
      ${m.not_applicable ? `<ul class="issues-list"><li class="ok">Not applicable: ${esc(m.na_reason || '')}</li></ul>` : `<ul class="issues-list">${(m.checks || []).map((c) => `<li class="${c.ok ? 'ok' : c.severity}">${esc(c.message)}</li>`).join('') || '<li class="ok">No checks.</li>'}</ul>`}</div>`).join('')}`;
  $$('[data-go]').forEach((b) => { b.onclick = () => go(MODULE_VIEW[b.dataset.go]); });
  $('#reval').onclick = () => go('s1-validate');
  if ($('#approve')) {
    $('#approve').onclick = async () => {
      const intro = st.complete ? '' : `Approving at ${st.completion}% configured. ${st.blocking_errors} item${st.blocking_errors === 1 ? '' : 's'} in ${st.open_items.length} step${st.open_items.length === 1 ? '' : 's'} are still open (${st.open_items.map((m) => m.label).join(', ')}).`;
      if (intro && !confirm(`${intro}\n\nApprove the well setup now? The open items can be completed later; the setup then needs approving again.`)) return;
      const v = await ask('Approve well setup', [{ k: 'note', label: 'Approval note (optional)', type: 'textarea' }], {}, 'Approve');
      if (!v) return;
      const res = await call('approveWellSetup', S1.wellId, v.note || '');
      completionScreen(h, res);
    };
  }
}, 's1-validate');

function completionScreen(h, res) {
  const bar = $('.wellbar .pill');
  if (bar) bar.outerHTML = pill(res.setup_status || 'Approved');
  h.body.innerHTML = `<div class="panel success"><div class="tick">✓</div>
    <div class="big">${esc(res.message || 'WELL SETUP COMPLETED SUCCESSFULLY')}</div>
    <p style="max-width:560px;margin:0 auto 18px">${esc(res.detail || 'All mandatory well configurations have been validated and saved. The Well Master Database is now ready for Daily Mud Reporting.')}</p>
    <p class="muted">${res.config_revision ? `Well Master configuration revision ${res.config_revision} saved. ` : ''}${res.approved_at ? `Approved ${esc(String(res.approved_at).slice(0, 16).replace('T', ' '))}.` : ''}</p>
    <button class="btn primary" id="proceed" style="font-size:15px;padding:10px 22px;font-weight:700;letter-spacing:.03em">PROCEED TO DAILY MUD REPORTING</button>
    <div style="margin-top:12px"><button class="link" id="backCfg">Back to well configuration</button></div></div>`;
  $('#proceed').onclick = () => { state.wellId = S1.wellId; localStorage.setItem('wellId', S1.wellId); go('reports'); };
  $('#backCfg').onclick = () => go('s1-config');
}

// ---------- Users (admin) ----------
s1view('s1-users', async () => {
  const [users, roles] = await Promise.all([call('listUsers'), call('listRoles')]);
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Admin</div><h1>Users and roles</h1></div><span class="spacer"></span><button class="btn primary" id="newU">+ New user</button></div>
    <div class="panel"><div class="kpis" style="margin:0">${roles.map((r) => kpi(esc(r.name), users.filter((u) => u.active && u.roles.includes(r.code)).length, esc(r.description || ''))).join('')}</div></div>
    <div class="panel" style="padding:0">${dataTable([
    { k: 'username', label: 'Username', fmt: (u) => `<b>${esc(u.username)}</b>` }, { k: 'full_name', label: 'Name' },
    { k: 'roles', label: 'Roles', fmt: (u) => u.roles.map((r) => `<span class="tag approved">${esc(r)}</span>`).join(' ') },
    { k: 'active', label: 'Status', fmt: (u) => pill(u.active ? 'Active' : 'Inactive') }, { k: 'last_login_at', label: 'Last sign-in' },
  ], users, { tools: (u) => `<button class="btn sm" data-u="${u.id}">Edit</button>` })}</div>`;
  const dialog = (u) => openModal({
    title: u.id ? `User ${u.username}` : 'New user', size: 'small',
    body: `<div class="formrow" id="uf">${fields([
      { k: 'username', label: 'Username', req: true, ro: !!u.id, cls: 'full' }, { k: 'full_name', label: 'Full name', req: true, cls: 'full' },
      { k: 'password', label: u.id ? 'New password (leave blank to keep)' : 'Password', type: 'password', cls: 'full', req: !u.id },
      { k: 'active', label: 'Active', type: 'check' },
    ], { active: true, ...u, password: '' })}</div>
      <label style="margin-top:10px">Roles</label><div class="chips" id="rc">${roles.map((r) => `<span class="chip ${(u.roles || ['engineer']).includes(r.code) ? 'on' : ''}" data-r="${r.code}" title="${esc(r.description || '')}">${esc(r.name)}</span>`).join('')}</div>`,
    buttons: [{ label: 'Cancel' }, {
      label: 'Save', cls: 'primary',
      onClick: async (m) => {
        const v = readFields($('#uf', m.body));
        await call('saveUser', { ...v, id: u.id || null, username: u.username || v.username, password: v.password || null, roles: $$('#rc .chip.on', m.body).map((c) => c.dataset.r) });
        toast('User saved'); go('s1-users');
      },
    }],
    onOpen: (m) => $$('#rc .chip', m.body).forEach((c) => { c.onclick = () => c.classList.toggle('on'); }),
  });
  $('#newU').onclick = () => dialog({});
  $$('[data-u]').forEach((b) => { b.onclick = () => dialog(users.find((u) => u.id === Number(b.dataset.u))); });
}, 's1-users');

// ---------- Audit log ----------
s1view('s1-audit', async (f = {}) => {
  const wells = await call('listWellMasters', { includeArchived: true });
  const rows = await call('auditLog', { wellId: f.wellId || null, module: f.module || null, limit: 500 });
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Admin</div><h1>Audit log</h1><div class="muted">Every change, import, approval and sign-in, with the user and time.</div></div></div>
    <div class="toolbar"><select id="aw" style="width:260px">${opt(wells.map((w) => [w.id, `${w.name} · ${w.well_code}`]), f.wellId, { blankLabel: 'All wells and system' })}</select>
      <select id="am" style="width:200px">${opt(['well', 'inventory', 'obm', 'pddp', 'mudprog', 'survey', 'pits', 'pumps', 'solids', 'formations', 'units', 'currency', 'validation', 'users', 'import'], f.module, { blankLabel: 'All modules' })}</select>
      <span class="muted">${rows.length} entries (latest 500)</span></div>
    <div class="panel scroll" style="padding:0;max-height:calc(100vh - 220px)">${auditTable(rows)}</div>`;
  const re = () => window.S1VIEWS['s1-audit']({ wellId: Number($('#aw').value) || null, module: $('#am').value || null });
  $('#aw').onchange = re; $('#am').onchange = re;
}, 's1-audit');

// ---------- Password reset (program started with the Reset password shortcut) ----------
function resetScreen() {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'login-wrap';
    wrap.innerHTML = `<form class="login" autocomplete="off"><div class="crumb">${$('.brand-mark').outerHTML}Daily Mud Report</div><h1>Reset administrator password</h1>
      <div class="muted">The program was started with the Reset password shortcut. Choose the administrator and type a new password. The reset is recorded in the audit log.</div>
      <div class="grid1"><div><label>Administrator</label><select name="username" required></select></div>
        <div><label>New password</label><input name="password" type="password" required></div>
        <div><label>Repeat new password</label><input name="password2" type="password" required></div></div>
      <div class="errs" id="rerr" style="color:var(--danger);min-height:18px;margin-bottom:6px"></div>
      <button class="btn primary" style="width:100%;padding:9px">Reset password</button>
      <button type="button" class="btn" id="rskip" style="width:100%;padding:9px;margin-top:6px">Cancel and sign in</button></form>`;
    document.body.appendChild(wrap);
    const form = $('form', wrap);
    const sel = $('select', form);
    window.api.db('recoveryAdmins').then((list) => {
      sel.innerHTML = list.map((a) => `<option value="${esc(a.username)}">${esc(a.username)} (${esc(a.full_name)})${a.active ? '' : ' - inactive'}</option>`).join('');
    }).catch((err) => { $('#rerr', wrap).textContent = err.message; });
    const done = (msg) => { wrap.parentNode.removeChild(wrap); resolve(msg); };
    $('#rskip', wrap).onclick = () => done('');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      $('#rerr', wrap).textContent = '';
      try {
        if (v.password !== v.password2) throw new Error('The passwords do not match.');
        await window.api.db('recoverPassword', { username: v.username, password: v.password });
        done(`Password reset for ${v.username}. Sign in with the new password.`);
      } catch (err) { $('#rerr', wrap).textContent = err.message; }
    };
  });
}

// ---------- Sign-in ----------
async function loginScreen(status) {
  let notice = '';
  if (status.recovery && !status.needsSetup) notice = await resetScreen();
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'login-wrap';
    const setup = status.needsSetup;
    wrap.innerHTML = `<form class="login" autocomplete="off"><div class="crumb">${$('.brand-mark').outerHTML}Daily Mud Report</div><h1>${setup ? 'Create the administrator' : 'Sign in'}</h1>
      <div class="muted">${setup ? 'This is the first start. Create the administrator account; it can then add engineers, approvers and viewers.' : 'Use your own account so changes are recorded under your name.'}</div>
      <div class="grid1">${setup ? '<div><label>Full name</label><input name="full_name" required></div>' : ''}
        <div><label>Username</label><input name="username" required autofocus></div><div><label>Password</label><input name="password" type="password" required></div>
        ${setup ? '<div><label>Repeat password</label><input name="password2" type="password" required></div>' : ''}</div>
      <div class="errs" id="lerr" style="color:var(--danger);min-height:18px;margin-bottom:6px"></div>
      <button class="btn primary" style="width:100%;padding:9px">${setup ? 'Create and sign in' : 'Sign in'}</button>
      ${setup ? '' : '<div class="muted" style="margin-top:10px;font-size:12px">Forgot your password? An administrator can set a new one under Administration &gt; Users and roles. If no administrator can sign in, close the program and start it with the <b>Reset password</b> shortcut in the program folder.</div>'}</form>`;
    document.body.appendChild(wrap);
    const form = $('form', wrap);
    if (notice) { const n = document.createElement('div'); n.style.cssText = 'color:var(--ok, #2e7d32);margin-bottom:8px'; n.textContent = notice; $('.grid1', form).before(n); }
    form.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      $('#lerr', wrap).textContent = '';
      try {
        if (setup && v.password !== v.password2) throw new Error('The passwords do not match.');
        const user = setup ? await window.api.db('createFirstAdmin', v) : await window.api.db('login', v);
        wrap.parentNode.removeChild(wrap);
        resolve(user);
      } catch (err) { $('#lerr', wrap).textContent = err.message; }
    };
    const first = $('input', form); if (first) first.focus();
  });
}
window.loginScreen = loginScreen;

// ---------- Engineers master ----------
const ENGINEER_FIELDS = [
  { k: 'employee_id', label: 'Employee ID' }, { k: 'full_name', label: 'Engineer name', req: true },
  { k: 'position', label: 'Position', list: 'dlPos' }, { k: 'work_location', label: 'Work location', list: 'dlLoc' },
  { k: 'company', label: 'Company' }, { k: 'nationality', label: 'Nationality' },
  { k: 'email', label: 'Email' }, { k: 'phone', label: 'Phone' },
  { k: 'notes', label: 'Notes', cls: 'full' },
];
// Day codes in a rota: colour per code, explained by the sheet's own legend.
const ROTA_COLORS = { KJ: '#2e7d32', KO: '#1565c0', STB: '#ef6c00', D: '#9e9e9e' };
const rotaColor = (c) => ROTA_COLORS[c] || '#6d4c41';
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const rotaCell = (c) => (c ? `<td title="${esc(c)}" style="padding:2px 0;text-align:center;font-size:10px;color:#fff;background:${rotaColor(c)}">${esc(c)}</td>` : '<td></td>');
const legendHtml = (legend) => Object.entries(legend).map(([c, t]) => `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:12px"><span style="width:12px;height:12px;border-radius:2px;background:${rotaColor(c)}"></span><b>${esc(c)}</b> ${esc(t)}</span>`).join('');
function rotaTotals(r, codes) { return codes.map((c) => `<td class="num">${r.totals[c] ?? ''}</td>`).join(''); }
async function engineerRotaHtml(id) {
  const rota = await call('listEngineerRota', id);
  if (!rota.length) return '';
  const codes = [...new Set(rota.flatMap((r) => Object.keys(r.totals)))];
  const legend = Object.assign({}, ...rota.map((r) => r.legend));
  return `<h2 style="margin-top:14px">Monthly rota</h2><div class="hint">${legendHtml(legend)}</div>
    <div class="scroll" style="max-height:320px;margin-top:6px"><table class="compact data"><thead><tr><th>Month</th>${codes.map((c) => `<th class="num">${esc(c)}</th>`).join('')}<th class="num">Total days</th><th>Position</th><th>Location</th><th>Remarks</th></tr></thead>
    <tbody>${rota.map((r) => `<tr><td>${MONTH_NAMES[r.month - 1]} ${r.year}</td>${rotaTotals(r, codes)}<td class="num">${r.total_days ?? ''}</td><td>${esc(r.position || '')}</td><td>${esc(r.work_location || '')}</td><td>${esc(r.remarks || '')}</td></tr>`).join('')}</tbody></table></div>`;
}
async function engineerDialog(e, lists, onSaved) {
  const rotaHtml = e.id ? await engineerRotaHtml(e.id) : '';
  openModal({
    title: e.id ? e.full_name : 'New engineer', size: 'medium',
    body: `<div class="formrow" id="ef">${fields(ENGINEER_FIELDS, e)}</div>
      <datalist id="dlPos">${lists.positions.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
      <datalist id="dlLoc">${lists.locations.map((p) => `<option value="${esc(p)}">`).join('')}</datalist>
      ${e.wells ? `<p class="hint">Responsible engineer on ${e.wells} well${e.wells === 1 ? '' : 's'}.</p>` : ''}${rotaHtml}`,
    buttons: [{ label: 'Cancel' }, { label: 'Save', cls: 'primary', onClick: async (m) => {
      await call('saveEngineer', { ...readFields($('#ef', m.body)), id: e.id || null, row_version: e.row_version, active: e.id ? e.active : 1 });
      toast('Engineer saved'); onSaved();
    } }],
  });
}
s1view('s1-engineers', async (o = {}) => {
  const tab = o.tab || 'list';
  const filter = { search: o.search || '', includeInactive: !!o.includeInactive };
  const reopen = (x = {}) => window.S1VIEWS['s1-engineers']({ tab, ...filter, ...x });
  const list = await call('listEngineers', { search: filter.search, includeInactive: true });
  const shown = filter.includeInactive ? list : list.filter((e) => e.active);
  const uniq = (k) => [...new Set(list.map((e) => e[k]).filter(Boolean))].sort();
  const lists = { positions: uniq('position'), locations: uniq('work_location') };
  const byPos = lists.positions.map((p) => [p, list.filter((e) => e.active && e.position === p).length]).sort((a, b) => b[1] - a[1]).slice(0, 3);
  main.innerHTML = `<div class="page-head"><div><div class="crumb">Well management · Master data</div><h1>Engineers</h1></div><span class="spacer"></span>
      <button class="btn" id="tpl">Download template</button>${can('edit') ? '<button class="btn" id="imp">Import from Excel</button><button class="btn primary" id="newE">+ New engineer</button>' : ''}</div>
    <div class="kpis">${kpi('Active engineers', list.filter((e) => e.active).length)}${byPos.map(([p, n]) => kpi(esc(p), n)).join('')}${kpi('Inactive', list.filter((e) => !e.active).length)}</div>
    <div class="toolbar"><div class="tabs" style="margin:0;border:0"><button data-tab="list" class="${tab === 'list' ? 'on' : ''}">Engineers</button><button data-tab="rota" class="${tab === 'rota' ? 'on' : ''}">Monthly rota</button><button data-tab="hist" class="${tab === 'hist' ? 'on' : ''}">Import history</button></div></div>
    <div id="tabBody" class="panel" style="padding:0"></div>`;
  $$('[data-tab]').forEach((b) => { b.onclick = () => reopen({ tab: b.dataset.tab }); });
  $('#tpl').onclick = () => downloadTemplate('engineers', null);
  if ($('#imp')) $('#imp').onclick = () => openImport('engineers', { title: 'Import engineers', onDone: () => reopen({ tab: 'list' }) });
  if ($('#newE')) $('#newE').onclick = () => engineerDialog({}, lists, () => reopen());
  const body = $('#tabBody');
  if (tab === 'hist') {
    body.style.padding = '12px';
    body.innerHTML = await importHistoryHtml('engineers', null);
    bindImportHistory(body, 'engineers', () => reopen());
    return;
  }
  if (tab === 'rota') {
    const months = await call('listRotaMonths');
    body.style.padding = '12px';
    if (!months.length) { body.innerHTML = '<div class="empty">No monthly rota yet. Import the engineers workbook with its monthly sheets.</div>'; return; }
    const key = o.month || `${months[0].year}-${months[0].month}`;
    const [y, mo] = key.split('-').map(Number);
    const rows = await call('listRotaMonth', y, mo);
    const n = Math.max(0, ...rows.map((r) => r.days.length));
    const codes = [...new Set(rows.flatMap((r) => Object.keys(r.totals)))];
    const legend = Object.assign({}, ...rows.map((r) => r.legend));
    body.innerHTML = `<div class="toolbar"><label>Month <select id="rm" style="width:auto">${months.map((m) => `<option value="${m.year}-${m.month}" ${`${m.year}-${m.month}` === key ? 'selected' : ''}>${MONTH_NAMES[m.month - 1]} ${m.year} (${m.engineers})</option>`).join('')}</select></label>
        <span class="muted">${rows.length} engineers. Sheet: ${esc((rows[0] && rows[0].sheet_name) || '')}</span></div>
      <div class="hint" style="margin:6px 0">${legendHtml(legend)}</div>
      <div class="scroll" style="max-height:600px"><table class="compact data" style="font-size:12px"><thead><tr><th>ID</th><th>Engineer</th>${Array.from({ length: n }, (_, i) => `<th style="text-align:center;padding:2px 1px;min-width:22px">${i + 1}</th>`).join('')}${codes.map((c) => `<th class="num">${esc(c)}</th>`).join('')}<th class="num">Total</th><th>Remarks</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${esc(r.employee_id || '')}</td><td style="white-space:nowrap">${esc(r.full_name)}</td>${Array.from({ length: n }, (_, i) => rotaCell(r.days[i])).join('')}${rotaTotals(r, codes)}<td class="num">${r.total_days ?? ''}</td><td>${esc(r.remarks || '')}</td></tr>`).join('')}</tbody></table></div>`;
    $('#rm').onchange = () => reopen({ tab: 'rota', month: $('#rm').value });
    return;
  }
  body.innerHTML = `<div class="toolbar" style="padding:10px 12px 0"><input id="eq" placeholder="Search name, ID, position, location" value="${esc(filter.search)}" style="max-width:300px">
      <label style="display:flex;gap:6px;align-items:center;font-size:12.5px;color:var(--ink)"><input type="checkbox" id="einc" style="width:auto" ${filter.includeInactive ? 'checked' : ''}> Show inactive</label></div>
    <div class="scroll" style="max-height:640px;border:0;margin-top:8px">${dataTable([
    { k: 'employee_id', label: 'Employee ID', fmt: (r) => `<b>${esc(r.employee_id || '')}</b>` }, { k: 'full_name', label: 'Name' },
    { k: 'position', label: 'Position' }, { k: 'work_location', label: 'Location' }, { k: 'company', label: 'Company' },
    { k: 'email', label: 'Email' }, { k: 'phone', label: 'Phone' }, { k: 'rota_months', label: 'Rota months', num: true }, { k: 'wells', label: 'Wells', num: true },
    { k: 'active', label: 'Status', fmt: (r) => pill(r.active ? 'Active' : 'Inactive') },
  ], shown, { empty: list.length ? 'No engineers match.' : 'No engineers yet. Import your engineers list from Excel, or add them one by one.', cls: 'data compact',
    rowAttr: (r) => `class="clickable ${r.active ? '' : 'inactive'}" data-eng="${r.id}"`,
    tools: can('edit') ? (r) => `<button class="btn sm" data-act="${r.id}">${r.active ? 'Deactivate' : 'Activate'}</button>` : null })}</div>`;
  let t;
  $('#eq').oninput = () => { clearTimeout(t); t = setTimeout(async () => { await reopen({ search: $('#eq').value }); const q = $('#eq'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 300); };
  $('#einc').onchange = () => reopen({ includeInactive: $('#einc').checked });
  $$('[data-act]', body).forEach((b) => { b.onclick = async (ev) => {
    ev.stopPropagation();
    const e = list.find((x) => x.id === Number(b.dataset.act));
    await call('setEngineerActive', e.id, !e.active); toast(e.active ? 'Engineer deactivated' : 'Engineer activated'); reopen();
  }; });
  $$('tr[data-eng]', body).forEach((tr) => tr.addEventListener('click', (ev) => {
    if (ev.target.closest('button') || !can('edit')) return;
    engineerDialog(list.find((x) => x.id === Number(tr.dataset.eng)), lists, () => reopen());
  }));
}, 's1-engineers');
