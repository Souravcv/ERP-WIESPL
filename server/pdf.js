// A small PDF writer (A4, Helvetica, lines, tables, JPEG / PNG pictures), so the CRM can make a PDF file itself to email or
// share, without a browser and without another package. Text is Latin only: other letters are left out (see `lost`).
import zlib from 'node:zlib';

const W = { // Helvetica and Helvetica-Bold widths for the letters 32–126
  n: '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584',
  b: '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584',
};
const WIDTH = { n: W.n.split(' ').map(Number), b: W.b.split(' ').map(Number) };
const CODE = { '–': 0x96, '—': 0x97, '•': 0x95, '’': 0x92, '‘': 0x91, '“': 0x93, '”': 0x94, '…': 0x85, '™': 0x99, '€': 0x80 }, SAME = { '₹': 'Rs ', '−': '-', '≥': '>=', '≤': '<=', 'μ': 'µ', '✓': 'Yes', '\t': ' ', ' ': ' ', '​': '' };

export function createPdf({ title = '', foot = () => '' } = {}) {
  const PW = 595, PH = 842, M = 34, objs = [null], pages = [], images = [];
  const put = s => { objs.push(Buffer.isBuffer(s) ? s : Buffer.from(s, 'latin1')); return objs.length - 1; };
  const doc = { M, w: PW - 2 * M, y: M, lost: false };
  let page;
  const bytes = t => { let o = ''; for (const c of String(t ?? '')) { const s = SAME[c] ?? c; for (const d of s) { const k = d.codePointAt(0); if (k >= 32 && k < 127) o += d; else if (k >= 160 && k < 256) o += String.fromCharCode(k); else if (CODE[d]) o += String.fromCharCode(CODE[d]); else if (k > 31) doc.lost = true; } } return o; };
  const wide = (s, f, size) => { let w = 0; for (let i = 0; i < s.length; i++) { const k = s.charCodeAt(i); w += k < 127 ? WIDTH[f][k - 32] : 556; } return w * size / 1000; };
  const op = s => { page.ops.push(s); };
  const col = c => c.match(/\w\w/g).map(v => (parseInt(v, 16) / 255).toFixed(3)).join(' ');
  const Y = y => (PH - y).toFixed(2);
  doc.page = () => { page = { ops: [], imgs: new Set() }; pages.push(page); doc.y = M; doc.onPage?.(); };
  doc.space = h => { if (doc.y + h > PH - M - 18) doc.page(); };
  doc.rect = (x, y, w, h, { fill, line = null, lw = 0.5 } = {}) => { if (fill) op(`${col(fill)} rg ${x.toFixed(2)} ${Y(y + h)} ${w.toFixed(2)} ${h.toFixed(2)} re f`); if (line) op(`${col(line)} RG ${lw} w ${x.toFixed(2)} ${Y(y + h)} ${w.toFixed(2)} ${h.toFixed(2)} re S`); };
  doc.line = (x1, y1, x2, y2, c = 'c3ccd9', lw = 0.5) => op(`${col(c)} RG ${lw} w ${x1.toFixed(2)} ${Y(y1)} m ${x2.toFixed(2)} ${Y(y2)} l S`);
  doc.wrap = (t, w, { size = 9, bold = false } = {}) => {
    const f = bold ? 'b' : 'n', out = [];
    for (const para of String(t ?? '').replace(/\r/g, '').split('\n')) {
      let line = '';
      for (let word of bytes(para).split(/ +/)) {
        while (wide(word, f, size) > w) { let i = word.length; while (i > 1 && wide(word.slice(0, i), f, size) > w) i--; if (line) { out.push(line); line = ''; } out.push(word.slice(0, i)); word = word.slice(i); }
        const next = line ? `${line} ${word}` : word;
        if (wide(next, f, size) > w) { out.push(line); line = word; } else line = next;
      }
      out.push(line);
    }
    return out;
  };
  // ready lines (from wrap) at a place
  doc.lines = (ls, x, y, { size = 9, bold = false, color = '15202f', align = 'left', w = 0 } = {}) => {
    const f = bold ? 'b' : 'n';
    ls.forEach((s, i) => { if (!s) return; const dx = align === 'right' ? w - wide(s, f, size) : align === 'center' ? (w - wide(s, f, size)) / 2 : 0; op(`BT ${col(color)} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${(x + dx).toFixed(2)} ${Y(y + size * 0.95 + i * size * 1.25)} Td (${s.replace(/[\\()]/g, '\\$&')}) Tj ET`); });
    return ls.length * size * 1.25;
  };
  doc.text = (t, { x = M, w = doc.w, gap = 4, ...o } = {}) => { for (const s of doc.wrap(t, w, o)) { doc.space((o.size || 9) * 1.25); doc.y += doc.lines([s], x, doc.y, { ...o, w }); } doc.y += gap; };
  doc.head = t => { doc.space(60); doc.y += 4; doc.rect(M, doc.y, doc.w, 17, { fill: 'e8eef8' }); doc.lines(doc.wrap(t, doc.w - 12, { size: 10.5, bold: true }).slice(0, 1), M + 6, doc.y + 2.5, { size: 10.5, bold: true, color: '1f4e9a' }); doc.y += 22; };
  // pairs of label and value in two columns
  doc.pairs = (list, cols = 2) => {
    const rows = list.filter(p => p[1] !== '' && p[1] != null), cw = doc.w / cols, lw = 92;
    for (let i = 0; i < rows.length; i += cols) {
      const part = rows.slice(i, i + cols).map(([k, v]) => [doc.wrap(k, lw - 4, { size: 8.5 }), doc.wrap(v, cw - lw - 8, { size: 9, bold: true })]), hgt = Math.max(...part.flat().map(l => l.length)) * 11.25 + 3;
      doc.space(hgt);
      part.forEach(([k, v], j) => { doc.lines(k, M + j * cw, doc.y, { size: 8.5, color: '5b6b80' }); doc.lines(v, M + j * cw + lw, doc.y, { size: 9, bold: true }); });
      doc.y += hgt;
    }
    doc.y += 3;
  };
  // cols: [{ t: heading, w: share, align }]; rows: arrays of text or { t, bold, color, fill }
  doc.table = (cols, rows, { size = 8 } = {}) => {
    const sum = cols.reduce((s, c) => s + c.w, 0), cw = cols.map(c => c.w / sum * doc.w), pad = 3;
    const draw = (given, head) => {
      const cells = given.map(c => (c && typeof c === 'object' ? c : { t: c ?? '' }));
      const L = cells.map((c, i) => doc.wrap(c.t, cw[i] - 2 * pad, { size, bold: head || !!c.bold })), hgt = Math.max(1, ...L.map(l => l.length)) * size * 1.25 + 4;
      if (!head && doc.y + hgt > PH - M - 18) { doc.page(); draw(cols.map(c => c.t), true); }
      let x = M;
      cells.forEach((c, i) => { doc.rect(x, doc.y, cw[i], hgt, { fill: head ? 'eef1f5' : c.fill, line: 'c3ccd9' }); doc.lines(L[i], x + pad, doc.y + 1.5, { size, bold: head || !!c.bold, color: c.color || '15202f', align: head && cols[i].align === 'right' ? 'right' : cols[i].align || 'left', w: cw[i] - 2 * pad }); x += cw[i]; });
      doc.y += hgt;
    };
    if (doc.y + size * 5 > PH - M - 18) doc.page();
    draw(cols.map(c => c.t), true);
    for (const r of rows) draw(r);
    doc.y += 6;
  };
  doc.image = (buf, x, y, mw, mh) => {
    const im = picture(buf);
    if (!im) return 0;
    let i = images.findIndex(z => z.buf === buf);
    if (i < 0) { images.push({ buf, ...im }); i = images.length - 1; }
    const k = Math.min(mw / im.w, mh / im.h), w = im.w * k, hh = im.h * k;
    page.imgs.add(i);
    op(`q ${w.toFixed(2)} 0 0 ${hh.toFixed(2)} ${x.toFixed(2)} ${Y(y + hh)} cm /I${i} Do Q`);
    return hh;
  };
  doc.end = () => {
    pages.forEach((p, i) => { page = p; doc.line(M, PH - M - 8, PW - M, PH - M - 8); doc.lines(doc.wrap(foot(), doc.w - 70, { size: 7.5 }).slice(0, 1), M, PH - M - 4, { size: 7.5, color: '5b6b80' }); doc.lines([`Page ${i + 1} of ${pages.length}`], PW - M - 60, PH - M - 4, { size: 7.5, color: '5b6b80', align: 'right', w: 60 }); });
    const f1 = put('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), f2 = put('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const stream = (dict, data) => put(Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]));
    const im = images.map(z => stream(`/Type /XObject /Subtype /Image /Width ${z.w} /Height ${z.h} /ColorSpace /${z.gray ? 'DeviceGray' : z.cmyk ? 'DeviceCMYK' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /${z.filter}`, z.data));
    const root = objs.length; objs.push(null);
    const kids = pages.map(p => {
      const c = stream('/Filter /FlateDecode', zlib.deflateSync(Buffer.from(p.ops.join('\n'), 'latin1')));
      return put(`<< /Type /Page /Parent ${root} 0 R /MediaBox [0 0 ${PW} ${PH}] /Contents ${c} 0 R /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << ${[...p.imgs].map(i => `/I${i} ${im[i]} 0 R`).join(' ')} >> >> >>`);
    });
    objs[root] = Buffer.from(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] >>`, 'latin1');
    const cat = put(`<< /Type /Catalog /Pages ${root} 0 R >>`), info = put(`<< /Title (${bytes(title).replace(/[\\()]/g, '\\$&')}) /Producer (WIESPL CRM) >>`);
    const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')], at = [0];
    let pos = parts[0].length;
    for (let i = 1; i < objs.length; i++) { const b = Buffer.concat([Buffer.from(`${i} 0 obj\n`, 'latin1'), objs[i], Buffer.from('\nendobj\n', 'latin1')]); at[i] = pos; pos += b.length; parts.push(b); }
    parts.push(Buffer.from(`xref\n0 ${objs.length}\n0000000000 65535 f \n${at.slice(1).map(a => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${pos}\n%%EOF\n`, 'latin1'));
    return Buffer.concat(parts);
  };
  return doc;
}

// JPEG as it is; PNG (8 bit, not interlaced) on white. Anything else: null.
function picture(b) {
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5), gray: b[i + 9] === 1, cmyk: b[i + 9] === 4, data: b, filter: 'DCTDecode' };
      if (m === 0xff || m === 0x01 || (m >= 0xd0 && m <= 0xd9)) { i += m === 0xff ? 1 : 2; continue; }
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length < 33 || b.readUInt32BE(0) !== 0x89504e47 || b[24] !== 8 || b[28] !== 0) return null;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[b[25]], z = [];
  if (!ch || w * h > 2e7) return null;
  for (let i = 8; i + 8 < b.length;) { const len = b.readUInt32BE(i); if (b.toString('latin1', i + 4, i + 8) === 'IDAT') z.push(b.subarray(i + 8, i + 8 + len)); i += 12 + len; }
  let raw; try { raw = zlib.inflateSync(Buffer.concat(z)); } catch { return null; }
  const row = w * ch, px = Buffer.alloc(row * h), out = Buffer.alloc(w * h * 3);
  if (raw.length < (row + 1) * h) return null;
  for (let y = 0; y < h; y++) for (let i = 0, f = raw[y * (row + 1)]; i < row; i++) {
    const a = i >= ch ? px[y * row + i - ch] : 0, up = y ? px[(y - 1) * row + i] : 0, c = y && i >= ch ? px[(y - 1) * row + i - ch] : 0, p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
    px[y * row + i] = raw[y * (row + 1) + 1 + i] + (f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : f === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? up : c) : 0);
  }
  for (let i = 0; i < w * h; i++) { const s = i * ch, al = ch === 4 ? px[s + 3] : ch === 2 ? px[s + 1] : 255; for (let k = 0; k < 3; k++) out[i * 3 + k] = Math.round((px[s + (ch > 2 ? k : 0)] * al + 255 * (255 - al)) / 255); }
  return { w, h, data: zlib.deflateSync(out), filter: 'FlateDecode' };
}
