// Every print fits A4. Just before printing each page is measured at the size of the paper: what is too wide is made
// smaller, and a page that runs a little over is made slightly smaller so that it takes one sheet less. A long document
// keeps its size and goes on over several sheets. A screen that has no print of its own is copied to the paper.
import { h, fmtDate } from './ui.js';

const MM = 96 / 25.4;
const PORTRAIT = [186, 273], LANDSCAPE = [277, 190]; // inside the margins of @page in app.css
const BREAK = 60; // px lost at the end of a sheet, where a table row does not fit any more

const sheets = (height, full) => (height <= full - 2 ? 1 : 1 + Math.ceil((height - full + BREAK) / (full - BREAK)));

function fitPage(p) {
  const [w, t] = (p.matches('.landscape, .gantt') ? LANDSCAPE : PORTRAIT).map(x => x * MM);
  // the page as it is laid out when it is printed at this size
  const at = z => { p.style.width = `${w / z}px`; return { wide: p.scrollWidth > Math.ceil(w / z) + 1, n: sheets(p.offsetHeight, t / z) }; };
  p.style.zoom = '';
  let z = 1, now = at(1);
  while (now.wide && z > 0.35) { z -= 0.02; now = at(z); }
  if (now.n > 1) {
    const least = now.n === 2 ? 0.8 : 0.9;
    for (let s = z - 0.02; s >= least; s -= 0.02) if (at(s).n < now.n) { z = s; break; }
  }
  p.style.width = '';
  return z;
}

export function fitA4(root) {
  root.classList.add('measure');
  const pages = [...root.querySelectorAll('.doc .page')];
  const zooms = pages.map(p => {
    const z = fitPage(p);
    if (z > 0.85 || !p.matches('.screen-copy')) return z;
    p.classList.add('landscape'); // a wide table of a screen: the paper is turned
    return fitPage(p);
  });
  root.classList.remove('measure');
  pages.forEach((p, i) => { p.style.zoom = zooms[i] < 0.999 ? zooms[i].toFixed(2) : ''; });
}

// The open screen without its buttons; what is chosen or typed in a box is printed as text.
function screenCopy(view) {
  const copy = view.cloneNode(true);
  const from = view.querySelectorAll('input, select, textarea, canvas'), to = copy.querySelectorAll('input, select, textarea, canvas');
  from.forEach((x, i) => {
    let text = x.value;
    if (x.tagName === 'CANVAS') { try { to[i].replaceWith(h('img', { src: x.toDataURL(), style: { maxWidth: '100%' } })); } catch { to[i].remove(); } return; }
    if (x.tagName === 'SELECT') text = x.selectedOptions[0]?.textContent || '';
    else if (x.type === 'checkbox' || x.type === 'radio') text = x.checked ? '☑' : '☐';
    else if (x.type === 'date') text = x.value ? fmtDate(x.value) : '';
    else if (['password', 'file', 'hidden', 'button', 'submit'].includes(x.type)) text = '';
    to[i].replaceWith(h('span', { style: { whiteSpace: 'pre-wrap' } }, text));
  });
  copy.querySelectorAll('.btn, .icon-btn, .tabs, .first-hint, script').forEach(x => x.remove());
  return h('div.doc', h('div.page.screen-copy', ...copy.childNodes));
}

export function setupPrint() {
  const root = document.getElementById('print-root'), app = document.getElementById('app');
  let copied = false;
  window.addEventListener('beforeprint', () => {
    if (root.classList.contains('hidden') && !app.classList.contains('hidden')) {
      root.replaceChildren(screenCopy(document.getElementById('view')));
      root.classList.remove('hidden');
      copied = true;
    }
    fitA4(root);
  });
  window.addEventListener('afterprint', () => {
    if (!copied) return;
    copied = false;
    root.classList.add('hidden');
    root.replaceChildren();
  });
}
