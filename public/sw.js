// WIESPL CRM service worker: makes the CRM installable on phones ("Add to home screen") and shows 📱 phone notifications.
// It keeps no offline copies: every request goes to the server, so attendance is never recorded from a cached page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});

// A notification from the server (server/webpush.js): reminders, approvals, new POs … shown even when the CRM is closed.
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { title: e.data?.text() || 'WIESPL CRM' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'WIESPL CRM', {
    body: m.body || '', tag: m.tag || undefined, icon: '/logo.jpeg', badge: '/logo.jpeg', data: { link: m.link || '#/' },
  }));
});

// Tap → open the CRM on that screen (the open CRM window if there is one).
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL('/' + (e.notification.data?.link || '#/'), self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin !== self.location.origin) continue;
      await w.focus();
      try { await w.navigate(url); } catch { w.postMessage({ open: e.notification.data?.link }); }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
