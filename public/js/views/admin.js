import { h, api, state, toast, fail, modal, badge, download, confirmBox, clearRefCache, fmtDate } from '../ui.js';
import { ENTITIES, GROUPS, FUNCTIONS, ACCESS_LEVELS, setPermissions, canWrite } from '../schema.js';
import { table } from './list.js';
import { PART_UI, PHOTO_SLOTS } from '../parts.js';
import { stampEditor, signatureDialog } from '../signs.js';
import { inr } from '../calc.js';

// ---------------------------------------------------------------- users (each user gets one role)
export async function usersView(root) {
  const [users, roles] = await Promise.all([api('/users'), api('/roles')]);
  const roleLabel = Object.fromEntries(roles.map(r => [r.name, r.label]));
  const edit = async (u = {}) => {
    const roleHelp = h('div.muted', { style: { fontSize: '12px', fontWeight: 400 } });
    const f = {
      username: h('input', { value: u.username || '', readOnly: !!u.id }),
      name: h('input', { value: u.name || '' }),
      role: h('select', roles.map(r => h('option', { value: r.name }, r.label))),
      email: h('input', { type: 'email', value: u.email || '' }),
      phone: h('input', { value: u.phone || '' }),
      password: h('input', { type: 'password', autocomplete: 'new-password', placeholder: u.id ? 'Leave blank to keep current' : 'min 8 characters' }),
      active: h('select', h('option', { value: '1' }, 'Active'), h('option', { value: '0' }, 'Disabled')),
    };
    f.role.value = u.role || roles.find(r => r.name === 'sales')?.name || roles[0].name;
    const showHelp = () => { roleHelp.textContent = roles.find(r => r.name === f.role.value)?.description || ''; };
    f.role.onchange = showHelp; showHelp();
    f.active.value = u.id && !u.active ? '0' : '1';
    await modal(u.id ? `Edit ${u.name}` : 'New user', h('div.form-grid',
      h('label', 'Username (for login)', f.username), h('label', 'Full name', f.name), h('label.span-2', 'Role', f.role, roleHelp),
      h('label', 'Email', f.email), h('label', 'Phone', f.phone), h('label', u.id ? 'Reset password' : 'Initial password', f.password), h('label', 'Status', f.active)),
      [{ label: 'Cancel' },
        u.id && u.id !== state.user.id ? { label: '🗑 Delete user', cls: 'danger', action: async () => {
          if (!(await confirmBox(`Delete the login of ${u.name} (${u.username})? Records they made keep their name. To only block the login for now, set Status to Disabled instead.`, 'Delete'))) return false;
          await api(`/users/${u.id}`, { method: 'DELETE' });
          toast('User deleted');
          usersView(root);
          return true;
        } } : null,
        { label: 'Save', cls: 'primary', action: async () => {
        const body = { username: f.username.value, name: f.name.value, role: f.role.value, email: f.email.value, phone: f.phone.value, active: f.active.value === '1' };
        if (f.password.value) body.password = f.password.value;
        await api(u.id ? `/users/${u.id}` : '/users', { method: u.id ? 'PUT' : 'POST', body });
        toast('User saved');
        usersView(root);
      } }].filter(Boolean));
  };
  root.replaceChildren(
    h('div.page-head', h('h1', '👥 Users'), h('div.actions', h('a.btn', { href: '#/roles' }, '🛡️ Roles & Permissions'), h('button.btn.primary', { onclick: () => edit() }, '+ New user'))),
    h('p.muted', 'Each user gets one role. What a role can see and do is set under Roles & Permissions.'),
    h('div.card.flush', h('table.data', h('thead', h('tr', ['Name', 'Username', 'Role', 'Email', 'Phone', 'Status'].map(t => h('th', t)))),
      h('tbody', users.map(u => h('tr.clickable', { onclick: () => edit(u) }, h('td', u.name), h('td', u.username), h('td', roleLabel[u.role] || u.role), h('td', u.email || ''), h('td', u.phone || ''),
        h('td', u.active ? badge('Active') : badge('Cancelled'), u.must_change ? h('span.muted', ' (must change password)') : null)))))),
  );
}

// ---------------------------------------------------------------- roles: what a role handles + module access + functions
export async function rolesView(root) {
  const roles = await api('/roles');
  const edit = async (r = null) => {
    const isAdminRole = r?.name === 'admin';
    const label = h('input', { value: r?.label || '', placeholder: 'e.g. Store Keeper, Site Supervisor' });
    const description = h('textarea', { rows: 3, placeholder: 'What this person handles, e.g. "Receives material at site, issues to installation team, records returns"' });
    description.value = r?.description || '';
    const base = r?.perms || roles.find(x => x.name === 'engineer')?.perms || { modules: {}, functions: [] };
    const modSel = {};
    const funcChk = {};
    const levelSelect = cur => {
      const s = h('select', { style: { width: 'auto' } }, Object.entries(ACCESS_LEVELS).map(([k, v]) => h('option', { value: k }, v)));
      s.value = cur || 'none';
      return s;
    };
    const setAll = lvl => { for (const s of Object.values(modSel)) s.value = lvl; };
    // screens and what the role sees: switched here, so they are easy to find (they are functions underneath)
    const SCREENS = Object.keys(FUNCTIONS).filter(k => k.startsWith('screen_') || k === 'see_stock_value' || k === 'see_store_stock');
    for (const k of SCREENS) funcChk[k] = h('input', { type: 'checkbox', checked: (base.functions || []).includes(k), style: { width: 'auto' } });
    const screens = isAdminRole ? null : h('div.role-screens', h('div', { style: { fontWeight: 700, marginBottom: '6px' } }, '🖥️ Screens & visibility'),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '6px 18px' } },
        SCREENS.map(k => h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontWeight: k.startsWith('see_') ? 600 : 400 } }, funcChk[k],
          k === 'see_stock_value' ? '💰 See prices, rates and stock value (untick: hidden on screens and Excel)'
            : k === 'see_store_stock' ? '📦 See the store stock: quantities, stock movements, store screens (untick: hidden)' : FUNCTIONS[k].replace(/^Screen: /, '📄 Show the screen: ')))));
    const matrix = isAdminRole ? h('p', 'The Administrator always has full access to everything.') : h('div', screens,
      h('div.toolbar', h('b', 'Module access'), h('span.muted', 'Set all to:'), Object.entries(ACCESS_LEVELS).map(([k, v]) => h('button.btn.small', { type: 'button', onclick: () => setAll(k) }, v))),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '6px 18px' } },
        GROUPS.map(g => h('div', h('div', { style: { fontWeight: 700, margin: '8px 0 4px', color: 'var(--text-2)' } }, g),
          Object.entries(ENTITIES).filter(([, e]) => e.group === g).map(([k, e]) => {
            modSel[k] = levelSelect(base.modules?.[k]);
            return h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '2px 0' } }, h('span', `${e.icon} ${e.label}`), modSel[k]);
          })))),
      h('div', { style: { fontWeight: 700, margin: '16px 0 6px' } }, 'Special functions'),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '4px 18px' } },
        Object.entries(FUNCTIONS).filter(([k]) => !SCREENS.includes(k)).map(([k, v]) => {
          funcChk[k] = h('input', { type: 'checkbox', checked: (base.functions || []).includes(k), style: { width: 'auto' } });
          return h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontWeight: 400 } }, funcChk[k], v);
        })),
      h('p.muted', { style: { fontSize: '12px' } }, 'View = can open and search. View + add / edit = can also create and change records. Full = can also delete. PO approvals happen in order: Purchase → Commercial → GM (the GM may ask one more person).'));
    await modal(r ? `Role: ${r.label}` : 'New role', h('div.grid', h('div.form-grid', h('label', 'Role name', label), h('label.span-2', 'What this role handles', description)), matrix),
      [{ label: 'Cancel' }, ...(r && !r.builtin && !r.users ? [{ label: 'Delete role', cls: 'danger', action: async () => {
        if (!(await confirmBox(`Delete the role "${r.label}"?`, 'Delete'))) return false;
        await api(`/roles/${r.name}`, { method: 'DELETE' }); toast('Role deleted'); rolesView(root);
      } }] : []),
      { label: 'Save role', cls: 'primary', action: async () => {
        const perms = isAdminRole ? null : { modules: Object.fromEntries(Object.entries(modSel).map(([k, s]) => [k, s.value])), functions: Object.keys(funcChk).filter(k => funcChk[k].checked) };
        const saved = await api(r ? `/roles/${r.name}` : '/roles', { method: r ? 'PUT' : 'POST', body: { label: label.value, description: description.value, perms } });
        if (saved.name === state.user.role && saved.perms) setPermissions({ [saved.name]: saved.perms });
        toast(r ? 'Role saved' : `Role "${saved.label}" created. Assign it to users on the Users page.`);
        rolesView(root);
      } }], { wide: true });
  };
  const summary = r => {
    if (!r.perms) return 'Everything';
    const by = lvl => Object.entries(r.perms.modules).filter(([, v]) => v === lvl).map(([k]) => ENTITIES[k]?.label).filter(Boolean);
    const edit = [...by('full'), ...by('edit')];
    return `${edit.length ? 'Edits: ' + edit.join(', ') : 'View only'}${r.perms.functions.length ? ' · Can: ' + r.perms.functions.map(f => FUNCTIONS[f]).join('; ') : ''}`;
  };
  root.replaceChildren(
    h('div.page-head', h('h1', '🛡️ Roles & Permissions'), h('div.actions', h('a.btn', { href: '#/users' }, '👥 Users'), h('button.btn.primary', { onclick: () => edit().catch(fail) }, '+ New role'))),
    h('p.muted', 'A role says what a person handles and which tabs and functions they get. Create as many as you need (e.g. "Store Keeper – Site", "Drawing Engineer") and assign them to users.'),
    h('div.card.flush', h('table.data', h('thead', h('tr', ['Role', 'What they handle', 'Access', 'Users'].map(t => h('th', t)))),
      h('tbody', roles.map(r => h('tr.clickable', { onclick: () => edit(r).catch(fail) },
        h('td.nowrap', h('b', r.label), r.builtin ? h('div.muted', { style: { fontSize: '11px' } }, 'built-in') : null),
        h('td', r.description || ''), h('td', { style: { fontSize: '12px', color: 'var(--text-2)', maxWidth: '520px' } }, summary(r)), h('td.num', r.users)))))));
}

const SETTINGS_FORM = [
  ['Company', [['company_name', 'Company name'], ['company_short', 'Short name'], ['tagline', 'Tagline'], ['reg_address', 'Registered address', 'ta'], ['works_address', 'Works address', 'ta'],
    ['phone', 'Phone'], ['email', 'Email'], ['website', 'Website'], ['cin', 'CIN'], ['gstin', 'GSTIN'], ['state', 'State (for CGST/SGST vs IGST)'], ['bank_details', 'Bank details (printed on invoices)', 'ta']]],
  ['Numbering & approvals', [['quote_prefix', 'Document prefix (WIESPL/…)'], ['require_quote_approval', 'Quotations need manager approval', 'yn'], ['require_po_approval', 'Purchase orders need manager approval', 'yn'],
    ['order_release_approver', 'Order acceptance: who releases the work order after Finance (a person\'s name, e.g. the MD; empty = GM / MD)'], ['order_release_gate', 'Order acceptance: new projects get no BOQ until the order is accepted', 'yn'],
    ['tds_po_check', 'TDS check on vendor POs (items marked "Needs a TDS"): Off · Warn = show it, the PO goes on · Block = no PO without an approved TDS', 'sel:Warn|Off|Block'],
    ['reminders_on', '⏰ Personal reminders (Remind me, at the top of My tasks): Off · Admins only (to try it first) · Everyone', 'sel:Off|Admins only|Everyone']]],
  ['Attendance & leave (HR Policy)', [['hr_grace_minutes', 'On time up to shift start + minutes; beyond is a late mark (default 15)'], ['hr_late_marks_free', 'Late marks free per month; each one after is half a day (default 3)'],
    ['hr_half_day_late_minutes', 'Late in + early out up to … minutes is half a day; more cuts the day (default 240)'], ['hr_short_leaves_month', 'Short leaves (1½ h) per month (default 2)'],
    ['hr_pl_per_year', 'Privilege leave (PL) days a year, credited quarterly after confirmation (default 24)'], ['hr_lwp_max_days', 'Leave without pay: most days a year (default 10)'],
    ['hr_clock_out_lock', 'Clock out only when the hours are complete', 'yn'], ['hr_required_hours', 'Working hours before clock-out (default 8; someone with their own shift on the employee record, e.g. 09:30–14:00, uses that shift)'], ['hr_break_minutes', 'Break on top of those hours, in minutes (default 30)'],
    ['hr_full_day_hours', 'Day without clock-out / off-day work: hours for a full day (default 8)'], ['hr_half_day_hours', '… hours for a half day (default 4)'],
    ['hr_photos', 'Field staff photos (selfie at clock-in / out and photo checks during the day)', 'sel:Off|On'], ['hr_check_every_hours', 'Field staff: a photo presence check every … hours (default 3; only when photos are On)'], ['hr_auto_ping_minutes', 'Automatic location check every … minutes while clocked in and the CRM is open (default 15)'], ['hr_max_accuracy_m', 'Reject a GPS fix rougher than … metres (default 150)']]],
  ['HR letters', [['hr_bond_template', 'Employment bond text (printed from the employee). Filled in: {{name}} {{father_name}} {{address}} {{aadhaar}} {{pan}} {{date}} {{reg_address}} {{company}} {{bond_years}} {{amount}} {{amount_words}} {{designation}}', 'ta']]],
  ['Incoming inspection (IQC)', [['iqc_checks', 'What is checked per item category, one line per category: Category | check; check; … (the limits are the ones on the PO / TDS / drawing). An item with its own checks (Item master → IQC checks) uses those.', 'list'], ['iqc_routing', 'Who inspects which material, one per line: Item category | Person (e.g. Electrical (BGM) | Omkar Sathe). The person is told of every GRN of that category and finds it in My tasks. Categories not listed go to everyone allowed to inspect.', 'list']]],
  ['Tax invoice (printed)', [['invoice_phone', 'Phone on invoices (empty = +91-7276006580)'], ['invoice_email', 'Email on invoices (empty = accounts@wiespl.com, clientsupport@wiespl.com)'], ['invoice_website', 'Website on invoices (empty = www.wiespl.com)'], ['udyam_no', 'Udyam Reg. No. (MSME)'], ['invoice_terms', 'Terms printed on every invoice, one per line (empty = the standard terms)', 'list']]],
  ['News feeds (📰 News)', [['news_feeds', 'Sources, one per line: Name | URL of an RSS feed | leads or industry. Leave empty for the built-in list (new hospitals in every state, OT, HVAC, medical gas, NABH, medical device rules, ETHealthworld, Express Healthcare, Medical Dialogues, Medical Device Network). Only public news is read; nothing is sent out.', 'list']]],
  ['Costing', [['sales_margin_pct', 'Company % added on cost – sales costing sheets (default 20)'], ['service_margin_pct', 'Company % added on cost – service costing sheets (default 30)']]],
  ['Payments', [['payment_approval_limit', 'Accounts may approve vendor payments up to (₹); above this the GM approves too (expense vouchers: Accounts approves or forwards)'], ['expense_po_limit', 'Expense vouchers without a PO allowed up to (₹) (salary, rent, utilities, fees: any amount)'],
    ['bill_tolerance_pct', 'Bills may exceed the value received by up to (%) before payment is blocked'],
    ['overdue_interest_pct', 'Interest a year (%) shown on overdue customer money and retention (blank = not shown; nothing is billed)']]],
  ['Purchase order defaults (printed on every PO)', [['pan', 'Company PAN'], ['po_doc_no', 'Document No (footer)'], ['po_billing_address', 'Billing address (where the vendor sends the invoice)', 'ta'], ['po_delivery_address', 'Shipping (delivery) address', 'ta'], ['po_contact_person', 'Our contact person'],
    ['po_contact_phone', 'Contact number'], ['po_contact_emails', 'Purchase email(s)'], ['po_greeting', 'Opening line', 'ta'], ['po_term_advance', 'Payment – Advance'], ['po_term_balance', 'Payment – Balance'],
    ['po_term_delivery', 'Delivery'], ['po_term_warranty', 'Warranty'], ['po_term_freight', 'Freight'], ['po_term_validity', 'Validity', 'ta'], ['po_term_invoice', 'Invoice copies'],
    ['po_term_jurisdiction', 'Jurisdiction', 'ta'], ['po_term_extra', 'Additional terms', 'ta']]],
  ['Client website enquiry form (enquire.html)', [['web_next_steps', 'What happens next (thank-you screen)', 'ta'], ['web_trust', 'Trust points beside the form (one per line)', 'list'], ['web_whatsapp', 'Company WhatsApp number (e.g. 919876543210)'], ['web_brochure_url', 'Brochure link (PDF)'],
    ['web_show_estimate', 'Show an indicative price range at the end', 'yn'], ['web_estimates', 'Ranges, one per line: Modular OT | 4500000 | 8500000 | per OT', 'list']]],
  ['Automatic email to the client after the enquiry form', [['web_mail_on', 'Send the email', 'yn'], ['web_mail_from', 'From address (e.g. sales@wiespl.com)'], ['web_mail_host', 'Mail server (SMTP), from your email provider'], ['web_mail_port', 'Port (usually 587, or 465)'],
    ['web_mail_user', 'Mail login (usually the From address)'], ['web_mail_pass', 'Mail password', 'pw'], ['web_mail_bcc', 'Copy every email to (optional)'], ['web_mail_subject', 'Subject'],
    ['web_mail_body', 'Email text. Filled in: {{name}} {{hospital}} {{enquiry_no}} {{drawings}}. Sentences saying “attached” are left out when no file is added below', 'tall']]],
  ['Quotation defaults', [['default_subject', 'Default subject'], ['letter_greeting', 'Greeting'], ['letter_intro', 'Opening paragraph', 'ta'], ['letter_body', 'Body paragraph', 'ta'], ['letter_closing', 'Closing lines', 'ta'],
    ['usp_title', 'USP heading'], ['usp', 'USP points (one per line)', 'list'], ['terms', 'Default terms (one per line)', 'list'], ['client_scope', 'Default client scope', 'ta'], ['boq_note', 'Note under BOQ']]],
];

export async function settingsView(root) {
  const s = await api('/settings');
  const inputs = {};
  const sections = SETTINGS_FORM.map(([title, fields]) => h('div.card', h('h2', title), h('div.form-grid', fields.map(([k, label, type]) => {
    let el;
    if (type === 'ta' || type === 'list' || type === 'tall') { el = h('textarea', { rows: type === 'tall' ? 22 : type === 'list' ? 10 : 3 }); el.value = type === 'list' ? (Array.isArray(s[k]) ? s[k].join('\n') : k === 'invoice_terms' ? '' : String(s[k] ?? '')) : s[k] ?? ''; } // a list saved as text by an older screen still opens (old 2-line invoice text: empty = the standard terms)
    else if (type === 'pw') el = h('input', { type: 'password', autocomplete: 'new-password', placeholder: s.web_mail_pass_set ? 'Saved. Leave blank to keep it' : '' });
    else if (type === 'yn') { el = h('select', h('option', 'Yes'), h('option', 'No')); el.value = s[k] || 'Yes'; }
    else if (String(type).startsWith('sel:')) { const opts = type.slice(4).split('|'); el = h('select', opts.map(o => h('option', o))); el.value = s[k] || opts[0]; }
    else el = h('input', { value: s[k] ?? '' });
    inputs[k] = [el, type];
    return h('label' + (type === 'ta' || type === 'list' || type === 'tall' ? '.span-2' : ''), label, el);
  }))));
  const mailCard = mailFilesCard();
  const save = async () => {
    const body = {};
    for (const [k, [el, type]] of Object.entries(inputs)) body[k] = type === 'list' ? el.value.split('\n').map(x => x.trim()).filter(Boolean) : el.value;
    state.settings = await api('/settings', { method: 'PUT', body });
    if (inputs.web_mail_pass) inputs.web_mail_pass[0].value = '';
    toast('Settings saved');
    mailCard.refresh();
  };
  root.replaceChildren(h('div.page-head', h('h1', '⚙️ Company & Quotation Settings'), h('div.actions', h('button.btn.primary', { onclick: () => save().catch(fail) }, '💾 Save settings'))),
    h('p.muted', 'The scope sheet matrix and per-quotation text can be edited inside each quotation (Letter, Terms & Scope tab). Changes here apply to new quotations.'),
    sections, mailCard, await docNumbersCard(), signCard(), photosCard());
}

// Files sent with the automatic email, what is still missing, and a test.
function mailFilesCard() {
  const list = h('div'), state2 = h('p');
  const file = h('input', { type: 'file', multiple: true, accept: '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png' });
  const to = h('input', { type: 'email', placeholder: 'Your own email address' });
  const refresh = async () => {
    const r = await api('/settings/mail-files');
    state2.textContent = r.missing.length ? `Not ready. Still needed: ${r.missing.join(', ')}.` : 'Ready. Save the settings first, then send yourself a test.';
    state2.style.color = r.missing.length ? 'var(--bad)' : 'var(--good)';
    list.replaceChildren(...(r.files.length ? r.files.map(n => h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '4px 0' } }, h('span', `📎 ${n}`),
      h('button.btn.sm', { onclick: async () => { if (!(await confirmBox(`Remove ${n} from the email?`))) return; await api(`/settings/mail-files/${encodeURIComponent(n)}`, { method: 'DELETE' }); refresh().catch(fail); } }, 'Remove'))) : [h('p.muted', 'No files yet.')]));
  };
  const upload = async () => {
    if (!file.files.length) { toast('Choose a file'); return; }
    for (const f of file.files) await api(`/settings/mail-files?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: await f.arrayBuffer() });
    file.value = ''; toast('Added to the email'); await refresh();
  };
  refresh().catch(fail);
  const card = h('div.card', h('h2', '📧 Files and test for the automatic email'), state2, h('h3', 'Files sent with the email'), list,
    h('div.toolbar', file, h('button.btn', { onclick: () => upload().catch(fail) }, '⬆ Add')),
    h('h3', 'Send a test'), h('div.toolbar', to, h('button.btn', { onclick: () => api('/settings/mail-test', { method: 'POST', body: { to: to.value } }).then(() => toast('Test email sent: check that inbox')).catch(fail) }, '📨 Send test')));
  card.refresh = () => refresh().catch(fail);
  return card;
}

// Company stamp, and signatures of people who approve but do not use the CRM themselves (everyone else adds their own with ✍️ My signature).
function signCard() {
  const list = h('div.toolbar');
  const load = async () => {
    const [users, sg] = await Promise.all([api('/users'), api('/signatures')]);
    const has = new Set((sg.people || []).map(p => p.user_id));
    list.replaceChildren(...users.filter(u => u.active !== 0).map(u => h('button.btn.small' + (has.has(u.id) ? '.primary' : ''),
      { onclick: () => signatureDialog(u.id, u.name).then(load).catch(fail) }, `${has.has(u.id) ? '✓ ' : '✍️ '}${u.name}`)));
  };
  load().catch(fail);
  return h('div.card', h('h2', '🔏 Company stamp & signatures'),
    h('p.muted', 'Printed only where an approval has been given: PO (each approver in their own column, the stamp with the final approval), requisition, quotation, credit note, challan and BOQ. Upload the stamp on white paper: the white background is removed automatically. A clear, high-resolution scan prints best.'),
    h('h3', 'Company stamp'), stampEditor(),
    h('h3', 'Signatures'), h('p.muted', 'Everyone can add their own with the ✍️ My signature button at the top. Here an admin can add one for a person who approves but does not log in (written to the activity log). ✓ = signature saved.'), list);
}

// Continue a document series from your own book number (this financial year).
async function docNumbersCard() {
  const series = await api('/admin/doc-numbers');
  return h('div.card', h('h2', '🔢 Document numbers (this financial year)'),
    h('p.muted', 'Continue any series from your present number (challan book, Smart Store GRN / issue numbers …): enter the number the NEXT document should get. It cannot be a number already used in the CRM. Numbers start again at 001 every 1 April.'),
    h('table.data', { style: { maxWidth: '760px' } }, h('thead', h('tr', ['Series', 'Last used in the CRM', 'Next number', ''].map(x => h('th', x)))),
      h('tbody', series.map(s => {
        const next = h('input', { type: 'number', min: s.used + 1, value: s.next, style: { width: '120px' } });
        const example = h('span.muted', ` → ${s.example}`);
        next.oninput = () => { example.textContent = ` → ${s.format.replace('#', String(next.value || '').padStart(3, '0'))}`; };
        return h('tr', h('td', s.label), h('td', s.used_no || h('span.muted', 'none yet')),
          h('td', next, example), h('td', h('button.btn.small.primary', { onclick: async () => {
            try { const r = await api('/admin/doc-numbers', { method: 'PUT', body: { key: s.key, next: Number(next.value) } }); toast(`Next ${s.label}: ${r.example}`); }
            catch (e) { fail(e); }
          } }, 'Save')));
      }))));
}

// Real photos of each part (pass box, door, pendants …): shown to clients when they tap that part in the 3D view.
function photosCard() {
  const card = h('div.card');
  const part = h('select', PHOTO_SLOTS.map(([k, label]) => h('option', { value: k }, label)));
  const caption = h('input', { placeholder: 'e.g. Pass box at Sahyadri Hospital, Pune' });
  const file = h('input', { type: 'file', accept: '.jpg,.jpeg,.png,.webp', multiple: true });
  const list = h('div');
  const load = async () => {
    const rows = await api('/part-photos');
    const by = {};
    for (const r of rows) (by[r.part] ||= []).push(r);
    list.replaceChildren(...(rows.length ? Object.entries(by).map(([k, ps]) => h('div', { style: { margin: '12px 0' } }, h('b', PHOTO_SLOTS.find(x => x[0] === k)?.[1] || PART_UI[k]?.title || k),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '6px' } }, ps.map(p => h('div', { style: { width: '150px' } },
        h('img', { src: `/api/public/part-photo/${p.id}`, alt: p.caption || '', style: { width: '150px', height: '100px', objectFit: 'cover', borderRadius: '8px', display: 'block' } }),
        h('div.muted', { style: { fontSize: '11px', margin: '3px 0' } }, p.caption || p.filename),
        h('button.btn.sm', { onclick: async () => { if (!(await confirmBox('Delete this photo? Clients will no longer see it.'))) return; await api(`/part-photos/${p.id}`, { method: 'DELETE' }); toast('Photo deleted'); load().catch(fail); } }, '🗑 Delete')))))) : [h('p.muted', 'No photos yet.')]));
  };
  const upload = async () => {
    if (!file.files.length) { toast('Choose one or more photos'); return; }
    for (const f of file.files) await api(`/part-photos?part=${encodeURIComponent(part.value)}&name=${encodeURIComponent(f.name)}&caption=${encodeURIComponent(caption.value)}`, { method: 'POST', raw: await f.arrayBuffer() });
    toast(`${file.files.length} photo(s) added`); file.value = ''; caption.value = ''; load().catch(fail);
  };
  card.append(h('h2', '📷 Website 3D: real photos of each part'),
    h('p.muted', 'When a client taps a part in the 3D view of the enquiry form (pass box, door, pendant, wall …), these photos from your own installations are shown beside it. JPG, PNG or WebP, up to 8 MB, 12 per part.'),
    h('div.form-grid', h('label', 'Part', part), h('label', 'Caption (optional)', caption), h('label.span-2', 'Photos', file)),
    h('div.toolbar', h('button.btn.primary', { onclick: () => upload().catch(fail) }, '⬆ Upload photos')), list);
  load().catch(fail);
  return card;
}

export async function auditView(root) {
  const rows = await api('/audit');
  root.replaceChildren(h('div.page-head', h('h1', '🕘 Activity Log')), h('div.card.flush', h('div.table-wrap', h('table.data',
    h('thead', h('tr', ['When', 'User', 'Module', 'Record', 'Action', 'Details'].map(t => h('th', t)))),
    h('tbody', rows.map(a => h('tr' + (ENTITIES[a.entity] && a.record_id && a.action !== 'delete' ? '.clickable' : ''), {
      onclick: () => ENTITIES[a.entity] && a.record_id && a.action !== 'delete' && (location.hash = a.entity === 'quotations' ? `#/quotation/${a.record_id}` : `#/view/${a.entity}/${a.record_id}`),
    }, h('td.nowrap', a.at), h('td', a.user), h('td', ENTITIES[a.entity]?.label || a.entity), h('td', a.record_id ?? ''), h('td', a.action), h('td.clip', a.summary || ''))))))));
}

const IMPORT_KINDS = [
  ['items', 'Item Master / Smart Store workbook', 'Items with category, UOM, price, GST, HSN. Upload the whole “WIESPL Smart Store ERP” workbook to bring in items, 1 April opening stock and all Inward, Outward, Transfer, Return, Scrap and FG entries in one go.'],
  ['opening', 'Opening stock (1 April)', 'One row per item: code, quantity and price as on 1 April.'],
  ['stock', 'Stock movements', 'Inward / Outward / Transfer / Return / Scrap / Adjust rows.'],
  ['vendors', 'Vendors', 'Template, or your “Purchase Address with GST Details” sheet (name, address, email and GSTIN in one cell are split automatically; state comes from the GSTIN).'],
  ['customers', 'Customers / client list', 'Template, or the “WIESPL CLIENT LIST” workbook (Hospital Name, Dr. Name, City, State, System Detail, Qty, Status). The same hospital written twice becomes one customer; a name used in several cities gets its city.'],
  ['complaints', 'Complaint register', 'Template, or the “Complaint Register” workbook with all its year sheets. Import the client list first, so each complaint is linked to its customer. You can import a newer copy later: only what is new or closed since is taken.'],
  ['amc', 'AMC / warranty register', 'Template, or the “AMC WARRANTY SERVICE REGISTER” workbook (Client ID, Hospital Name … S1 to S4, Start / End of AMC, AMC Amount). Import the client list first, so each AMC is linked to its customer. A newer copy updates the dates and amounts.'],
  ['purchase_orders', 'Past purchase orders', 'Template (one row per line), or a PO saved in the WIESPL PO format (e.g. “008 Venti-Tron … .xlsx”).'],
  ['requisitions', 'Material requisitions', 'Template, one row per material line.'],
  ['projects', 'Projects / work orders', 'Project / work order no, name, client, site, work order date.'],
  ['enquiries', 'Sales Enquiry Register', 'The SALES ENQUIRY REGISTER sheet. Imported directly; duplicates are skipped by enquiry number.'],
];

export async function importView(root) {
  const isAdmin = state.user.role === 'admin';
  const kindSel = h('select', { style: { width: 'auto' } }, IMPORT_KINDS.map(([k, label]) => h('option', { value: k }, label)));
  kindSel.value = new URLSearchParams(location.hash.split('?')[1] || '').get('kind') || 'items';
  const help = h('p.muted');
  const tplBtn = h('button.btn', { onclick: () => download(`/api/import/template/${kindSel.value}`) }, '⬇ Download template');
  const file = h('input', { type: 'file', accept: '.xlsx' });
  const out = h('div');
  const syncKind = () => {
    help.textContent = IMPORT_KINDS.find(k => k[0] === kindSel.value)[2];
    tplBtn.style.display = kindSel.value === 'enquiries' ? 'none' : '';
    out.replaceChildren();
  };
  kindSel.onchange = syncKind;
  syncKind();

  async function previewFile() {
    if (!file.files[0]) throw new Error('Choose an .xlsx file first');
    out.replaceChildren(h('div.card', h('div.muted', 'Reading the file…')));
    const raw = await file.files[0].arrayBuffer();
    if (kindSel.value === 'enquiries') {
      const r = await api('/import/enquiries', { method: 'POST', raw });
      out.replaceChildren(h('div.card', h('h2', 'Import finished'),
        h('p', `${r.imported} enquiries imported · ${r.duplicates} already existed · ${r.skipped} empty rows skipped`),
        r.errors.length ? h('ul', r.errors.map(e => h('li', e))) : null, h('a.btn.primary', { href: '#/list/enquiries' }, 'Open Enquiry Register')));
      return;
    }
    const p = await api(`/import/preview/${kindSel.value}`, { method: 'POST', raw });
    const people = ['customers', 'complaints', 'amc'].includes(kindSel.value), q = p.complaints, am = p.amc;
    const mode = h('select', { style: { width: 'auto' } }, h('option', { value: 'skip' }, 'Skip them (keep what is in the CRM)'), h('option', { value: 'update' }, 'Update the CRM records from the file'), people ? null : h('option', { value: 'add' }, 'Add them anyway as new records'));
    if (people) mode.value = 'update';
    const oldOpen = q?.notClosedOld ? h('select', { style: { width: 'auto' } }, h('option', { value: 'close' }, 'Close them, with the remark “Not marked closed in the old register”'), h('option', { value: 'open' }, 'Keep them open')) : null;
    const fold = (title, list) => (list?.length ? h('details', { style: { margin: '8px 0' } }, h('summary', title), h('ul', { style: { fontSize: '13px', maxHeight: '260px', overflow: 'auto' } }, list.map(x => h('li', x)))) : null);
    const c = p.counts;
    const filter = h('select', { style: { width: 'auto' } }, h('option', { value: 'error' }, `Errors (${c.error})`), h('option', { value: 'new' }, 'New'), h('option', { value: 'duplicate' }, 'Duplicates'), h('option', { value: '' }, 'All shown'));
    const rowsBox = h('div');
    const drawRows = () => {
      const rows = p.rows.filter(r => !filter.value || r.status === filter.value);
      rowsBox.replaceChildren(rows.length ? h('div.table-wrap', { style: { maxHeight: '420px', overflow: 'auto' } }, h('table.data',
        h('thead', h('tr', h('th', 'Sheet'), h('th', 'Row'), h('th', 'Record'), h('th', 'Status'), h('th', 'Problem'))),
        h('tbody', rows.map(r => h('tr', h('td', r.sheet), h('td', r.row ?? ''), h('td.clip', { title: r.label }, r.label),
          h('td', badge(r.status === 'error' ? 'Rejected' : r.status === 'duplicate' ? 'Pending' : 'New'), r.status === 'duplicate' ? ' already in CRM' : ''), h('td', { style: { color: 'var(--bad)' } }, r.errors.join('; '))))))) : h('div.muted', 'Nothing to show'));
    };
    filter.onchange = drawRows;
    if (!c.error) filter.value = '';
    drawRows();
    // Smart Store workbook: replace the earlier imports with this workbook (default), or only add new rows.
    const s = p.sync;
    const syncSel = s ? h('select', { style: { width: 'auto' } },
      h('option', { value: 'replace' }, 'Replace: make the CRM store data match this workbook (recommended)'),
      h('option', { value: 'add' }, 'Only add rows that are new (old way; corrected rows are added again)')) : null;
    const removeChk = s?.removable ? h('input', { type: 'checkbox', checked: true, style: { width: 'auto' } }) : null;
    const syncBox = s ? h('div.card', { style: { background: 'var(--surface-2)', margin: '10px 0' } },
      h('h3', { style: { marginTop: 0 } }, '🔄 Smart Store workbook'),
      h('label', 'How should this workbook be loaded?', syncSel),
      h('ul', { style: { margin: '8px 0' } },
        s.previous ? h('li', `The ${s.replace} stock movements from earlier Smart Store imports are removed and every row of this workbook is loaded again, so rows you corrected or deleted in Excel are corrected or deleted in the CRM.`)
          : h('li', 'First Smart Store import: every row of the workbook is loaded.'),
        h('li', `${s.manual} stock entr${s.manual === 1 ? 'y' : 'ies'} made directly in the CRM (GRN against a PO, issues with challans …) ${s.manual === 1 ? 'is' : 'are'} kept. Do not type those into the Excel as well, or they count twice.`),
        h('li', 'Items are updated from the Item Master (name, price, UOM, GST).'),
        s.removable ? h('li', h('label', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center' } }, removeChk, `Remove ${s.removable} item(s) that are not in this workbook and not used anywhere in the CRM`),
          h('details', h('summary.muted', 'which ones'), h('div.muted', { style: { fontSize: '12px' } }, s.removableList.join(' · ')))) : null,
        s.kept ? h('li', `${s.kept} item(s) not in this workbook are kept because the CRM uses them`, h('details', h('summary.muted', 'which ones'), h('div.muted', { style: { fontSize: '12px' } }, s.keptList.join(' · ')))) : null,
        h('li', 'A full backup of the database is taken first (data\\backups\\before-import).')),
      p.dateFixes?.length ? h('p', { style: { color: 'var(--warn)' } }, `⚠ ${p.dateFixes.length} date(s) that do not exist were moved to the last day of that month: ${p.dateFixes.join(', ')}. Correct them in the Excel.`) : null) : null;
    const modeLabel = c.duplicate ? h('label', { style: { margin: '8px 0' } }, `${c.duplicate} records already exist in the CRM (matched by item code, GSTIN, PO no …). What should happen to them?`, mode) : null;
    const dupNote = h('p.muted', 'Stock movement rows already in the CRM (same type, date, document no, item, quantity and party) are skipped automatically, so you can import a newer copy of the same workbook later and only the new rows are added.');
    if (syncSel) { const show = () => { const rep = syncSel.value === 'replace'; if (modeLabel) modeLabel.style.display = rep ? 'none' : ''; dupNote.style.display = rep ? 'none' : ''; }; syncSel.onchange = show; show(); }
    out.replaceChildren(h('div.card',
      h('h2', `Preview: ${p.detected}`),
      s ? null : p.warning ? h('p', { style: { color: 'var(--warn)' } }, '⚠ ', p.warning) : null,
      syncBox,
      p.openingDate ? h('p.muted', `Opening stock from the Item Master is entered as on ${fmtDate(p.openingDate)}.`) : null,
      h('table.data', { style: { maxWidth: '760px', marginBottom: '12px' } },
        h('thead', h('tr', h('th', 'Sheet'), h('th.num', 'Rows'), h('th.num', 'New'), h('th.num', 'Already in CRM'), h('th.num', 'Errors'))),
        h('tbody', p.sheets.map(s => h('tr', h('td', s.sheet), h('td.num', s.total), h('td.num', s.new), h('td.num', s.duplicate), h('td.num', { style: { color: s.error ? 'var(--bad)' : '' } }, s.error))))),
      c.noCodeItems ? h('p', { style: { color: 'var(--warn)' } }, `⚠ ${c.noCodeRows} movement rows refer to ${c.noCodeItems} items that are not in the Item Master (no item code, or a code with a blank row in the master). Your Excel stock summary ignores these rows, so they are not imported. To bring them in, add the item to the Item Master sheet first (code + name), then import again.`) : null,
      modeLabel,
      q ? h('div', h('p', `${q.linked} complaint(s) are linked to their customer. ${q.notClosed} of this year ${q.notClosed === 1 ? 'is' : 'are'} not closed and will be open in the CRM.`),
        oldOpen ? h('label', { style: { margin: '8px 0' } }, `${q.notClosedOld} complaint(s) of earlier years were never marked closed. What should happen to them?`, oldOpen) : null,
        fold(`${q.unlinked.length} hospital(s) are not in the customer list (or not clear which one): their complaints are saved with the name only`, q.unlinked)) : null,
      am ? h('div', h('p', `${am.active} AMC(s) are running today, ₹ ${Math.round(am.value).toLocaleString('en-IN')} a year. ${am.linked} of ${c.total} are linked to their customer.`), fold(`${am.unlinked.length} are not in the customer list (or not clear which one)`, am.unlinked)) : null,
      fold(`${p.notes?.length} correction(s) made while reading: please check`, p.notes),
      people ? null : dupNote,
      h('div.toolbar', h('b', 'Rows:'), filter),
      rowsBox,
      h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
        h('button.btn.primary', { onclick: async e => {
          e.target.disabled = true;
          try {
            const replace = syncSel ? syncSel.value === 'replace' : false;
            if (replace && s.previous && !(await confirmBox(`Replace the ${s.replace} stock movements of earlier Smart Store imports with this workbook${removeChk?.checked ? ` and remove ${s.removable} unused item(s)` : ''}? A backup is taken first.`, 'Replace'))) { e.target.disabled = false; return; }
            const r = await api('/import/commit', { method: 'POST', body: { token: p.token, mode: mode.value, oldOpen: oldOpen?.value, ...(syncSel ? { sync: replace, removeItems: !!removeChk?.checked } : {}) } });
            clearRefCache();
            const ck = r.check;
            out.replaceChildren(h('div.card', h('h2', '✅ Import finished'),
              h('p', r.sync ? `Store data replaced: ${r.replaced || 0} earlier movements removed, ${r.moves} loaded from this workbook · ${r.updated} items updated · ${r.created} created${r.itemsRemoved ? ` · ${r.itemsRemoved} unused items removed` : ''}${r.noCode ? ` · ${r.noCode} rows without item code skipped` : ''} · ${r.errors} rows with errors not imported`
                : `${r.created} records created · ${r.updated} updated${people ? '' : ` · ${r.moves} stock movements added`} · ${r.skipped} skipped as duplicates${r.noCode ? ` · ${r.noCode} rows without item code skipped` : ''} · ${r.errors} rows with errors not imported`),
              r.backup ? h('p.muted', `Backup taken first: ${r.backup}`) : null,
              ck ? h('div', h('h3', 'Check against the workbook’s Stock Summary'),
                h('p', `${ck.matched} item(s) have the same closing stock as the workbook${ck.different ? `; ${ck.different} differ (below)` : ' ✓'}. ${ck.negative} item(s) are negative${ck.negative ? ' (in the workbook too, e.g. FG parts issued without an FG Inward entry)' : ''}.`),
                ck.different ? h('p.muted', 'The CRM adds up the rows of Inward, Outward, Transfer, Return, Scrap and FG Inward. Where the workbook’s Stock Summary shows something else, it is usually not recalculated (open the Excel, press F9 / Ctrl+Alt+F9, save) or a row has a typing error.') : null,
                ck.list.length ? h('table.data', { style: { maxWidth: '760px' } }, h('thead', h('tr', h('th', 'Code'), h('th', 'Item'), h('th.num', 'CRM'), h('th.num', 'Workbook'))),
                  h('tbody', ck.list.map(d => h('tr', h('td', d.code), h('td', d.name), h('td.num', d.crm), h('td.num', d.sheet))))) : null) : null,
              r.failed?.length ? h('ul', r.failed.map(x => h('li', x))) : null,
              people ? [r.covered ? h('p', `${r.covered} complaint(s) are now linked to the AMC that covered them.`) : null, h('a.btn.primary', { href: `#/list/${{ customers: 'customers', complaints: 'service_tickets', amc: 'amc_contracts' }[kindSel.value]}` }, { customers: 'Open Customers', complaints: 'Open Complaint Register', amc: 'Open AMC Register' }[kindSel.value])] : h('div.toolbar', h('a.btn', { href: '#/stock-summary' }, 'Stock Summary'), h('a.btn', { href: '#/list/items' }, 'Items'), h('a.btn', { href: '#/list/vendors' }, 'Vendors'), h('a.btn', { href: '#/list/purchase_orders' }, 'Purchase Orders'))));
          } catch (err) { e.target.disabled = false; fail(err); }
        } }, `Import ${c.total - c.error} rows`),
        h('button.btn', { onclick: () => out.replaceChildren() }, 'Cancel'))));
  }

  // A folder of old WIESPL PO Excel files: each file is read and imported in turn; a revised "( R )" file replaces its original.
  const poFiles = h('input', { type: 'file', accept: '.xlsx', multiple: true });
  const poOut = h('div');
  const poCard = h('div.card', h('h2', '🛒 Old purchase orders (many PO files at once)'),
    h('p.muted', 'Select all the PO Excel files (WIESPL purchase order format) — e.g. open the folder, press Ctrl+A. Each PO is created as Approved with its vendor, items (name, vendor item code, specification), charges, terms, contacts and approvers; vendors not in the CRM are added. A PO already in the CRM is replaced by its file (a “( R )” revised file replaces the earlier one), unless material was already received against it.'),
    h('div.toolbar', poFiles, h('button.btn.primary', { onclick: async e => {
      const files = [...poFiles.files].sort((a, b) => (/\(\s*r\s*\)/i.test(a.name) - /\(\s*r\s*\)/i.test(b.name)) || a.name.localeCompare(b.name, undefined, { numeric: true }));
      if (!files.length) return fail(new Error('Choose the PO files'));
      e.target.disabled = true;
      const res = [];
      const bar = h('div', { style: { height: '8px', background: 'var(--neutral-bg)', borderRadius: '4px', overflow: 'hidden', margin: '8px 0' } }, h('div', { style: { width: '0%', height: '100%', background: 'var(--good)' } }));
      const msg = h('div.muted');
      poOut.replaceChildren(bar, msg);
      for (const [i, f] of files.entries()) {
        msg.textContent = `${i + 1} of ${files.length}: ${f.name}`;
        try { res.push(...await api(`/import/po-file?name=${encodeURIComponent(f.name)}`, { method: 'POST', raw: await f.arrayBuffer() })); }
        catch (err) { res.push({ file: f.name, action: 'error', message: err.message }); }
        bar.firstChild.style.width = `${Math.round((i + 1) / files.length * 100)}%`;
      }
      e.target.disabled = false;
      clearRefCache();
      const n = a => res.filter(r => r.action === a).length;
      // Not imported, kept, or imported with something to check (total differs from the Excel, date was blank).
      const problems = res.filter(r => (r.action !== 'created' && r.action !== 'replaced') || /CHECK|blank/.test(r.message || ''));
      const checks = res.filter(r => /CHECK/.test(r.message || '')).length;
      poOut.replaceChildren(h('p', h('b', `${files.length} file(s): ${n('created')} PO(s) created · ${n('replaced')} replaced (revisions / updates) · ${n('skipped')} kept · ${n('error')} not imported`),
        checks ? h('div', { style: { color: 'var(--warn)' } }, `${checks} PO(s) have a total different from the Grand Total in their Excel (unusual layout) — listed below and noted on the PO; please check them.`) : null),
        problems.length ? h('div.table-wrap', { style: { maxHeight: '320px', overflow: 'auto' } }, h('table.data', h('thead', h('tr', ['File', 'PO', 'Result', 'Why'].map(x => h('th', x)))),
          h('tbody', problems.map(r => h('tr', h('td', r.file), h('td', r.po_no || ''), h('td', badge(r.action === 'error' ? 'Rejected' : 'Pending'), ' ', r.action), h('td', { style: { color: r.action === 'error' ? 'var(--bad)' : '' } }, r.message || '')))))) : null,
        h('a.btn', { href: '#/list/purchase_orders' }, 'Open Purchase Orders'));
    } }, '📥 Import selected PO files')), poOut);

  const backup = isAdmin ? h('div.card', h('h2', '💾 Backup & Restore'),
    h('p', 'Download a complete copy of the CRM database (all modules). Keep it on another drive or cloud folder; take one every day or before big imports.'),
    h('div.toolbar', h('button.btn.primary', { onclick: () => download('/api/admin/backup') }, '⬇ Download full backup'),
      (() => {
        const f = h('input', { type: 'file', accept: '.db' });
        return [f, h('button.btn.danger', { onclick: async () => {
          try {
            if (!f.files[0]) throw new Error('Choose a backup .db file');
            if (!(await confirmBox('Restore this backup? ALL current data will be replaced by the backup after the CRM restarts. The current data is kept in data/backups.', 'Restore'))) return;
            const r = await api('/admin/restore', { method: 'POST', raw: await f.files[0].arrayBuffer() });
            await modal('Restore scheduled', h('p', r.message), [{ label: 'OK', cls: 'primary' }]);
          } catch (e) { fail(e); }
        } }, '⬆ Restore from backup')];
      })())) : null;

  root.replaceChildren(h('div.page-head', h('h1', '📥 Import from Excel')),
    h('div.card', h('div.toolbar', h('b', 'What are you importing?'), kindSel, tplBtn), help,
      h('div.toolbar', file, h('button.btn.primary', { onclick: () => previewFile().catch(e => { out.replaceChildren(); fail(e); }) }, kindSel.value === 'enquiries' ? 'Import' : 'Preview'))),
    out, canWrite('purchase_orders', state.user.role) ? poCard : null, backup);
}

export async function searchView(root, q) {
  const targets = ['enquiries', 'customers', 'contacts', 'quotations', 'sales_orders', 'projects', 'invoices', 'purchase_orders', 'vendors', 'items', 'service_tickets'];
  root.replaceChildren(h('div.page-head', h('h1', `🔎 Results for “${q}”`)));
  // "slow moving", "fast moving", "non moving": stock by movement class (Stock Summary, this financial year).
  const fsn = /non[\s-]*mov|non[\s-]*m\b/i.test(q) ? 'NON-M' : /\bslow/i.test(q) ? 'SLOW' : /\bfast/i.test(q) ? 'FAST' : null;
  if (fsn) {
    const r = await api(`/stock/summary?q=${encodeURIComponent(q)}`).catch(() => null);
    if (r) root.append(h('div.card', h('h2', `📊 ${{ FAST: 'Fast', SLOW: 'Slow', 'NON-M': 'Non' }[fsn]}-moving stock (${r.rows.length} items, ${inr(r.rows.reduce((s, x) => s + x.closing_value, 0))} in stock)`),
      h('p.muted', 'Issued in 4+ months this year = fast, 1–3 months = slow, never = non-moving.'),
      h('table.data', h('thead', h('tr', ['Code', 'Item', 'Category', 'In stock', 'Value', 'Last issued'].map(x => h('th', x)))),
        h('tbody', r.rows.slice(0, 50).map(x => h('tr.clickable', { onclick: () => (location.hash = `#/view/items/${x.id}`) },
          h('td', x.code), h('td', x.name), h('td', x.category || ''), h('td.num', `${x.closing} ${x.uom || ''}`), h('td.num', inr(x.closing_value)), h('td', x.last_out ? fmtDate(x.last_out) : 'never'))))),
      h('a.btn', { href: `#/stock-summary?fsn=${encodeURIComponent(fsn)}` }, `Open all in Stock Summary ›`)));
  }
  const results = await Promise.all(targets.map(t => api(`/${t}?q=${encodeURIComponent(q)}&limit=50`).then(rows => [t, rows]).catch(() => [t, []])));
  const found = results.filter(([, rows]) => rows.length);
  if (!found.length && !fsn) root.append(h('div.empty', 'Nothing found'));
  for (const [t, rows] of found) root.append(h('div.card', h('h2', `${ENTITIES[t].icon} ${ENTITIES[t].label} (${rows.length})`), table(t, rows, { pageSize: 10, totals: false })));
}
