// A material specification as printed. The text is typed, or pasted from a vendor's quotation with rows of spaces and
// broken lines: spaces are closed up, a line broken in the middle is joined again, and "Model : X" lines become pairs
// so that the print can set them in two columns. The saved text itself is not changed.
const PAIR = /^([A-Za-z][^:]{0,27}?)\s*:(?!\/\/)(?:-(?!\d))?\s*(\S.*)$/;

// → lines: { text } or { label, value }
export function specLines(spec) {
  const out = [];
  for (const raw of String(spec || '').replace(/\r/g, '').split('\n')) {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const prev = out.at(-1);
    // the rest of the line above: indented, and starting with a small letter or a bracket
    if (prev && /^\s/.test(raw) && /^[a-z(]/.test(text) && !PAIR.test(text)) {
      if (prev.label) prev.value += ` ${text}`; else prev.text += ` ${text}`;
      continue;
    }
    const m = text.match(PAIR);
    out.push(m ? { label: m[1].trim(), value: m[2] } : { text });
  }
  return out;
}

// A little space is printed above the size (gap), also when it follows a list of pairs.
const SIZE = /^sizes?(?![a-z])/i;
// → blocks: { text, gap } for a plain line, { pairs: [[label, value] …] } for two or more pairs in a row
export function specBlocks(spec) {
  const out = [];
  for (const l of specLines(spec)) {
    if (!l.label) out.push({ text: l.text });
    else if (SIZE.test(l.label)) out.push({ text: `${l.label}: ${l.value}` });
    else if (out.at(-1)?.pairs) out.at(-1).pairs.push([l.label, l.value]);
    else out.push({ pairs: [[l.label, l.value]] });
  }
  return out.map(b => (b.pairs?.length === 1 ? { text: `${b.pairs[0][0]}: ${b.pairs[0][1]}` } : b))
    .map((b, i, all) => (i && SIZE.test(b.text || '') && !SIZE.test(all[i - 1].text || '') ? { ...b, gap: true } : b));
}

// Item code and HSN of a PO line. Many POs have the HSN typed (or imported) in the item code: it is printed under HSN.
export function poCodes(l) {
  const code = String(l.vendor_code || '').trim(), hsn = String(l.hsn || '').trim();
  return !hsn && /^\d{4}(\d{2}){0,2}$/.test(code) ? { code: '', hsn: code } : { code, hsn };
}
