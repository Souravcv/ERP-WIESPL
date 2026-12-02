// Air balancing against WIESPL's own sheet (the OT 1 example, plenum 6 × 8 ft with a 1 × 1 lamp), and the PDF writer.
//   node tools/test-air-balance.mjs
import { balance, openingCalc, particleCalc, newRoom, opening, PLENUMS } from '../public/js/airbalance.js';
import { createPdf } from '../server/pdf.js';
let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 500)}`}`); }, near = (a, b, t = 0.01) => Math.abs(a - b) <= t;

const V = [[77, 109, 68, 86, 72], [72, 59, 68, 40, 50], [54, 77, 54, 77, 54], [63, 45, 59, 54, 45], [63, 91, 82, 100, 77], [72, 40, 82, 54, 50], [95, 77, 95, 82, 77], [95, 91, 104, 82, 86]], CFM = [824.541, 578.3795, 632.415, 532.3493, 826.5424, 596.3913, 298.4517, 320.8707];
const R = [[233, 233, 237, 293, 314], [203, 198, 246, 286, 263], [314, 237, 254, 220, 385], [168, 194, 280, 263, 254]];
const q = { ...newRoom('OT 1', '4000'), plenum: '6 ft × 8 ft, 1 × 1 lamp', supply: PLENUMS['6 ft × 8 ft, 1 × 1 lamp'].map((s, i) => ({ ...opening(...s), v: V[i].map(String) })), ret: R.map(v => ({ ...opening(450, 450), v })) };
let b = balance(q);
ok('CFM of every HEPA as on the sheet', b.supply.rows.every((y, i) => near(y.cfm, CFM[i])), b.supply.rows);
ok('total supply 4609.94, return 2212.39, difference 2397.55', near(b.supply.cfm, 4609.941) && near(b.ret.cfm, 2212.388) && near(b.extra, 2397.553), [b.supply.cfm, b.ret.cfm]);
const c = name => b.checks.find(y => y.name === name);
ok('supply 15% over the design: look', c('Supply air').state === 'look' && /\+15%/.test(c('Supply air').value), c('Supply air'));
ok('half of the air missing in the return: look', c('Supply against return').state === 'look' && /leakage/.test(c('Supply against return').note), c('Supply against return'));
ok('uneven filters are named', c('Evenness of the HEPA filters').state === 'look' && /HEPA 4: 53 FPM/.test(c('Evenness of the HEPA filters').note), c('Evenness of the HEPA filters'));
ok('no room size: air changes are asked, not guessed', c('Air changes').state === 'none' && /room size/.test(c('Air changes').note));
b = balance({ ...q, len: 20, wid: 20, hgt: '10', temp: '21', rh: 55, pa: 12 });
ok('air changes = CFM × 60 ÷ volume', b.ach === 69.1 && c('Air changes').state === 'ok', b.ach);
ok('temperature, humidity, pressure in the limits', ['Temperature', 'Humidity', 'Room pressure'].every(k => c(k).state === 'ok'));
b = balance({ ...q, len: 40, wid: 40, hgt: 10, design: 4600, temp: 26, rh: 65, pa: 1 });
ok('outside the limits', b.ach === 17.3 && ['Air changes', 'Temperature', 'Humidity', 'Room pressure'].every(k => c(k).state === 'bad') && c('Supply air').state === 'ok' && b.result === 'Needs correction', b.checks);
b = balance({ ...q, ret: R.map(v => ({ ...opening(900, 900), v })) });
ok('more return than supply', b.extra < 0 && c('Supply against return').state === 'bad');
const fresh = cfm => [{ ...opening(304.8, 304.8), v: [cfm, cfm, cfm, cfm, cfm] }];
b = balance({ ...q, fresh: fresh(2400) }); ok('supply − return = fresh air: balanced', c('Supply against return').state === 'ok', c('Supply against return'));
b = balance({ ...q, fresh: fresh(400) }); ok('fresh air does not explain the difference', c('Supply against return').state === 'look' && /do not agree/.test(c('Supply against return').note));
ok('m/s = 196.85 FPM', near(openingCalc({ l: 304.8, w: 304.8, v: [0.5, 0.5, 0.5, 0.5, 0.5] }, 'm/s').avg, 98.4, 0.05));
ok('a missing reading is not zero', openingCalc({ l: 304.8, w: 304.8, v: [80, '', 100, '', ''] }).avg === 90 && balance({ ...q, supply: [{ ...opening(610, 610), v: [80, '', 100, '', ''] }] }).missing === 1);
ok('nothing measured', balance(newRoom('x')).result === 'Not measured');

ok('particles: class 5', (p => p.got === 5 && p.ok)(particleCalc({ unit: 'm³', spots: [{ a: 3520, b: 29 }, { a: 100, b: 0 }] }, 5)));
ok('particles: one place over the limit', (p => p.got === 6 && p.ok === false)(particleCalc({ unit: 'm³', spots: [{ a: 100, b: 0 }, { a: 3521, b: 0 }] }, 5)));
ok('particles per cubic foot: 100 = class 5 (Class 100)', (p => p.got === 6 && near(p.a, 3531.47))(particleCalc({ unit: 'ft³', spots: [{ a: 100 }] }, 6)) && particleCalc({ unit: 'ft³', spots: [{ a: 99 }] }, 5).ok);
ok('places needed for the floor (400 ft² = 37.2 m² → 10)', particleCalc({ spots: [{ a: 1 }] }, 6, 400).need === 10);
ok('too many particles', particleCalc({ spots: [{ a: 4e6 }] }, 8).got === null);

// ------------------------------------------------ PDF: read back with pdf.js
const d = createPdf({ title: 'Test (1)', foot: () => 'WIESPL' });
d.page(); d.head('Heading'); d.text('Temp 21 °C ± 2, 5 µm, ₹ 100 – “ok” (a\\b) हवा'); d.pairs([['Hospital', 'Alpha'], ['Empty', '']]);
d.table([{ t: 'A', w: 1 }, { t: 'B', w: 1, align: 'right' }], Array.from({ length: 90 }, (_, i) => [`row ${i}`, i]));
const file = d.end(), { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs'), p = await getDocument({ data: new Uint8Array(file), verbosity: 0 }).promise, txt = [];
for (let i = 1; i <= p.numPages; i++) txt.push((await (await p.getPage(i)).getTextContent()).items.map(z => z.str).join('|'));
ok('the PDF opens, on more pages, with the table heading again', p.numPages >= 2 && txt.slice(1).every(t => /^A\|/.test(t)) && /row 89/.test(txt.join()), [p.numPages, txt[1]?.slice(0, 80)]);
ok('signs and brackets', /Temp 21 °C ± 2, 5 [µμ]m, Rs  ?100 – “ok” \(a\\b\)/.test(txt[0].replace(/\|+/g, '')), txt[0].slice(0, 200));
ok('letters it cannot write are told', d.lost === true);
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
