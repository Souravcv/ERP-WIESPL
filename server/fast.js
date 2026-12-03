// The CRM opens fast, also on mobile data (owner, 3 Dec 2026: "it takes time to open").
// - The program files (public/js, public/css) are read once at the start and sent compressed (about a quarter of the size).
// - index.html points to /v/<version>/js/… and /v/<version>/css/…: the phone keeps those files and does not ask again until
//   an update changes the version. The files import each other by relative paths, so all of them follow.
// - index.html names every file the start needs, so they load together and not one after another.
// - JSON answers are sent compressed too (a long list is ten times smaller).
// WIESPL_LIVE_FILES=1 switches the file part off (development: see a change in public/ without a restart).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const brotli = promisify(zlib.brotliCompress), gzip = promisify(zlib.gzip);
const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const accepts = (req, enc) => new RegExp(`\\b${enc}\\b`).test(req.headers['accept-encoding'] || '');

// Every file that `entry` loads by a fixed import, itself included.
export function startFiles(files, entry) {
  const seen = new Set(), todo = [entry];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f) || !files.has(f)) continue;
    seen.add(f);
    for (const m of files.get(f).body.toString('utf8').matchAll(/^\s*(?:import|export)\b[^'"();]*?\bfrom\s*['"](\.[^'"]+)['"]|^\s*import\s*['"](\.[^'"]+)['"]/gm)) todo.push(path.posix.join(path.posix.dirname(f), m[1] || m[2]));
  }
  return [...seen];
}

export function fastFiles(publicDir) {
  if (process.env.WIESPL_LIVE_FILES) return (req, res, next) => next();
  const files = new Map();
  const read = dir => {
    for (const e of fs.readdirSync(path.join(publicDir, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) read(rel);
      else if (TYPES[path.extname(e.name)]) files.set(rel, { body: fs.readFileSync(path.join(publicDir, rel)), type: TYPES[path.extname(e.name)] });
    }
  };
  read('js'); read('css');
  const hash = crypto.createHash('sha256');
  for (const [name, f] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(name).update(f.body);
  const version = hash.digest('hex').slice(0, 12);

  const packed = (f, enc) => (f[enc] ??= enc === 'br' ? brotli(f.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } }) : gzip(f.body));
  const start = startFiles(files, 'js/app.js');
  const index = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8')
    .replace('href="css/app.css"', `href="/v/${version}/css/app.css"`)
    .replace('src="js/app.js"', `src="/v/${version}/js/app.js"`)
    .replace('</head>', `${start.map(f => `  <link rel="modulepreload" href="/v/${version}/${f}">`).join('\n')}\n</head>`);
  const page = { body: Buffer.from(index), type: 'text/html; charset=utf-8' };
  // ready before the first person opens the CRM
  setTimeout(async () => { for (const n of ['css/app.css', ...start]) await packed(files.get(n), 'br'); }, 500).unref();

  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const m = req.path.match(/^\/v\/([^/]+)\/(.+)$/);
    const f = req.path === '/' || req.path === '/index.html' ? page : files.get(m ? m[2] : req.path.slice(1));
    if (!f) return next();
    try {
      const enc = accepts(req, 'br') ? 'br' : accepts(req, 'gzip') ? 'gzip' : null;
      const body = enc ? await packed(f, enc) : f.body;
      // A page still open from before an update asks with its old version: it gets today's file, but must not keep it.
      res.setHeader('Cache-Control', m?.[1] === version ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.setHeader('Content-Type', f.type);
      res.setHeader('Vary', 'Accept-Encoding');
      if (enc) res.setHeader('Content-Encoding', enc);
      res.send(body);
    } catch (e) { next(e); }
  };
}

// JSON over 1.4 KB compressed (gzip, quick level: a few ms for the longest lists).
export function packJson(req, res, next) {
  const send = res.send;
  res.send = function (body) {
    if (typeof body !== 'string' || body.length < 1400 || res.getHeader('Content-Encoding') || !accepts(req, 'gzip')) return send.call(this, body);
    if (!res.getHeader('Content-Type')) res.type('html');
    res.vary('Accept-Encoding');
    res.setHeader('Content-Encoding', 'gzip');
    return send.call(this, zlib.gzipSync(body, { level: 4 }));
  };
  next();
}
