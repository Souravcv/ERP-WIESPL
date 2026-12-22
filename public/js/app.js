import { h, api, state, toast, fail, modal, markNav, redirect, running, state401 } from './ui.js';
import { startI18n, getLang, setLang } from './i18n.js';
import { initAssistant } from './assistant.js';
import { phonePanel, resyncPhone, forgetPhone } from './phonepush.js';
import { ENTITIES, GROUPS, canView, hasFunction, setPermissions, WORKER_ROLES, hideStockValueFields, hideStoreStockFields } from './schema.js';
import { dashboardView } from './views/dashboard.js';
import { listView } from './views/list.js';
import { recordView } from './views/form.js';
import { quotationView } from './views/quotation.js';
import { printView } from './views/print.js';
import { signatureDialog } from './signs.js';
import { usersView, rolesView, settingsView, auditView, importView, searchView } from './views/admin.js';
import { stockEntryView, stockSummaryView, poTrackerView } from './views/stock.js';
import { minLevelsView } from './views/minlevels.js';
import { stockMovementsView, grnEditView, slipEditView } from './views/stockdocs.js';
import { boqView } from './views/dispatch.js';
import { bomView } from './views/bom.js';
import { storeCheckView } from './views/storecheck.js';
import { tasksView, taskCount } from './views/tasks.js';
import { projectAnalysisView } from './views/projectanalysis.js';
import { setupPrint } from './printfit.js';

setupPrint();

const $ = id => document.getElementById(id);
// Installable on phones (needs the https address); the worker keeps no offline copies.
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  // a tapped 📱 phone notification asks the open window to show its screen (public/sw.js)
  navigator.serviceWorker.addEventListener('message', e => { if (typeof e.data?.open === 'string' && e.data.open.startsWith('#')) location.hash = e.data.open; });
}

// Screens that are not a single module list, shown at the top of their menu group.
// Screens that are not a single module list, shown at the top of their menu group (visible with access to the module).
const EXTRA_LINKS = {
  CRM: [['#/panels', '🖥️', 'Control Panels & OR App', 'enquiries'], ['#/design-desk', '📐', 'Design Desk (client drawings → design → quotation)', 'fn:design_desk']],
  Purchase: [['#/req-track', '🔎', 'Requisitions: what happened (approved, ordered, received)', 'requisitions'], ['#/project-store', '🏗️', 'Project Store (material per project)', 'fn:see_store_stock'], ['#/materials', '📦', 'Material Tracker (needed by / promised)', 'purchase_orders'], ['#/po-tracker', '🔎', 'PO Tracker', 'purchase_orders'], ['#/item-links', '🔗', 'Store Item Links (BOQ & work-order lines)', 'boms'], ['#/vendor-performance', '🏅', 'Vendor Performance & Approved List', 'vendors'], ['#/project-analysis', '📈', 'Project Analysis', 'projects'],
  ],
  Accounts: [['#/accounts', '🧮', 'Accounts Desk (dispatch, invoices, bills to finish)', 'invoices'], ['#/project-cost', '💹', 'Project Budget & Profit (all projects)', 'cost'], ['#/receivables', '📒', 'Receivables & Customer Statement', 'invoices'],
    ['#/payables', '💼', 'Payables & Vendor Ledger', 'vendor_payments'], ['#/bank-reco', '🏦', 'Bank Reconciliation', 'payments'], ['#/bank-reco', '🏦', 'Bank Reconciliation', 'vendor_payments'], ['#/po-links', '🔗', 'Link POs to Projects', 'fn:po_commercial']],
  Projects: [['#/meetings', '🗣️', 'Project Meetings (recorded minutes → tasks)', 'projects'], ['#/journey', '🧭', 'Order Journey (enquiry → handover)', 'fn:screen_journey'], ['#/planner', '📅', 'Project Planner (Gantt)', 'schedule_activities'], ['#/site-material', '🧾', 'Site Material (sent · used · returned · lost)', 'projects'], ['#/project-store', '🏗️', 'Project Store (material per project)', 'fn:see_store_stock']],
  Service: [['#/service', '📊', 'Service Dashboard', 'service_tickets'], ['#/service-plan', '🗓️', 'Service Planner', 'amc_contracts'], ['#/my-visits', '🧰', 'My Service Visits', 'service_reports']],
  HR: [['#/hr', '👥', 'HR & Attendance Dashboard', 'attendance']],
  Production: [['#/lots?tab=iqc', '🔍', 'IQC – incoming inspection (GRN)', 'fn:iqc_inspect'], ['#/production/orders', '🏭', 'Production Dashboard (plan & daily review)', 'production_orders'], ['#/production/daily', '📅', 'Finished Goods Output (daily)', 'production_entries'], ['#/production/stock', '📦', 'Production Stock (finished goods held)', 'production_entries'], ['#/project-qc', '✅', 'Project QC', 'project_qc']],
  Store: [['#/stock-entry', '🔁', 'Stock Entry (GRN / Issue)', 'stock_moves'], ['#/stock-movements', '🗂️', 'Stock Movements (by GRN / slip)', 'stock_moves'], ['#/project-store', '🏗️', 'Project Store (in store / pending per project)', 'fn:see_store_stock'], ['#/dept-stores', '🏬', 'Department Stores (what each department holds)', 'fn:see_store_stock'], ['#/site-material', '🧾', 'Site Material (per site)', 'stock_moves'], ['#/list/scrap_register', '♻️', 'Scrap Register (weighed in / sold)', 'scrap_register'], ['#/lots', '🏷️', 'Lots, IQC & FIFO', 'stock_moves'], ['#/stock-summary', '📊', 'Stock Summary', 'fn:see_store_stock'], ['#/item-families', '🧩', 'Item Families (similar items together)', 'items'], ['#/min-levels', '📉', 'Minimum Stock Levels (set quickly)', 'fn:see_store_stock'], ['#/item-links', '🔗', 'Store Item Links (BOQ & work-order lines)', 'boms'], ['#/store-check', '📦', 'BOQ Store Check', 'boms&fn:see_store_stock']],
};
// [href, icon, label, who: 'admin' or a function key]
const ADMIN_LINKS = [
  ['#/import', '📥', 'Import from Excel / Backup', 'import'],
  ['#/users', '👥', 'Users', 'admin'],
  ['#/roles', '🛡️', 'Roles & Permissions', 'admin'],
  ['#/settings', '⚙️', 'Company & Quotation Settings', 'admin'],
  ['#/list/company_policies', '📜', 'Company Policies (keep & send)', 'admin'],
  ['#/audit', '🕘', 'Activity Log', 'view_audit'],
  ['#/health', '🩺', 'System Health', 'view_audit'],
];

let tasksOpen = 0;
// The daily screens of each role family, shown first ([href, icon, label, who: module or fn:function]); a screen the
// role cannot open is left out. Admins and shop-floor roles keep the full menu.
const FAMILY = {
  store: ['store'], purchase: ['purchase', 'purchase_head'], site: ['engineer', 'project_head'],
  design: ['design_engineer', 'design_head', 'chief_engineer', 'technical', 'project_documentation', 'planning'],
  sales: ['sales', 'sales_service', 'sales_head', 'marketing'], accounts: ['accounts', 'finance_head'],
  production: ['production', 'production_manager'], quality: ['quality_engineer', 'qc_head'], hr: ['hr'], management: ['manager', 'md'],
};
const DAILY = {
  store: [['#/stock-entry', '🔁', 'Stock in / out', 'stock_moves'], ['#/list/challans', '🚚', 'Delivery challans', 'challans'], ['#/list/material_requests', '🙋', 'Material requests', 'material_requests'],
    ['#/list/items', '🗃️', 'Items', 'items'], ['#/item-families', '🧩', 'Item families', 'items'], ['#/min-levels', '📉', 'Minimum stock', 'fn:see_store_stock'], ['#/stock-summary', '📊', 'Stock summary', 'fn:see_store_stock']],
  purchase: [['#/list/requisitions', '📝', 'Requisitions', 'requisitions'], ['#/req-track', '🔎', 'Requisitions: what happened', 'requisitions'], ['#/list/purchase_orders', '🛒', 'Purchase orders', 'purchase_orders'], ['#/po-tracker', '🔎', 'PO tracker', 'purchase_orders'],
    ['#/materials', '📦', 'Material tracker', 'purchase_orders'], ['#/list/vendors', '🏭', 'Vendors', 'vendors'], ['#/item-links', '🔗', 'Store item links', 'boms']],
  site: [['#/list/projects', '🏗️', 'Projects', 'projects'], ['#/site-material', '📦', 'Site store & material', 'projects'], ['#/list/challans', '🚚', 'Delivery challans', 'challans'],
    ['#/list/material_requests', '🙋', 'Material requests', 'material_requests'], ['#/planner', '📅', 'Project planner', 'schedule_activities'], ['#/meetings', '🗣️', 'Meetings', 'projects']],
  design: [['#/list/boqs', '📂', 'Work orders', 'boqs'], ['#/list/boms', '📑', 'BOQs', 'boms'], ['#/list/material_approvals', '📐', 'Drawing & material approvals', 'material_approvals'],
    ['#/design-desk', '📐', 'Design desk', 'fn:design_desk'], ['#/list/projects', '🏗️', 'Projects', 'projects'], ['#/meetings', '🗣️', 'Meetings', 'projects']],
  sales: [['#/list/enquiries', '📥', 'Enquiries', 'enquiries'], ['#/list/quotations', '📄', 'Quotations', 'quotations'], ['#/list/customers', '🏥', 'Customers', 'customers'],
    ['#/list/sales_orders', '🤝', 'Sales orders', 'sales_orders'], ['#/list/followups', '📞', 'Follow-ups', 'followups'], ['#/journey', '🧭', 'Order journey', 'fn:screen_journey']],
  accounts: [['#/accounts', '🧮', 'Accounts desk', 'invoices'], ['#/list/invoices', '🧾', 'Invoices', 'invoices'], ['#/list/payments', '💰', 'Payments received', 'payments'], ['#/receivables', '📒', 'Receivables', 'invoices'],
    ['#/payables', '💼', 'Payables', 'vendor_payments'], ['#/list/purchase_orders', '🛒', 'Purchase orders', 'purchase_orders'], ['#/list/sales_orders', '🤝', 'Sales orders', 'sales_orders']],
  production: [['#/production/orders', '🏭', 'Production dashboard', 'production_orders'], ['#/production/daily', '📅', 'Finished goods output', 'production_entries'], ['#/production/stock', '📦', 'Production stock (send to store)', 'production_entries'],
    ['#/list/material_requests', '🙋', 'Material requests', 'material_requests'], ['#/list/projects', '🏗️', 'Projects', 'projects'], ['#/meetings', '🗣️', 'Meetings', 'projects']],
  quality: [['#/lots?tab=iqc', '🔍', 'Incoming inspection (IQC)', 'fn:iqc_inspect'], ['#/list/qc_inspections', '🔍', 'QC inspections', 'qc_inspections'], ['#/list/ncrs', '🚩', 'NCR / CAPA', 'ncrs'],
    ['#/project-qc', '✅', 'Project QC', 'project_qc'], ['#/list/vendor_complaints', '⚠️', 'Vendor complaints', 'vendor_complaints']],
  hr: [['#/hr', '👥', 'HR & attendance', 'attendance'], ['#/list/employees', '🧑‍💼', 'Employees', 'employees'], ['#/list/leave_requests', '🌴', 'Leave requests', 'leave_requests'], ['#/list/holidays', '📅', 'Holidays', 'holidays']],
  management: [['#/journey', '🧭', 'Order journey', 'fn:screen_journey'], ['#/meetings', '🗣️', 'Meetings', 'projects'], ['#/list/projects', '🏗️', 'Projects', 'projects'], ['#/req-track', '🔎', 'Requisitions: what happened', 'requisitions'],
    ['#/list/purchase_orders', '🛒', 'Purchase orders', 'purchase_orders'], ['#/receivables', '📒', 'Receivables', 'invoices'], ['#/list/sales_orders', '🤝', 'Sales orders', 'sales_orders']],
};
const familyOf = role => Object.keys(FAMILY).find(k => FAMILY[k].includes(role)) || null;

function buildNav(pending = 0) {
  const nav = $('nav');
  const role = state.user.role;
  $('btn-signature').style.display = WORKER_ROLES.includes(role) ? 'none' : ''; // no documents to sign
  const family = role === 'admin' || WORKER_ROLES.includes(role) ? null : familyOf(role);
  // each screen once (the first place that has it), with its short name; the explanation in brackets shows on hover
  const seen = new Set();
  const once = href => !seen.has(href) && seen.add(href);
  // "a&b": both are needed (a link the server would refuse is not shown, 22 Dec 2026)
  const may = who => (who.includes('&') ? who.split('&').every(w => may(w)) : who === 'cost' ? hasFunction(role, 'see_business') && (role === 'admin' || String(state.settings?.project_cost_on || '') === '1') : who.startsWith('set:') ? String(state.settings?.[who.slice(4)] || '') === '1' : who.startsWith('fn:') ? hasFunction(role, who.slice(3)) : canView(who, role));
  const personal = [/technician|mot_installer|site_installation/.test(role) ? h('a', { href: '#/my-visits' }, '🧰 My service visits') : null, h('a.nav-ai', { href: '#/ai' }, '🤖 WIESPL AI'), WORKER_ROLES.includes(role) ? null : h('a', { href: '#/drafts' }, '📝 My drafts'), h('a', { href: '#/policies' }, '📜 Company Policies'),
    h('a', { href: '#/performance' }, '📈 Performance'), hasFunction(role, 'screen_taskboard') ? h('a', { href: '#/taskboard' }, '🗂️ Task board') : null, hasFunction(role, 'screen_news') ? h('a', { href: '#/news' }, '📰 News') : null].filter(Boolean);
  if (family) {
    // a role family: its daily screens first; everything else under "All screens"; the personal extras under "Me & help"
    ['#/dashboard', '#/tasks', '#/attend', '#/list/approvals'].forEach(once);
    const daily = (DAILY[family] || []).filter(l => may(l[3]) && once(l[0])).map(([href, icon, label]) => h('a', { href }, `${icon} ${label}`));
    nav.replaceChildren(h('a', { href: '#/dashboard' }, '📊 Dashboard'), hasFunction(role, 'see_business') ? h('a', { href: '#/business' }, '💹 Business results') : null,
      h('a', { href: '#/tasks' }, '✅ My tasks', tasksOpen ? h('span.count', tasksOpen) : null), state.remindersOn ? h('a', { href: '#/reminders' }, '⏰ My reminders') : null,
      canView('approvals', role) ? h('a', { href: '#/list/approvals' }, '✅ Approvals', pending ? h('span.count', pending) : null) : null,
      h('a', { href: '#/attend' }, '🕘 My attendance'), h('a', { href: '#/my-work' }, '🗓️ My work'), h('a', { href: '#/site-expense' }, '💵 My expenses & advance'), ...daily, h('div.nav-divider', 'All screens'));
  } else {
    nav.replaceChildren(h('a', { href: '#/dashboard' }, '📊 Dashboard'), hasFunction(role, 'see_business') ? h('a', { href: '#/business' }, '💹 Business results') : null, h('a', { href: '#/tasks' }, '✅ My tasks', tasksOpen ? h('span.count', tasksOpen) : null), state.remindersOn ? h('a', { href: '#/reminders' }, '⏰ My reminders') : null,
      h('a', { href: '#/attend' }, '🕘 My attendance'), h('a', { href: '#/my-work' }, '🗓️ My work'), h('a', { href: '#/site-expense' }, '💵 My expenses & advance'), ...personal);
  }
  const short = label => { const m = String(label).match(/^(.*?)\s*\((.+)\)\s*$/); return m ? m[1] : label; };
  for (const g of GROUPS) {
    const links = [
      ...(EXTRA_LINKS[g] || []).filter(l => may(l[3]) && !WORKER_ROLES.includes(role) && once(l[0]))
        .map(([href, icon, label]) => h('a', { href, title: label }, `${icon} ${short(label)}`)),
      ...Object.entries(ENTITIES).filter(([k, e]) => e.group === g && e.nav !== false && canView(k, role) && !(k === 'items' && WORKER_ROLES.includes(role)) && once(`#/list/${k}`))
        .map(([key, e]) => h('a', { href: `#/list/${key}`, title: e.label }, `${e.icon} ${short(e.label)}`, key === 'approvals' && pending ? h('span.count', pending) : null)),
    ];
    navGroup(nav, g, links);
  }
  const admin = ADMIN_LINKS.filter(l => (l[3] === 'admin' ? role === 'admin' : hasFunction(role, l[3])));
  navGroup(nav, 'Admin', admin.map(([href, icon, label]) => h('a', { href }, `${icon} ${label}`)));
  if (family) navGroup(nav, 'Me & help', personal);
  highlightNav();
}

// One menu group opens at a time, so the whole menu fits the screen. A group of one is just a link.
function navGroup(nav, name, links) {
  if (links.length < 2) return nav.append(...links);
  const total = links.reduce((sum, a) => sum + (Number(a.querySelector('.count')?.textContent) || 0), 0);
  nav.append(h('div.nav-group', { 'data-group': name },
    h('button.grp', { type: 'button', 'aria-expanded': 'false', onclick: () => { saveOpenGroup(openGroup === name ? '' : name); showNav(); } }, h('span', name), total ? h('span.count', total) : null),
    h('div.nav-links', links)));
}

const NAV_KEY = 'wiespl-nav-group';
let openGroup = (() => { try { return localStorage.getItem(NAV_KEY) || ''; } catch { return ''; } })();
const saveOpenGroup = g => { openGroup = g; try { localStorage.setItem(NAV_KEY, g); } catch { /* the menu still works, it just forgets */ } };

// Applies the open group and the "Find a screen" text. While searching, every group with a match is open.
function showNav() {
  const q = $('nav-find').value.trim().toLowerCase();
  const seen = new Set(); // a screen under two groups is found once
  for (const a of document.querySelectorAll('#nav a')) {
    const match = !q || (a.textContent.toLowerCase().includes(q) && !seen.has(a.getAttribute('href')));
    if (q && match) seen.add(a.getAttribute('href'));
    a.classList.toggle('hidden', !match);
  }
  for (const sec of document.querySelectorAll('#nav .nav-group')) {
    const open = q ? true : sec.dataset.group === openGroup;
    sec.classList.toggle('open', open);
    sec.classList.toggle('hidden', !!q && !sec.querySelector('a:not(.hidden)'));
    sec.querySelector('.grp').setAttribute('aria-expanded', String(open));
  }
}

let navHash = null;
function highlightNav() {
  const hash = location.hash.split('?')[0].replace(/^#\/(edit|view)\//, '#/list/').replace(/^#\/quotation\/.*/, '#/list/quotations').replace(/^#\/boq\/.*/, '#/list/boqs').replace(/^#\/bom\/.*/, '#/list/boms').replace(/^#\/planner\/.*/, '#/planner').replace(/^#\/ai\/.*/, '#/ai').replace(/\/(new|\d+)$/, '');
  let active = null;
  for (const a of document.querySelectorAll('#nav a')) { const on = a.getAttribute('href') === hash; a.classList.toggle('active', on); if (on) active = a; }
  // Only when the screen changes: the menu is redrawn by the pending count too, and must not undo what the person opened.
  if (hash !== navHash) {
    navHash = hash;
    const group = active?.closest('.nav-group')?.dataset.group;
    if (group) saveOpenGroup(group);
    $('nav-find').value = '';
    showNav();
    active?.scrollIntoView({ block: 'nearest' });
  } else showNav();
}

export async function refreshPending() {
  try {
    const [rows, n] = await Promise.all([canView('approvals', state.user?.role) ? api('/approvals?status=Pending&limit=200') : [], taskCount()]);
    // the menu is redrawn only when a count changed: a redraw under the mouse could turn a click into another link
    const key = `${state.user?.role}|${rows.length}|${n}`;
    if (key === navKey && document.querySelector('#nav a')) return;
    navKey = key;
    tasksOpen = n;
    buildNav(rows.length);
  } catch { /* nav still usable */ }
}
let navKey = '';

async function route() {
  // Each screen draws into its own box. A screen still loading when another is chosen (a quick second click in the
  // menu) finishes into a box that is no longer on the page, so it cannot cover the screen that was chosen after it.
  const view = h('div.screen');
  $('view').replaceChildren(view);
  markNav();
  const [page, a, b] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  $('sidebar').classList.remove('open');
  $('print-root').classList.add('hidden');
  $('app').classList.remove('hidden');
  document.body.classList.toggle('ai-page', page === 'ai'); // the AI's own page: no floating chat button over it
  highlightNav();
  view.replaceChildren(h('div.empty', 'Loading…'));
  try {
    switch (page || 'dashboard') {
      case 'dashboard': await dashboardView(view); break;
      case 'list': await listView(view, a); break;
      case 'view': case 'edit': await recordView(view, a, b); break;
      case 'quotation': await quotationView(view, a); break;
      case 'print': $('app').classList.add('hidden'); await printView($('print-root'), a, b); break;
      case 'users': await usersView(view); break;
      case 'roles': await rolesView(view); break;
      case 'settings': await settingsView(view); break;
      case 'audit': await auditView(view); break;
      case 'import': await importView(view); break;
      case 'stock-entry': await stockEntryView(view); break;
      case 'stock-summary': await stockSummaryView(view); break;
      case 'min-levels': await minLevelsView(view); break;
      case 'my-work': { const { myWorkView } = await import('./views/mywork.js'); await myWorkView(view); break; }
      case 'item-families': { const m = await import('./views/itemfamilies.js'); await m.itemFamiliesView(view); break; }
      case 'item-links': { const m = await import('./views/itemlinks.js'); await m.itemLinksView(view); break; }
      case 'stock-movements': await stockMovementsView(view); break;
      case 'grn-edit': await grnEditView(view); break;
      case 'slip-edit': await slipEditView(view); break;
      case 'po-tracker': await poTrackerView(view); break;
      case 'boq': await boqView(view, a); break;
      case 'bom': await bomView(view, a); break;
      case 'store-check': await storeCheckView(view); break;
      case 'tasks': await tasksView(view); refreshPending(); break;
      case 'reminders': { const { remindersView } = await import('./views/reminders.js'); await remindersView(view); break; }
      case 'project-analysis': await projectAnalysisView(view, a); break;
      case 'project-cost': { if (a) { const { projectCostView } = await import('./views/projectcost.js'); await projectCostView(view, a); } else { const { costReportsView } = await import('./views/costreports.js'); await costReportsView(view); } break; }
      case 'po-links': { const { poLinksView } = await import('./views/costreports.js'); await poLinksView(view); break; }
      case 'accounts': { const { accountsDeskView } = await import('./views/accountsdesk.js'); await accountsDeskView(view, a); break; }
      case 'site-expense': { const { siteExpenseView } = await import('./views/projectcost.js'); await siteExpenseView(view); break; }
      case 'business': { if (a === 'weekly') { const m = await import('./views/mdweekly.js'); await m.weeklyView(view, b); break; } const { businessView } = await import('./views/business.js'); await businessView(view, a); break; }
      case 'materials': { const { materialsView } = await import('./views/materials.js'); await materialsView(view, a); break; }
      case 'project-store': { const { projectStoreView } = await import('./views/projectstore.js'); await projectStoreView(view, a); break; }
      case 'req-track': { const { reqTrackView } = await import('./views/reqtrack.js'); await reqTrackView(view); break; }
      case 'dept-stores': { const { deptStoresView } = await import('./views/deptstores.js'); await deptStoresView(view); break; }
      case 'service-report': { const { serviceReportView } = await import('./views/servicereport.js'); await serviceReportView(view, a); break; }
      case 'site-material': { const { siteMaterialView } = await import('./views/sitematerial.js'); await siteMaterialView(view, a); break; }
      case 'policies': { const { policiesView } = await import('./views/policies.js'); await policiesView(view); break; }
      case 'news': { const { newsView } = await import('./views/news.js'); await newsView(view); break; }
      case 'journey': { const { journeyView } = await import('./views/journey.js'); await journeyView(view, a); break; }
      case 'planner': { const { plannerView } = await import('./views/planner.js'); await plannerView(view, a); break; }
      case 'planner-print': { $('app').classList.add('hidden'); const { plannerPrint } = await import('./views/planner.js'); await plannerPrint($('print-root'), a); break; }
      case 'payables': { const { payablesView } = await import('./views/payables.js'); await payablesView(view, a || 'due', b); break; }
      case 'taskboard': { const { taskBoardView } = await import('./views/taskboard.js'); await taskBoardView(view); break; }
      case 'lots': { const { lotsView } = await import('./views/lots.js'); await lotsView(view); break; }
      case 'health': { const { healthView } = await import('./views/lots.js'); await healthView(view); break; }
      case 'vendor-performance': { const { vendorPerformanceView } = await import('./views/vendorperf.js'); await vendorPerformanceView(view); break; }
      case 'ai': { const { aiView } = await import('./views/ai.js'); await aiView(view, a); break; }
      case 'drafts': { const { draftsView } = await import('./views/drafts.js'); await draftsView(view); break; }
      case 'attend': { const { attendView } = await import('./views/attend.js'); await attendView(view); break; }
      case 'performance': { const { performanceView } = await import('./views/performance.js'); await performanceView(view); break; }
      case 'hr': { const { hrView } = await import('./views/hrview.js'); await hrView(view, a || 'today'); break; }
      case 'service-plan': { const { servicePlanView } = await import('./views/serviceplan.js'); await servicePlanView(view); break; }
      case 'my-visits': { const { myVisitsView } = await import('./views/serviceplan.js'); await myVisitsView(view); break; }
      case 'service': { const { serviceView } = await import('./views/service.js'); await serviceView(view); break; }
      case 'project-qc': { const { projectQcView } = await import('./views/projectqc.js'); await projectQcView(view, a); break; }
      case 'production': { const { productionView } = await import('./views/production.js'); await productionView(view, a); break; }
      case 'receivables': { const { receivablesView } = await import('./views/receivables.js'); await receivablesView(view, a || 'ageing', b); break; }
      case 'bank-reco': { const { bankRecoView } = await import('./views/bankreco.js'); await bankRecoView(view); break; }
      case 'panels': { const { panelsView } = await import('./views/panels.js'); await panelsView(view); break; }
      case 'meetings': { const m = await import('./views/meetings.js'); await (a ? m.meetingView(view, a) : m.meetingsList(view)); break; }
      case 'design-desk': { const m = await import('./views/designdesk.js'); await (a ? m.designDeskView(view, a) : m.designDeskList(view)); break; }
      case 'plan3d': { const { plan3dView } = await import('./views/plan3d.js'); await plan3dView(view, a); break; }
      case 'search': await searchView(view, decodeURIComponent(a || '')); break;
      default: view.replaceChildren(h('div.empty', 'Page not found'));
    }
  } catch (e) {
    view.replaceChildren(h('div.card', h('h2', 'Something went wrong'), h('p', e.message)));
  }
}

// ---------------------------------------------------------------- pop-up notifications (new PO / requisition / BOQ / work order, approvals)
let notifLast = null, notifTimer = null;
const bell = h('button.icon-btn.bell', { title: 'Notifications', onclick: () => openNotifications().catch(fail) }, '🔔', h('span.count.hidden'));
function setUnread(n) { const c = bell.querySelector('.count'); c.textContent = n > 99 ? '99+' : n; c.classList.toggle('hidden', !n); }
function popup(n) {
  const box = document.getElementById('popups') || document.body.appendChild(h('div#popups'));
  const el = h('div.popup', h('button.icon-btn', { title: 'Close', onclick: e => { e.stopPropagation(); el.remove(); } }, '✕'),
    h('b', n.title), n.body ? h('div', n.body) : null, h('div.muted', n.at));
  el.onclick = () => { el.remove(); api('/notifications/read', { method: 'POST', body: { ids: [n.id] } }).then(poll).catch(() => {}); if (n.link) location.hash = n.link; };
  box.prepend(el);
  setTimeout(() => el.remove(), 15000);
}
async function poll() {
  try {
    const r = await api(`/notifications?since=${notifLast ?? 0}&limit=${notifLast == null ? 1 : 10}`);
    setUnread(r.unread);
    if (notifLast != null) for (const n of [...r.rows].reverse()) popup(n);
    notifLast = r.last;
    if (r.rows.some(n => n.kind === 'approval' || n.kind === 'decision')) refreshPending();
  } catch { /* offline for a moment */ }
}
function startNotifications() {
  document.querySelector('.user-box')?.prepend(bell);
  clearInterval(notifTimer);
  notifLast = null;
  poll();
  notifTimer = setInterval(poll, 20000);
  resyncPhone().catch(() => {});
}
async function openNotifications() {
  const r = await api('/notifications?since=0&limit=40');
  const list = r.rows.length ? r.rows.map(n => h('div.notif' + (n.read_at ? '' : '.unread'), { onclick: () => { api('/notifications/read', { method: 'POST', body: { ids: [n.id] } }).then(poll).catch(() => {}); document.querySelector('.modal-back')?.remove(); if (n.link) location.hash = n.link; } },
    h('b', n.title), n.body ? h('div', n.body) : null, h('div.muted', n.at))) : [h('div.muted', 'No notifications yet')];
  await modal('🔔 Notifications', h('div', phonePanel(), h('div.notif-list', list)), [
    { label: 'Mark all read', action: async () => { await api('/notifications/read', { method: 'POST', body: { ids: 'all' } }); poll(); return true; } },
    { label: 'Close', cls: 'primary', value: true }]);
}

// one password box at a time: a sign-in sent twice (double tap, Enter + tap) opened two, and the second said
// "Current password is wrong" after the first had saved the new one (owner, 22 Dec 2026)
let pwOpen = false;
async function changePassword(force = false) {
  if (pwOpen) return;
  pwOpen = true;
  try { return await passwordBox(force); } finally { pwOpen = false; }
}
async function passwordBox(force) {
  const cur = h('input', { type: 'password', autocomplete: 'current-password' });
  const pw = h('input', { type: 'password', autocomplete: 'new-password' });
  const pw2 = h('input', { type: 'password', autocomplete: 'new-password' });
  const body = h('div.grid', force ? h('p', 'Please set your own password before continuing.') : null,
    h('label', 'Current password', cur), h('label', 'New password (min 8 characters)', pw), h('label', 'Repeat new password', pw2));
  const buttons = [{ label: 'Save password', cls: 'primary', action: async () => {
    if (pw.value !== pw2.value) throw new Error('Passwords do not match');
    await api('/me/password', { method: 'POST', body: { current: cur.value, password: pw.value } });
    toast('Password changed');
    return true;
  } }];
  if (!force) buttons.unshift({ label: 'Cancel' });
  const ok = await modal('Change password', body, buttons);
  if (force && !ok) return passwordBox(true);
}

// Phones open on My Attendance: its file comes together with the rest, not after the sign-in check.
if (location.hash.startsWith('#/attend')) import('./views/attend.js').catch(() => {});
let starting = null;
// a second call while the first is still running waits for it (the sign-in screen and a quick second tap)
function start() { return (starting ||= startOnce().finally(() => { starting = null; })); }
async function startOnce() {
  try {
    const people = api('/people');
    people.catch(() => {});
    const me = await api('/me');
    state.user = me.user; state.settings = me.settings;
    if (me.perms) setPermissions({ [me.user.role]: me.perms });
    if (!hasFunction(me.user.role, 'see_stock_value')) hideStockValueFields();
    if (!hasFunction(me.user.role, 'see_store_stock')) hideStoreStockFields();
    state.people = await people;
  } catch {
    $('boot')?.remove();
    $('app').classList.add('hidden');
    $('login').classList.remove('hidden');
    return;
  }
  $('boot')?.remove();
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('user-name').textContent = `${state.user.name} · ${state.user.role_label || state.user.role}`;
  // reminders on for me? Known before the first screen is drawn (its ⏰ buttons, the menu link); at most 1.5 s
  await Promise.race([import('./views/reminders.js').then(m => m.startReminders()).catch(() => {}), new Promise(r => setTimeout(r, 1500))]);
  buildNav();
  navKey = ''; // a fresh sign-in: the counts are filled in again
  initAssistant();
  refreshPending();
  startNotifications();
  // location checks on every screen while clocked in (web only; the Android app has its own)
  import('./views/attend.js').then(m => m.backgroundChecks()).catch(() => {});
  if (state.user.must_change) await changePassword(true);
  if (!location.hash || location.hash === '#/login') { redirect(state401.back || '#/dashboard'); state401.back = null; }
  else route();
}

// the 👁 on the login screen shows the password while typing (and hides it again)
$('pw-eye')?.addEventListener('click', () => { const i = $('login-form').password; const show = i.type === 'password'; i.type = show ? 'text' : 'password'; $('pw-eye').textContent = show ? '🙈' : '👁'; $('pw-eye').setAttribute('aria-label', show ? 'Hide password' : 'Show password'); i.focus(); });
let signingIn = false;
$('login-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (signingIn) return; // sent once only: a double tap signed in twice and opened two password boxes
  signingIn = true;
  const btn = e.target.querySelector('button[type=submit], button:not([type])');
  if (btn) btn.disabled = true;
  const fd = new FormData(e.target);
  $('login-error').textContent = '';
  try {
    await api('/login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') } });
    e.target.reset();
    await start();
  } catch (err) { $('login-error').textContent = err.message; }
  finally { signingIn = false; if (btn) btn.disabled = false; }
});
$('btn-logout').onclick = async () => { await forgetPhone().catch(() => {}); await api('/logout', { method: 'POST' }).catch(() => {}); location.hash = ''; location.reload(); };
$('btn-password').onclick = () => changePassword(false).catch(fail);
$('btn-lang').textContent = getLang() === 'mr' ? '🌐 English' : '🌐 मराठी';
$('btn-lang').onclick = () => setLang(getLang() === 'mr' ? 'en' : 'mr');
$('btn-signature').onclick = () => signatureDialog().catch(fail);
$('menu-btn').onclick = () => $('sidebar').classList.toggle('open');
$('nav-backdrop').onclick = () => $('sidebar').classList.remove('open');
$('nav-find').oninput = showNav;
$('nav-find').onkeydown = e => {
  if (e.key === 'Escape') { e.target.value = ''; showNav(); }
  if (e.key === 'Enter') { e.preventDefault(); const first = document.querySelector('#nav a:not(.hidden)'); if (first && e.target.value.trim()) { if (first.getAttribute('href') === location.hash) { e.target.value = ''; showNav(); } else location.hash = first.getAttribute('href'); } }
};
// The account menu closes after a choice, or a click anywhere else.
document.addEventListener('click', e => { const m = $('user-menu'); if (m.open && (!m.contains(e.target) || e.target.closest('.user-pop button'))) m.open = false; });
$('global-search').addEventListener('submit', e => {
  e.preventDefault();
  const q = e.target.q.value.trim();
  if (q) location.hash = `#/search/${encodeURIComponent(q)}`;
});
window.addEventListener('hashchange', () => state.user && route());
// The app and browser tabs stay open for days: when the person comes back after a while (or every 10 min), a new
// version of the CRM reloads the page; otherwise the screen fetches its data again. Never while someone is typing.
let runningVersion = null, hiddenAt = 0;
const typing = () => { const a = document.activeElement; return running.actions > 0 || !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable) || !!document.querySelector('.modal-back'); };
async function checkVersion(back) {
  if (!state.user) return;
  try {
    const { v } = await fetch('/api/version', { cache: 'no-store' }).then(r => r.json());
    if (!runningVersion) runningVersion = v;
    else if (v !== runningVersion && !typing()) { location.reload(); return; }
    if (back && !typing() && !location.hash.startsWith('#/edit/') && !location.hash.startsWith('#/meetings/')) route();
  } catch { /* offline: try again later */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 60e3) checkVersion(true);
});
setInterval(() => document.visibilityState === 'visible' && checkVersion(false), 10 * 60e3);
setTimeout(() => checkVersion(false), 5000);
window.addEventListener('logged-out', () => { state.user = null; $('app').classList.add('hidden'); $('login').classList.remove('hidden'); });
window.addEventListener('approvals-changed', refreshPending);
$('login-lang').textContent = $('btn-lang').textContent;
$('login-lang').onclick = $('btn-lang').onclick;

startI18n().catch(() => {}).finally(start);
