// 📱 Phone notifications (Web Push): every in-app notification (reminders, approvals, new POs …) also goes to the phones
// where that person tapped "Turn on phone notifications", so it shows on the lock screen when the CRM is closed.
// iPhone: works from the home-screen app (Safari → Share → Add to Home Screen), iOS 16.4 or newer, https address only.
// Standard Web Push with node:crypto only (RFC 8291 aes128gcm + RFC 8292 VAPID); no extra package.
import crypto from 'node:crypto';
import { db, getSettings } from './db.js';
import { HttpError } from './crud.js';

export function migratePush() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1), public_key TEXT NOT NULL, private_jwk TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS push_subs (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL, auth TEXT NOT NULL, device TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), last_ok TEXT, fails INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS ix_push_subs_user ON push_subs(user_id);`);
}

const b64u = buf => Buffer.from(buf).toString('base64url');
const unb64u = s => Buffer.from(String(s), 'base64url');

// The server's own key pair, made once and kept in the database (so a restored backup keeps working phones).
function keys() {
  let k = db.prepare('SELECT public_key, private_jwk FROM push_keys WHERE id = 1').get();
  if (!k) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pub = b64u(publicKey.export({ type: 'spki', format: 'der' }).subarray(-65));
    db.prepare('INSERT OR IGNORE INTO push_keys (id, public_key, private_jwk) VALUES (1, ?, ?)').run(pub, JSON.stringify(privateKey.export({ format: 'jwk' })));
    k = db.prepare('SELECT public_key, private_jwk FROM push_keys WHERE id = 1').get();
  }
  return { pub: k.public_key, priv: crypto.createPrivateKey({ key: JSON.parse(k.private_jwk), format: 'jwk' }) };
}
export const publicKey = () => ({ key: keys().pub });

// A phone says "send my notifications here". The same phone used by someone else afterwards is moved to them.
export function subscribe(user, body = {}) {
  const { endpoint, keys: k = {} } = body.subscription || body;
  if (!/^https:\/\//.test(endpoint || '') || !k.p256dh || !k.auth) throw new HttpError(400, 'Not a valid phone subscription');
  if (unb64u(k.p256dh).length !== 65 || unb64u(k.auth).length !== 16) throw new HttpError(400, 'Not a valid phone subscription');
  const device = String(body.device || '').slice(0, 120) || null;
  db.prepare(`INSERT INTO push_subs (user_id, endpoint, p256dh, auth, device) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, fails = 0`)
    .run(user.id, endpoint, k.p256dh, k.auth, device);
  return { ok: true, phones: db.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id = ?').get(user.id).n };
}
export function unsubscribe(user, body = {}) {
  db.prepare('DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?').run(user.id, String(body.endpoint || ''));
  return { ok: true };
}
export const status = user => ({ phones: db.prepare('SELECT COUNT(*) n FROM push_subs WHERE user_id = ?').get(user.id).n });

// RFC 8291: encrypt the message for this one phone.
function encrypt(sub, payload) {
  const uaPublic = unb64u(sub.p256dh), authSecret = unb64u(sub.auth);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(), shared = ecdh.computeSecret(uaPublic);
  const hmac = (key, ...data) => { const h = crypto.createHmac('sha256', key); for (const d of data) h.update(d); return h.digest(); };
  const ikm = hmac(hmac(authSecret, shared), Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1]));
  const salt = crypto.randomBytes(16), prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

// RFC 8292: who is sending (signed with the server's key, valid 12 hours).
function vapid(endpoint) {
  const { pub, priv } = keys();
  const s = getSettings();
  const mail = String(s.email || '').trim();
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: /@/.test(mail) ? `mailto:${mail}` : 'https://www.wiespl.com' }));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: priv, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${pub}`;
}

async function sendOne(sub, msg) {
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST', signal: AbortSignal.timeout(15000), body: encrypt(sub, JSON.stringify(msg)),
      headers: { Authorization: vapid(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    });
    if (res.status === 404 || res.status === 410) db.prepare('DELETE FROM push_subs WHERE id = ?').run(sub.id); // the phone turned it off / app removed
    else if (res.ok) db.prepare("UPDATE push_subs SET last_ok = datetime('now','localtime'), fails = 0 WHERE id = ?").run(sub.id);
    else {
      db.prepare('UPDATE push_subs SET fails = fails + 1 WHERE id = ?').run(sub.id);
      db.prepare('DELETE FROM push_subs WHERE id = ? AND fails >= 20').run(sub.id);
      console.warn(`phone notification refused (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    }
    return res.ok;
  } catch (e) { console.warn('phone notification failed:', e.message); return false; } // no internet for a moment: the bell still has it
}

// Send to all of this person's phones. Never throws: the notification is already saved for the bell.
export function sendTo(userId, { title, body = '', link = '', tag = '' }) {
  let subs = [];
  try { subs = db.prepare('SELECT * FROM push_subs WHERE user_id = ?').all(userId); } catch { return Promise.resolve(0); }
  const msg = { title: String(title).slice(0, 120), body: String(body || '').slice(0, 300), link: link || '#/', tag: tag || undefined };
  return Promise.all(subs.map(s => sendOne(s, msg))).then(r => r.filter(Boolean).length);
}

export async function test(user) {
  const n = await sendTo(user.id, { title: '📱 Phone notifications are on', body: 'Reminders and other CRM notifications will show here.', link: '#/reminders' });
  if (!status(user).phones) throw new HttpError(400, 'No phone is turned on for your login yet');
  return { ok: true, sent: n };
}
