import crypto from 'node:crypto';
import { db } from './db.js';

// A login ends after this many days WITHOUT use: every day of use renews it (owner, 3 Dec 2026: it ended exactly 7 days
// after the sign-in, also in the middle of a working day, and people could not clock out).
const SESSION_DAYS = 30;
const COOKIE = 'wiespl_sid';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const hash = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), 64);
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, 'hex'));
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

// Over HTTPS (e.g. on Render) the session cookie is only ever sent encrypted.
const secure = req => (req?.secure ? '; Secure' : '');

const setCookie = (res, token) => res.append('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure(res.req)}`);
const newEnd = () => new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();

// Renewed once a day, and each time the CRM is opened (GET /me). Only for a browser or the app's own screen: the background
// location service of the Android app cannot keep the new cookie, so it must not use up the renewal.
function renew(req, res, token, expiresAt) {
  if (!/Mozilla/.test(req.headers['user-agent'] || '')) return;
  const opening = req.method === 'GET' && req.path === '/me';
  if (!opening && Date.parse(expiresAt) - Date.now() > (SESSION_DAYS - 1) * 864e5) return;
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(newEnd(), token);
  setCookie(res, token);
}

// The user for a typed username: exact (capitals do not matter), else the one active user with the same letters, so that
// "Pranil Shinde" or "pranil. shinde" signs in as pranil.shinde. Two such users: only the exact username works.
export const plainName = s => String(s ?? '').toLowerCase().replace(/[\s._-]+/g, '');
export function userForLogin(typed) {
  const exact = db.prepare('SELECT * FROM users WHERE lower(username) = lower(?) AND active = 1').get(String(typed ?? '').trim());
  if (exact || !plainName(typed)) return exact;
  const like = db.prepare('SELECT * FROM users WHERE active = 1').all().filter(u => plainName(u.username) === plainName(typed));
  return like.length === 1 ? like[0] : undefined;
}

export function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, newEnd());
  setCookie(res, token);
}

export function destroySession(req, res) {
  const token = readCookie(req, COOKIE);
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.append('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure(req)}`);
}

export const publicUser = u => u && ({ id: u.id, username: u.username, name: u.name, role: u.role, email: u.email, phone: u.phone, must_change: !!u.must_change, active: !!u.active });

export function authenticate(req, res, next) {
  const token = readCookie(req, COOKIE);
  if (token) {
    const row = db.prepare(`SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
    if (row && row.active && new Date(row.expires_at) > new Date()) { req.user = row; renew(req, res, token, row.expires_at); }
  }
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  next();
}

export const requireRole = (...roles) => (req, res, next) =>
  req.user.role === 'admin' || roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'You do not have permission for this action' });

// Small in-memory brute-force guard: 10 failed attempts per username+IP per 15 minutes.
const failures = new Map();
export function loginAllowed(key) {
  const f = failures.get(key);
  return !f || f.until < Date.now() || f.count < 10;
}
export function loginFailed(key) {
  const f = failures.get(key);
  if (!f || f.until < Date.now()) failures.set(key, { count: 1, until: Date.now() + 15 * 60e3 });
  else f.count++;
}
export function loginSucceeded(key) { failures.delete(key); }

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
}
