// 📱 Phone notifications: "Turn on" on this phone → reminders and other CRM notifications show on its lock screen,
// also when the CRM is closed. Server: server/webpush.js · shown by public/sw.js.
// iPhone (iOS 16.4+): only from the home-screen app — Safari → Share → Add to Home Screen, then open it from that icon.
import { h, api, toast, fail } from './ui.js';

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const device = () => (isIOS ? (/iPad/.test(ua) ? 'iPad' : 'iPhone') : /Android/.test(ua) ? 'Android phone' : /Windows/.test(ua) ? 'Windows PC' : /Mac/.test(ua) ? 'Mac' : 'Browser');
const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
async function registration() {
  return (await navigator.serviceWorker.getRegistration()) || navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready);
}
async function currentSub() {
  if (!supported()) return null;
  try { return await (await registration())?.pushManager.getSubscription(); } catch { return null; }
}

// After login: a phone that was turned on keeps going to whoever is logged in on it now.
export async function resyncPhone() {
  if (!supported() || Notification.permission !== 'granted') return;
  const sub = await currentSub();
  if (sub) api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON(), device: device() } }).catch(() => {});
}
// Before logout: this phone stops getting that person's notifications.
export async function forgetPhone() {
  const sub = await currentSub();
  if (sub) await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
}

async function turnOn() {
  // Ask first, straight from the tap (iPhone allows the question only then).
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(isIOS ? 'Notifications are blocked: iPhone Settings → Notifications → WIESPL → Allow Notifications, then try again.' : 'Notifications are blocked for this site: allow them in the browser\'s site settings, then try again.');
  const reg = await registration();
  const { key } = await api('/push/key');
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await api('/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON(), device: device() } });
  await api('/push/test', { method: 'POST' });
  toast('📱 Turned on: a test notification is on its way');
}
async function turnOff() {
  const sub = await currentSub();
  if (sub) { await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  toast('📱 Phone notifications off on this device');
}

// The "📱 Phone notifications" box (My reminders, 🔔 Notifications).
export function phonePanel() {
  const box = h('div.card', { style: { padding: '10px 12px', margin: '0 0 12px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' } });
  const paint = async () => {
    const line = (...t) => h('div', { style: { flex: '1 1 240px', fontSize: '13px' } }, h('b', '📱 Phone notifications: '), ...t);
    const act = (label, fn, cls = '') => h('button.btn.small' + cls, { type: 'button', onclick: async e => { e.target.disabled = true; try { await fn(); } catch (err) { fail(err); } paint(); } }, label);
    if (isIOS && !standalone()) return box.replaceChildren(line('on iPhone they work only from the home-screen app. In Safari tap ', h('b', 'Share ⬆'), ' → ', h('b', 'Add to Home Screen'), ', open WIESPL from that icon, log in, and tap Turn on here.'));
    if (!supported()) return box.replaceChildren(line(window.isSecureContext ? 'this browser cannot show them. Use Chrome on Android, or the home-screen app on iPhone (iOS 16.4 or newer).' : 'they need the https address of the CRM.'));
    const sub = await currentSub();
    if (sub && Notification.permission === 'granted') return box.replaceChildren(line('✅ on for this ', device(), '. Reminders show on the lock screen even when the CRM is closed.'),
      act('Send a test', async () => { await api('/push/test', { method: 'POST' }); toast('📱 Test sent'); }), act('Turn off', turnOff));
    if (Notification.permission === 'denied') return box.replaceChildren(line(isIOS ? 'blocked. iPhone Settings → Notifications → WIESPL → Allow Notifications, then reopen the app.' : 'blocked for this site. Allow notifications in the browser\'s site settings, then reload.'));
    box.replaceChildren(line('off for this ', device(), '. Turn on to get reminders on the lock screen.'), act('Turn on', turnOn, '.primary'));
  };
  paint();
  return box;
}
