const SHELL = 'app-shell-v12';
const PLAIN = 'app-plain';
const SHELL_FILES = [
  './index.html',
  './sw.js',
  './manifest.webmanifest',
  './payload.enc',
  './update.js',
  './icons/lv26-home-180.png',
  './icons/lv26-home-192.png',
  './icons/lv26-home-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith('app-shell-v') && key !== SHELL).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function wantsPlain(pathname) {
  return pathname.endsWith('/view') || pathname.includes('/media/') || pathname.includes('/icons/');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!url.href.startsWith(self.registration.scope)) return;
  event.respondWith(route(req, url));
});

async function route(req, url) {
  if (wantsPlain(url.pathname)) {
    const plain = await caches.open(PLAIN);
    const hit = await plain.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (url.pathname.endsWith('/view')) {
      if (req.mode === 'navigate') return Response.redirect(new URL('./index.html', self.registration.scope));
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  }

  const shell = await caches.open(SHELL);
  if (url.pathname.endsWith('/payload.enc')) {
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok) await shell.put('./payload.enc', fresh.clone());
      if (fresh) return fresh;
    } catch (_) {}
    const cached = await shell.match('./payload.enc');
    if (cached) return cached;
    return new Response('', { status: 504 });
  }

  const home = new URL('./index.html', self.registration.scope);
  const shellStart = req.mode === 'navigate' &&
    (url.pathname === home.pathname || url.pathname === new URL(self.registration.scope).pathname);
  if (shellStart) {
    // Fetch the installed shell when possible, including its latest home-screen metadata.
    try {
      const fresh = await fetch(req, { cache: 'no-cache' });
      if (fresh.ok) return fresh;
    } catch (_) {}
  }

  const cached = await shell.match(shellStart ? home : req, { ignoreSearch: true });
  if (cached) return cached;

  try {
    return await fetch(req);
  } catch (_) {
    if (req.mode === 'navigate') {
      const home = await shell.match('./index.html');
      if (home) return home;
    }
    return new Response('', { status: 504 });
  }
}
