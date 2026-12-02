// Roles & permissions (stored in the database, editable by the admin) and file attachments.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, audit, DATA_DIR } from './db.js';
import { HttpError } from './crud.js';
import { ROLE_INFO, ENTITIES, FUNCTIONS, ACCESS_LEVELS, DEFAULT_FUNCTIONS, ROLE_SEES, WORKER_ROLES, defaultPermissions, setPermissions, STORE_STOCK_MODULES } from '../public/js/schema.js';

const parse = s => { try { return JSON.parse(s || '{}'); } catch { return {}; } };

// Keep only known modules / levels / functions.
function cleanPerms(p = {}) {
  const modules = {};
  for (const name of Object.keys(ENTITIES)) modules[name] = ACCESS_LEVELS[p.modules?.[name]] ? p.modules[name] : 'none';
  const functions = (p.functions || []).filter(f => FUNCTIONS[f]);
  return { modules, functions };
}

export function loadRoles() {
  const map = {};
  for (const r of db.prepare('SELECT name, perms FROM roles').all()) {
    const p = parse(r.perms);
    // Modules added in later versions get the built-in default for that role.
    const d = defaultPermissions(r.name);
    for (const m of Object.keys(ENTITIES)) if (!p.modules?.[m]) (p.modules ||= {})[m] = ROLE_INFO[r.name] ? d.modules[m] : 'none';
    // without "see the store stock" the store's own modules are closed (stock movements, draft slips, lots)
    if (r.name !== 'admin' && !(p.functions || []).includes('see_store_stock')) for (const m of STORE_STOCK_MODULES) p.modules[m] = 'none';
    map[r.name] = { modules: p.modules, functions: p.functions || [] };
  }
  setPermissions(map);
  return map;
}

export function seedRoles() {
  const ins = db.prepare('INSERT OR IGNORE INTO roles (name, label, description, perms, builtin) VALUES (?, ?, ?, ?, 1)');
  for (const [name, info] of Object.entries(ROLE_INFO)) ins.run(name, info.label, info.description, JSON.stringify(defaultPermissions(name)));
  // Pop-up notification switches arrived later: give the built-in roles their defaults once (admins can change them after).
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_notify_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms FROM roles WHERE builtin = 1').all()) {
      const p = parse(r.perms);
      const add = (DEFAULT_FUNCTIONS[r.name] || []).filter(fn => fn.startsWith('notify_') && !(p.functions || []).includes(fn));
      if (add.length) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...(p.functions || []), ...add] }), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_notify_v1', '\"1\"')").run();
  }
  // Website enquiries pop up for sales (once for the built-in role).
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_web_enquiry_v1'").get()) {
    const r = db.prepare("SELECT perms FROM roles WHERE name = 'sales'").get();
    if (r) { const p = parse(r.perms); p.functions = [...new Set([...(p.functions || []), 'notify_enquiry'])]; db.prepare("UPDATE roles SET perms = ? WHERE name = 'sales'").run(JSON.stringify(p)); }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_web_enquiry_v1', '\"1\"')").run();
  }
  // PO approval became Purchase Head check → GM → Commercial (prices, payment terms, due dates).
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_po_flow_v2'").get()) {
    for (const [name, fn] of [['purchase_head', 'po_check'], ['accounts', 'po_commercial'], ['manager', 'po_check'], ['manager', 'po_commercial']]) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) continue;
      const p = parse(r.perms);
      p.functions = [...new Set([...(p.functions || []).filter(f => f !== 'po_technical'), fn])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_po_flow_v2', '\"1\"')").run();
  }
  // TDS approval (Design Head → GM → MD): each built-in role gets its own step once.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_tds_v1'").get()) {
    for (const [name, fn] of [['design_head', 'tds_design'], ['manager', 'tds_gm'], ['md', 'tds_md']]) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) continue;
      const p = parse(r.perms);
      p.functions = [...new Set([...(p.functions || []).filter(f => !(name === 'manager' && ['tds_design', 'tds_md'].includes(f))), fn])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_tds_v1', '\"1\"')").run();
  }
  // The store does not work in the CRM: hide CRM modules from the built-in Store role once.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_store_crm_v1'").get()) {
    const r = db.prepare("SELECT perms FROM roles WHERE name = 'store'").get();
    if (r) {
      const p = parse(r.perms);
      p.modules ||= {};
      for (const [k, e] of Object.entries(ENTITIES)) if (e.group === 'CRM') p.modules[k] = 'none';
      db.prepare("UPDATE roles SET perms = ? WHERE name = 'store'").run(JSON.stringify(p));
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_store_crm_v1', '\"1\"')").run();
  }
  // PO approval became Purchase → Technical → Commercial → GM: the Technical Manager (and GM) approve the technical step.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_po_flow_v3'").get()) {
    for (const name of ['technical', 'manager']) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) continue;
      const p = parse(r.perms);
      p.functions = [...new Set([...(p.functions || []), 'po_technical'])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    }
    // Requests waiting at the old first step keep waiting at the same (renamed) step.
    db.prepare("UPDATE approvals SET stage = 'Purchase Approval' WHERE doc_type = 'Purchase Order' AND stage = 'Purchase Head Check'").run();
    db.prepare("UPDATE purchase_orders SET approval_stage = 'Purchase Approval' WHERE approval_stage = 'Purchase Head Check'").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_po_flow_v3', '\"1\"')").run();
  }
  // Payments: Accounts approves (up to the limit) and records payments; the GM approves above it and reverses.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_pay_v1'").get()) {
    for (const [name, fns] of [['accounts', ['pay_approve', 'pay_record']], ['manager', ['pay_approve', 'pay_final', 'pay_record']]]) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) continue;
      const p = parse(r.perms);
      p.functions = [...new Set([...(p.functions || []), ...fns])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    }
    // Payments recorded before approvals existed count as paid.
    db.prepare("UPDATE vendor_payments SET status = 'Paid' WHERE status IS NULL OR status = ''").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_pay_v1', '\"1\"')").run();
  }
  // Receivables: receipts recorded before the receipt rules count as received against their invoice.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'receivables_v1'").get()) {
    db.prepare("UPDATE payments SET status = 'Received' WHERE status IS NULL OR status = ''").run();
    db.prepare("UPDATE payments SET kind = CASE WHEN invoice_id IS NULL THEN 'Advance (against sales order)' ELSE 'Against invoice' END WHERE kind IS NULL OR kind = ''").run();
    db.prepare("UPDATE payments SET sales_order_id = (SELECT sales_order_id FROM invoices i WHERE i.id = payments.invoice_id) WHERE sales_order_id IS NULL AND invoice_id IS NOT NULL").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('receivables_v1', '\"1\"')").run();
  }
  // Sales orders are approved by the GM.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_so_approval_v1'").get()) {
    for (const [name, fns] of [['manager', ['approve_sales_order', 'stock_post']], ['store', ['stock_post']], ['purchase_head', ['stock_post']]]) {
      const x = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (x) { const p = parse(x.perms); p.functions = [...new Set([...(p.functions || []), ...fns])]; db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name); }
    }
    db.prepare("UPDATE sales_orders SET status = 'Approved' WHERE status = 'Open'").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_so_approval_v1', '\"1\"')").run();
  }
  // Each built-in profile sees only its own work (once): other modules are hidden; access already given to a module the
  // profile keeps is left as it is.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_visibility_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms FROM roles WHERE builtin = 1').all()) {
      if (!ROLE_SEES[r.name]) continue;
      const p = parse(r.perms);
      const d = defaultPermissions(r.name).modules;
      p.modules ||= {};
      for (const m of Object.keys(ENTITIES)) {
        if (!ROLE_SEES[r.name].includes(m)) p.modules[m] = 'none';
        else if (!p.modules[m] || p.modules[m] === 'none') p.modules[m] = d[m];
      }
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_visibility_v1', '\"1\"')").run();
  }
  // Planning department (once): dispatch plans for the store / design / site / purchase; every department sees the
  // master work order.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_planning_v1'").get()) {
    const lvl = { manager: 'full', store: 'edit', technical: 'edit', engineer: 'view', purchase: 'view', purchase_head: 'view', production: 'view' };
    for (const r of db.prepare('SELECT name, perms FROM roles WHERE builtin = 1').all()) {
      const p = parse(r.perms);
      p.modules ||= {};
      if (lvl[r.name] && (!p.modules.dispatch_plans || p.modules.dispatch_plans === 'none')) p.modules.dispatch_plans = lvl[r.name];
      if (['sales', 'accounts', 'production', 'service'].includes(r.name)) for (const m of ['boqs', 'boq_items']) if (!p.modules[m] || p.modules[m] === 'none') p.modules[m] = 'view';
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_planning_v1', '\"1\"')").run();
  }
  // Incoming inspection (once): the store, technical manager, purchase head and GM record IQC.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_iqc_v1'").get()) {
    for (const name of ['store', 'technical', 'purchase_head', 'manager']) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (r) { const p = parse(r.perms); p.functions = [...new Set([...(p.functions || []), 'iqc_inspect'])]; db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name); }
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_iqc_v1', '\"1\"')").run();
  }
  // Vendor management (once): purchase works with evaluations, complaints and audits; the store raises complaints;
  // the Purchase Head and GM approve vendors.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_vendors_v1'").get()) {
    const lvl = { manager: 'full', purchase_head: 'edit', purchase: 'edit', accounts: 'view', technical: 'edit', planning: 'view' };
    for (const r of db.prepare('SELECT name, perms FROM roles WHERE builtin = 1').all()) {
      const p = parse(r.perms);
      p.modules ||= {};
      for (const m of ['vendor_evaluations', 'vendor_complaints', 'vendor_audits']) if (lvl[r.name] && (!p.modules[m] || p.modules[m] === 'none')) p.modules[m] = lvl[r.name];
      if (r.name === 'store' && (!p.modules.vendor_complaints || p.modules.vendor_complaints === 'none')) p.modules.vendor_complaints = 'edit';
      if (['purchase_head', 'manager'].includes(r.name)) p.functions = [...new Set([...(p.functions || []), 'vendor_approve'])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_vendors_v1', '\"1\"')").run();
  }
  // Employee file (once): the GM approves confirmation / extension of probation.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_hrfile_v1'").get()) {
    const r = db.prepare("SELECT perms FROM roles WHERE name = 'manager'").get();
    if (r) { const p = parse(r.perms); p.functions = [...new Set([...(p.functions || []), 'hr_confirm'])]; db.prepare("UPDATE roles SET perms = ? WHERE name = 'manager'").run(JSON.stringify(p)); }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_hrfile_v1', '\"1\"')").run();
  }
  // Production planning (once): production / planning release orders; the GM approves the monthly plan.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_production_v1'").get()) {
    for (const [name, fns] of [['manager', ['production_release', 'production_plan_approve']], ['production', ['production_release']], ['planning', ['production_release']]]) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) continue;
      const p = parse(r.perms);
      p.functions = [...new Set([...(p.functions || []), ...fns])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_production_v1', '\"1\"')").run();
  }
  // Performance (once): who may see everyone and enter the Daily Team Work.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_perf_v1'").get()) {
    for (const [name, fns] of [['manager', ['work_log', 'perf_all']], ['production', ['work_log', 'perf_all']], ['planning', ['work_log', 'perf_all']], ['hr', ['perf_all']]]) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) continue;
      const p = parse(r.perms);
      p.functions = [...new Set([...(p.functions || []), ...fns])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_perf_v1', '\"1\"')").run();
  }
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_qc_site_v1'").get()) {
    const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get('engineer');
    if (r) { const p = parse(r.perms); p.functions = [...new Set([...(p.functions || []), 'qc_site'])]; db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), 'engineer'); }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_qc_site_v1', '\"1\"')").run();
  }
  // Quality (once): production and technical inspect; the GM and the technical manager close NCRs.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_quality_v1'").get()) {
    for (const [name, fns] of [['manager', ['qc_inspect', 'ncr_close']], ['production', ['qc_inspect']], ['technical', ['qc_inspect', 'ncr_close']]]) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) continue;
      const p = parse(r.perms);
      p.functions = [...new Set([...(p.functions || []), ...fns])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_quality_v1', '\"1\"')").run();
  }
  // Task scheduler (once): heads may assign tasks to others.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_tasks_v1'").get()) {
    for (const name of ['manager', 'hr', 'technical', 'purchase_head', 'service']) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (r) { const p = parse(r.perms); p.functions = [...new Set([...(p.functions || []), 'task_assign'])]; db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name); }
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_tasks_v1', '\"1\"')").run();
  }
  // HR and attendance (once): the GM approves leave and reviews attendance too.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_hr_v1'").get()) {
    const r = db.prepare("SELECT perms FROM roles WHERE name = 'manager'").get();
    if (r) { const p = parse(r.perms); p.functions = [...new Set([...(p.functions || []), 'hr_manage', 'leave_approve'])]; db.prepare("UPDATE roles SET perms = ? WHERE name = 'manager'").run(JSON.stringify(p)); }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_hr_v1', '\"1\"')").run();
  }
  // Fresh start for POs and payables (once): the old imported POs are kept to look up but not counted.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'po_archive_v1'").get()) {
    const old = "SELECT id FROM purchase_orders WHERE id <= 407 AND created_at <= '2026-10-23 23:59:59' AND status NOT IN ('Draft', 'Pending Approval')";
    db.prepare(`UPDATE stock_moves SET po_id = NULL WHERE po_id IN (${old})`).run();
    db.prepare(`UPDATE purchase_orders SET status = 'Archived (old)', approval_stage = NULL WHERE id IN (${old})`).run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('po_archive_v1', '\"1\"')").run();
  }
  // Store-led material requests, production and service (once): the store processes requests and posts production
  // entries, new modules follow each profile's list (engineers / technical ask the store instead of raising requisitions).
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_visibility_v2'").get()) {
    for (const r of db.prepare('SELECT name, perms FROM roles WHERE builtin = 1').all()) {
      if (!ROLE_SEES[r.name]) continue;
      const p = parse(r.perms);
      const d = defaultPermissions(r.name);
      p.modules ||= {};
      for (const m of Object.keys(ENTITIES)) {
        if (!ROLE_SEES[r.name].includes(m)) p.modules[m] = 'none';
        else if (!p.modules[m] || p.modules[m] === 'none') p.modules[m] = d.modules[m];
      }
      if (r.name === 'store') p.functions = [...new Set([...(p.functions || []), 'production_post', 'notify_material_request'])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_visibility_v2', '\"1\"')").run();
  }
  // Work order → BOQ → design review → Final → store check: give the built-in roles the new functions once.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_boq_flow_v1'").get()) {
    const NEW = ['boq_review', 'boq_final', 'notify_store_check', 'notify_boq'];
    for (const r of db.prepare('SELECT name, perms FROM roles WHERE builtin = 1').all()) {
      const p = parse(r.perms);
      const add = (DEFAULT_FUNCTIONS[r.name] || []).filter(fn => NEW.includes(fn));
      if (add.length) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), ...add])] }), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_boq_flow_v1', '\"1\"')").run();
  }
  // GRN without a PO (once): Purchase, Purchase Head, Accounts and the GM are told, so they can raise the PO / check the bill.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_grn_nopo_v1'").get()) {
    for (const name of ['manager', 'purchase_head', 'purchase', 'accounts']) {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (r) { const p = parse(r.perms); p.functions = [...new Set([...(p.functions || []), 'notify_grn_without_po'])]; db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name); }
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_grn_nopo_v1', '\"1\"')").run();
  }
  // Site material (once): site engineers confirm and count; the Projects head / Technical head reconcile and close.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_site_material_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms FROM roles WHERE builtin = 1').all()) {
      const add = (DEFAULT_FUNCTIONS[r.name] || []).filter(fn => ['site_material', 'site_recon'].includes(fn));
      if (add.length) { const p = parse(r.perms); db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), ...add])] }), r.name); }
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_site_material_v1', '\"1\"')").run();
  }
  // Prices (once, 1 Dec 2026, owner): "see prices" only for admin, GM, MD, Finance, Accounts, Purchase and Store;
  // costing sheets are all cost, so Sales no longer open them (they keep their selling prices).
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'prices_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms FROM roles').all()) {
      const p = parse(r.perms);
      if (['technical', 'chief_engineer', 'planning'].includes(r.name)) p.functions = (p.functions || []).filter(f => f !== 'see_stock_value');
      if (['sales', 'sales_service', 'sales_head', 'marketing'].includes(r.name)) p.modules = { ...(p.modules || {}), costing_sheets: 'none' };
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('prices_v1', ?)").run(JSON.stringify('1'));
  }
  // Service invoices (once, 2 Dec 2026, owner): approved before they go to the client, by the GM, the MD or Finance.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'service_invoice_ok_v1'").get()) {
    for (const r of db.prepare("SELECT name, perms FROM roles WHERE name IN ('manager', 'md', 'finance_head')").all()) { const p = parse(r.perms); db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), 'service_invoice_ok'])] }), r.name); }
    db.prepare("INSERT INTO settings (key, value) VALUES ('service_invoice_ok_v1', '\"1\"')").run();
  }
  // Leave HOD step + overtime (once, 1 Dec 2026, owner): leave waiting under the old single step is now the HR step;
  // department heads get "approve the leave of my department"; all Production gets overtime after 18:00.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'leave_hod_ot_v1'").get()) {
    db.prepare("UPDATE approvals SET stage = 'HR' WHERE doc_type = 'Leave' AND stage = 'Approval'").run();
    db.prepare("UPDATE leave_requests SET approval_stage = 'HR' WHERE approval_stage = 'Approval'").run();
    for (const r of db.prepare('SELECT name, perms, builtin FROM roles').all()) {
      const p = parse(r.perms);
      if (r.builtin && (DEFAULT_FUNCTIONS[r.name] || []).includes('leave_hod')) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), 'leave_hod'])] }), r.name);
    }
    const ot = (() => { try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'ot_rules'").get()?.value || '{}'); } catch { return {}; } })();
    const rules = { min_minutes: 0, off_days: true, employees: [], ...ot, from: '18:00', departments: [...new Set([...(ot.departments || []), 'Production'])] };
    db.prepare("INSERT INTO settings (key, value) VALUES ('ot_rules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(rules));
    db.prepare("INSERT INTO settings (key, value) VALUES ('leave_hod_ot_v1', ?)").run(JSON.stringify('1'));
  }
  // Access review (once, 1 Dec 2026, owner):
  // - Project Documentation Coordinator (Swati): all project documents – projects, work orders, drawing / material
  //   submittals (upload and download), and the BOQs, challans, Gantt, dispatch plans and QC of each project to read.
  // - Store and Purchase Head: no more deleting projects, work orders, BOQs or challans; Store reads (no longer edits)
  //   production orders, plans, reports and QC inspections. Store keeps stock, items, challans, material requests and requisitions.
  // - Site engineers see the project Gantt; the production supervisor sees the projects.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_access_dec1_v1'").get()) {
    const RANK = { none: 0, view: 1, edit: 2, full: 3 };
    const eff = loadRoles();
    const change = (name, fn) => {
      const r = db.prepare('SELECT perms FROM roles WHERE name = ?').get(name);
      if (!r) return;
      const p = parse(r.perms); p.modules ||= {};
      const cur = m => p.modules[m] || eff[name]?.modules?.[m] || 'none';
      fn({ cap: (m, lvl) => { if (RANK[cur(m)] > RANK[lvl]) p.modules[m] = lvl; }, atLeast: (m, lvl) => { if (RANK[cur(m)] < RANK[lvl]) p.modules[m] = lvl; },
        fns: list => { p.functions = [...new Set([...(p.functions || []), ...list])]; } });
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), name);
    };
    change('project_documentation', ({ atLeast, fns }) => {
      for (const m of ['projects', 'material_approvals', 'boqs', 'work_tasks']) atLeast(m, 'edit');
      for (const m of ['boms', 'challans', 'schedule_activities', 'schedule_baselines', 'dispatch_plans', 'project_qc', 'qc_plans', 'site_checks', 'customers', 'contacts', 'approvals']) atLeast(m, 'view');
      fns(['screen_journey', 'screen_news', 'screen_taskboard']);
    });
    change('store', ({ cap }) => {
      for (const m of ['projects', 'boqs', 'boms', 'production_orders', 'production_plans', 'production_reports', 'qc_inspections']) cap(m, 'view');
      for (const m of ['challans', 'dispatch_plans', 'vendors', 'production_entries']) cap(m, 'edit');
    });
    change('purchase_head', ({ cap }) => { for (const m of ['projects', 'boqs', 'boms', 'challans']) cap(m, 'view'); });
    change('engineer', ({ atLeast }) => { atLeast('schedule_activities', 'view'); atLeast('schedule_baselines', 'view'); });
    change('production', ({ atLeast }) => atLeast('projects', 'view'));
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_access_dec1_v1', ?)").run(JSON.stringify('1'));
  }
  // Order acceptance (once, 1 Dec 2026): the Finance Head gets the Finance check of sales orders.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_order_accept_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms, builtin FROM roles').all()) {
      const p = parse(r.perms);
      if (r.builtin && (DEFAULT_FUNCTIONS[r.name] || []).includes('order_finance')) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), 'order_finance'])] }), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_order_accept_v1', ?)").run(JSON.stringify('1'));
  }
  // Project meetings (once, 1 Dec 2026): built-in roles get the right to start and chair meetings.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_meetings_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms, builtin FROM roles').all()) {
      const p = parse(r.perms);
      if (r.builtin && (DEFAULT_FUNCTIONS[r.name] || []).includes('meeting_run')) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), 'meeting_run'])] }), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_meetings_v1', ?)").run(JSON.stringify('1'));
  }
  // Design Desk (once, 30 Nov 2026): built-in roles get their default design rights.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_design_desk_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms, builtin FROM roles').all()) {
      const p = parse(r.perms), add = (DEFAULT_FUNCTIONS[r.name] || []).filter(f => ['design_desk', 'design_rules'].includes(f));
      if (r.builtin && add.length) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), ...add])] }), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_design_desk_v1', ?)").run(JSON.stringify('1'));
  }
  // MD view (once, 1 Dec 2026): built-in roles get "see business results" as in their defaults (MD, GM, Finance Head).
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_business_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms, builtin FROM roles').all()) {
      const p = parse(r.perms);
      if (r.builtin && (DEFAULT_FUNCTIONS[r.name] || []).includes('see_business')) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), 'see_business'])] }), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_business_v1', '\"1\"')").run();
  }
  // Store stock (once, 25 Nov 2026): built-in roles get their default; a role made here keeps the store if it sees its value.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_store_stock_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms, builtin FROM roles').all()) {
      const p = parse(r.perms);
      const give = r.builtin ? (DEFAULT_FUNCTIONS[r.name] || []).includes('see_store_stock') : (p.functions || []).includes('see_stock_value');
      if (give) db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify({ ...p, functions: [...new Set([...(p.functions || []), 'see_store_stock'])] }), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_store_stock_v1', '\"1\"')").run();
  }
  // Project Planner (once): whoever sees projects gets their schedule; the GM and Technical Manager approve baselines.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_planner_v1'").get()) {
    for (const r of db.prepare('SELECT name, perms FROM roles').all()) {
      const p = parse(r.perms);
      p.modules ||= {};
      const proj = r.name === 'manager' ? 'full' : p.modules.projects;
      if (proj && proj !== 'none') for (const m of ['schedule_activities', 'schedule_baselines']) if (!p.modules[m] || p.modules[m] === 'none') p.modules[m] = ['edit', 'full'].includes(proj) ? proj : 'view';
      if (['manager', 'technical'].includes(r.name)) p.functions = [...new Set([...(p.functions || []), 'schedule_baseline'])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_planner_v1', '\"1\"')").run();
  }
  // Selectable screens + stock value (once): roles keep the Order Journey / News / Task board they had; the stock value (prices, rates,
  // values) stays with Accounts, Purchase, Store and the heads, and can be switched per role on Roles & Permissions.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'roles_screens_value_v1'").get()) {
    const eff = loadRoles();
    for (const r of db.prepare('SELECT name, perms FROM roles').all()) {
      if (r.name === 'admin') continue;
      const p = parse(r.perms), mods = eff[r.name]?.modules || {}, add = [];
      const worker = WORKER_ROLES.includes(r.name);
      if (['enquiries', 'sales_orders', 'projects'].some(m => mods[m] && mods[m] !== 'none')) add.push('screen_journey');
      if (!worker) add.push('screen_news', 'screen_taskboard');
      if (['manager', 'md', 'finance_head', 'accounts', 'purchase_head', 'purchase', 'store', 'technical', 'chief_engineer', 'planning'].includes(r.name)) add.push('see_stock_value');
      p.functions = [...new Set([...(p.functions || []), ...add])];
      db.prepare('UPDATE roles SET perms = ? WHERE name = ?').run(JSON.stringify(p), r.name);
    }
    db.prepare("INSERT INTO settings (key, value) VALUES ('roles_screens_value_v1', '\"1\"')").run();
  }
  loadRoles();
}

export const roleExists = name => !!db.prepare('SELECT 1 FROM roles WHERE name = ?').get(name);

export function listRoles() {
  const counts = Object.fromEntries(db.prepare('SELECT role, COUNT(*) n FROM users WHERE active = 1 GROUP BY role').all().map(r => [r.role, r.n]));
  const perms = loadRoles();
  return db.prepare('SELECT name, label, description, builtin FROM roles ORDER BY builtin DESC, label').all()
    .map(r => ({ ...r, builtin: !!r.builtin, users: counts[r.name] || 0, perms: r.name === 'admin' ? null : perms[r.name] }));
}

export function saveRole(name, body, user) {
  const label = String(body?.label || '').trim();
  if (!label) throw new HttpError(400, 'Give the role a name');
  const description = String(body?.description || '').trim() || null;
  const perms = cleanPerms(body?.perms);
  if (name) {
    if (!roleExists(name)) throw new HttpError(404, 'Role not found');
    if (name === 'admin') { db.prepare('UPDATE roles SET label = ?, description = ? WHERE name = ?').run(label, description, name); }
    else db.prepare("UPDATE roles SET label = ?, description = ?, perms = ?, updated_at = datetime('now','localtime') WHERE name = ?").run(label, description, JSON.stringify(perms), name);
    audit(user.name, 'roles', null, 'update', name);
  } else {
    let slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'role';
    for (let i = 2; roleExists(slug); i++) slug = `${slug.replace(/_\d+$/, '')}_${i}`;
    db.prepare('INSERT INTO roles (name, label, description, perms, builtin) VALUES (?, ?, ?, ?, 0)').run(slug, label, description, JSON.stringify(perms));
    audit(user.name, 'roles', null, 'create', slug);
    name = slug;
  }
  loadRoles();
  return listRoles().find(r => r.name === name);
}

export function deleteRole(name, user) {
  if (name === 'admin') throw new HttpError(400, 'The Administrator role cannot be deleted');
  const n = db.prepare('SELECT COUNT(*) n FROM users WHERE role = ?').get(name).n;
  if (n) throw new HttpError(409, `${n} user(s) still have this role. Give them another role first.`);
  db.prepare('DELETE FROM roles WHERE name = ?').run(name);
  audit(user.name, 'roles', null, 'delete', name);
  loadRoles();
}

// ---------------------------------------------------------------- attachments (work orders, drawings, CAD, PDFs …)
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const safeName = s => String(s || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 150);

export function listAttachments(entity, recordId) {
  return db.prepare('SELECT id, filename, mime, size, note, uploaded_by, at FROM attachments WHERE entity = ? AND record_id = ? ORDER BY id DESC').all(entity, Number(recordId));
}

export function saveAttachment(entity, recordId, { filename, mime, note }, buf, user) {
  const journey = /^journey:[a-z0-9]+$/.test(entity); // a step of an order journey (checked in server/journey.js)
  if (!journey && !ENTITIES[entity]) throw new HttpError(404, 'Unknown module');
  if (!db.prepare(`SELECT 1 FROM ${journey ? 'journeys' : entity} WHERE id = ?`).get(Number(recordId))) throw new HttpError(404, 'Record not found');
  if (!buf?.length) throw new HttpError(400, 'The file is empty');
  const name = safeName(filename);
  const folder = journey ? 'journey' : entity;
  const dir = path.join(UPLOAD_DIR, folder);
  fs.mkdirSync(dir, { recursive: true });
  const stored = path.join(folder, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}`);
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), buf);
  const id = Number(db.prepare('INSERT INTO attachments (entity, record_id, filename, mime, size, stored, note, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(entity, Number(recordId), name, mime || 'application/octet-stream', buf.length, stored, note || null, user.name).lastInsertRowid);
  dropDrawingCache(id); // a number freed by a deleted file can come back: never show that file's 3D for this one
  audit(user.name, entity, Number(recordId), 'attach', name);
  return { id, filename: name, size: buf.length };
}

export function attachmentFile(id) {
  const a = db.prepare('SELECT * FROM attachments WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'File not found');
  const full = path.join(UPLOAD_DIR, a.stored);
  if (!full.startsWith(UPLOAD_DIR) || !fs.existsSync(full)) throw new HttpError(404, 'The file is missing from the server');
  return { ...a, full };
}

// The 3D of a CAD drawing and the OT finishes chosen on it are kept by the file's number (server/plans.js).
const dropDrawingCache = id => { for (const f of [`${Number(id)}.json`, `${Number(id)}.finishes.json`]) fs.rmSync(path.join(UPLOAD_DIR, 'plans', f), { force: true }); };

// Files of a record that was deleted.
export function removeAttachmentsOf(entity, recordId) {
  for (const a of db.prepare('SELECT id, stored FROM attachments WHERE entity = ? AND record_id = ?').all(entity, Number(recordId))) {
    fs.rmSync(path.join(UPLOAD_DIR, a.stored), { force: true });
    db.prepare('DELETE FROM attachments WHERE id = ?').run(a.id);
    dropDrawingCache(a.id);
  }
}

export function deleteAttachment(id, user, canDeleteAny) {
  const a = attachmentFile(id);
  if (a.uploaded_by !== user.name && !canDeleteAny) throw new HttpError(403, 'Only the person who uploaded it (or a manager) can remove this file');
  fs.rmSync(a.full, { force: true });
  db.prepare('DELETE FROM attachments WHERE id = ?').run(a.id);
  dropDrawingCache(a.id);
  audit(user.name, a.entity, a.record_id, 'remove file', a.filename);
}
