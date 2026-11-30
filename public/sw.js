// Receptor das notificações da Gestão DARMAND (roda em segundo plano no navegador ou no aplicativo instalado).
// Só cuida de avisos: não guarda páginas nem dados.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { corpo: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Gestão DARMAND', {
    body: d.corpo || '', icon: '/marca/icone-192.png', badge: '/marca/icone-64.png',
    tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/' },
  }));
});

// toque no aviso: abre o sistema na tarefa (ou a reunião, quando o aviso traz o link do Meet)
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil((async () => {
    if (/^https?:\/\//.test(url) && !url.startsWith(self.location.origin)) return self.clients.openWindow(url);
    const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of janelas) { if ('focus' in c) { await c.focus(); if ('navigate' in c && url !== '/') { try { await c.navigate(url); } catch {} } return; } }
    return self.clients.openWindow(url);
  })());
});
