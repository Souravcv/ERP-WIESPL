// Import of the client list and the complaint register, with made-up rows, on its own new, empty database.
//   node tools/test-client-import.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-clients-'));
process.env.WIESPL_DATA_DIR = DIR;
const { db, migrate } = await import('../server/db.js');
migrate();
const { preview, commit, templateFile } = await import('../server/importer.js');
let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 400)}`}`); };
const user = { name: 'Test', role: 'admin' };
const book = async sheets => { const wb = new ExcelJS.Workbook(); for (const [n, rows] of Object.entries(sheets)) wb.addWorksheet(n).addRows(rows); return Buffer.from(await wb.xlsx.writeBuffer()); };
const load = async (kind, buf, opts = {}) => { const p = await preview(kind, buf, user); return { p, r: commit(p.token, opts.mode || 'update', user, opts) }; };
const one = (sql, ...a) => db.prepare(sql).get(...a);

const CL = [['CLIENT LIST'], ['Sr.No', 'Hospital Name ', 'Dr. Name', '', 'City', 'State', 'System Detail', 'System Qty', 'System Status'],
  [1, 'Alpha Eye Hospital', 'Dr. Rao', '9800000001\n9800000002', 'Durgapur', 'West Bengal', 'MOT', 3, 'NA'], [2, 'Alpha Eye Hospital', 'Dr. Rao', '', 'Palta', 'West Bengal', 'MOT', 4, 'AMC'],
  [3, 'Beta Hospital', 'Dr. Kulkarni', '9800000003', 'Pune', 'Maharashtra', 'MOT', 1, 'AMC'], [4, 'Beta  Hospital ', '', '', 'Pune ', 'Maharashtra', 'ICU', 2, 'WARRANTY'],
  [5, 'Bhopal Facture Hospital', '', '', 'Bhopal', 'Madhya Pradesh', 'MOT', 1, 'Paid'], [6, 'Gamma Fracture Hospital', '', '', 'Bhopal', 'Madhya Pradesh', 'MOT', 1, 'NA'],
  [7, 'Delta Hospital', '', '', 'Jodhpur', 'Rajsthan', 'MOT', 1, 'INPROCESS'], [8, 'Omega Hospital', '', '', 'Hyderabad', 'Andhra Pradesh', 'MOT', 1, 'NA'], ['', '', '', '', '', 'TOTAL QTY', '', 16, '']];
const list = await book({ Clients: CL });
let { p, r } = await load('customers', list);
ok('clients: the same hospital written twice is one', r.created === 7, r);
ok('a name in two cities gets its city', one("SELECT COUNT(*) n FROM customers WHERE name IN ('Alpha Eye Hospital, Durgapur', 'Alpha Eye Hospital, Palta')").n === 2);
const beta = one("SELECT * FROM customers WHERE name = 'Beta Hospital'");
ok('systems added together', beta.systems === 'MOT × 1 (AMC); ICU × 2 (Warranty)' && beta.system_qty === 3 && beta.service_status === 'Warranty', beta);
ok('phones under the heading-less column', one("SELECT phone FROM customers WHERE place = 'Durgapur'").phone === '9800000001 / 9800000002');
ok('states corrected and told', one("SELECT state FROM customers WHERE name = 'Delta Hospital'").state === 'Rajasthan' && one("SELECT state FROM customers WHERE name = 'Omega Hospital'").state === 'Telangana' && p.notes.length === 3, p.notes);
db.prepare("UPDATE customers SET phone = '111', contact_person = NULL WHERE id = ?").run(beta.id);
({ r } = await load('customers', list));
const b2 = one('SELECT * FROM customers WHERE id = ?', beta.id);
ok('again: nothing new, only blanks filled', r.created === 0 && r.updated === 1 && b2.phone === '111' && b2.contact_person === 'Dr. Kulkarni', { r, b2 });

const H = ['Sr. No.', 'Date of Complaint', 'Mode Of Complaint', 'Customer Name', 'Address', 'Contact Person', 'Contact No', 'Instrument Name', 'Complaint Status', 'Problem', 'Assigned person', 'Solution', 'Date of complition', 'Remark'];
const Y25 = [['COMPLAINT REGISTER 2025-2026'], H,
  [1, '3.06.2025', 'Telephonic', 'Alpha Hospital', 'Durgapore', 'Ravi', '9800000009', 'ODU', 'Closed', 'Cooling issue', 'Ritesh', 'Gas filled', '5.06.2025', 'Completed'],
  [2, new Date(Date.UTC(2025, 5, 4)), 'Email', 'Bhopal fracture hospital', 'Bhopal', '', '', 'AHU', '1) Closed', 'Heater faulty', '', '', '4.06.2025 8.06.2025', 'Completed'],
  [3, '7.06.2024', '', 'Dr. Kulkarni', 'Hadapsar', '', '', 'PLC', '', 'PLC off', '', '', '', ''],
  [4, '', '', 'Unknown Clinic', 'Surat', '', '', '', 'Closed', 'Door', '', '', '', ''],
  [5, '9.06.2025', '', '', '', '', '', '', '', 'Clock', '', '', '', ''], [6, '', '', '', '', '', '', '', '', '', '', '', '', ''],
  [7, '9.06.2025', '', 'Delta Hospital', 'Jodhapur', '', '', '', '', 'VFD error', '', '', '', ''], [8, '9.06.2025', '', 'Delta Hospital', 'Jodhapur', '', '', '', '', 'VFD error', '', '', '', '']];
const Y26 = close => [H.map(x => (x === 'Customer Name' ? 'Customer Complaint 2026-27 Customer Name' : x)),
  [1, '26.05.206', 'Ritesh', 'Beta Hospital', 'Pune', '', '', 'ODU', close ? 'Closed' : '', 'Frosting', close ? 'Atish' : '', close ? 'Set point changed' : '', close ? '1.06.2026' : '', close ? 'Completed' : '']];
const reg = close => book({ 'Complaint Register_25-26': Y25, 'Complaint Register 26-27': Y26(close) });
({ p, r } = await load('complaints', await reg(false)));
const t = no => one('SELECT t.*, c.name client FROM service_tickets t LEFT JOIN customers c ON c.id = t.customer_id WHERE register_no = ?', no);
ok('complaints: six saved, two with a reason not to', r.created === 6 && r.errors === 2, r);
ok('linked by name and city, also misspelt', t('25-26/1').client === 'Alpha Eye Hospital, Durgapur' && t('25-26/2').client === 'Bhopal Facture Hospital' && t('25-26/7').client === 'Delta Hospital', [t('25-26/1'), t('25-26/2')]);
ok('linked by the doctor, area of the city', t('25-26/3').client === 'Beta Hospital', t('25-26/3'));
ok('a hospital not in the list is not linked', t('25-26/4').client === null);
ok('dates as typed, the last completion date', t('25-26/1').date === '2025-06-03' && t('25-26/1').closed_date === '2025-06-05' && t('25-26/2').closed_date === '2025-06-08', [t('25-26/1'), t('25-26/2')]);
ok('wrong and missing dates corrected, with a note', t('25-26/3').date === '2025-06-07' && t('25-26/4').date === '2025-06-07' && t('26-27/1').date === '2026-05-26' && p.notes.length === 3, p.notes);
ok('ticket numbers of their own year', /25-26/.test(t('25-26/1').ticket_no) && /26-27/.test(t('26-27/1').ticket_no));
ok('closed without a day: no closing date made up', t('25-26/4').status === 'Closed' && t('25-26/4').closed_date === null, t('25-26/4'));
ok('earlier years not closed: closed with a remark', t('25-26/3').status === 'Closed' && /Not marked closed/.test(t('25-26/3').remark));
ok('this year not closed: open', t('26-27/1').status === 'Open' && /Told by Ritesh/.test(t('26-27/1').remark));
({ r } = await load('complaints', await reg(false)));
ok('the same file again changes nothing', r.created === 0 && r.updated === 0, r);
({ r } = await load('complaints', await reg(true)));
ok('a newer copy closes it', r.created === 0 && r.updated === 1 && t('26-27/1').status === 'Closed' && t('26-27/1').closed_date === '2026-06-01', { r, t: t('26-27/1') });
({ r } = await load('complaints', await reg(false)));
ok('an older copy does not open it again', r.updated === 0 && t('26-27/1').status === 'Closed', r);
let e = ''; try { await preview('customers', await reg(false), user); } catch (x) { e = x.message; }
ok('the wrong file is told', /complaint register/.test(e), e);
for (const k of ['customers', 'complaints']) { let m = ''; try { await preview(k, Buffer.from(await templateFile(k)), user); } catch (x) { m = x.message; } ok(`the ${k} template is read, its example row is left out`, /no rows/.test(m), m); }
db.close();
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
