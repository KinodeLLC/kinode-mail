// Offline mail. Registered only for mailboxes that turn on
// offline mail in Settings. Mail pages always come from the network when it
// is reachable; saved copies are used only when it is not.
const META = 'kinode-offline-meta';
const STATIC = 'kinode-offline-static';
const MAIL = 'kinode-offline-mail:';
const STATIC_PATH = /^\/(?:[a-z-]+\.(?:css|js)|site-logo|themes\/[a-z-]+\.webp)$/;
const MAX_SAVED_BYTES = 25 * 1024 * 1024;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

// Keep in step with offlineKey in offline.js.
function offlineKey(input, saving) {
  const url = new URL(input, self.location.origin);
  const query = url.searchParams, kept = new URLSearchParams();
  const path = url.pathname;
  if (path === '/mail') {
    if (query.get('q') || query.get('category') || query.get('search') || (saving && query.get('message'))) return null;
    kept.set('folder', query.get('folder') || 'INBOX');
    if (Number(query.get('page')) > 1) kept.set('page', String(Number(query.get('page'))));
  } else if (path === '/mail/message' || path === '/mail/render' || path === '/mail/attachment') {
    if (!/^\d{1,15}$/.test(query.get('uid') || '') || (saving && query.get('q'))) return null;
    kept.set('folder', query.get('folder') || 'INBOX');
    kept.set('uid', query.get('uid'));
    if (path === '/mail/render' && query.get('theme') === 'dark') kept.set('theme', 'dark');
    if (path === '/mail/attachment') kept.set('index', query.get('index') || '0');
  } else if (path === '/mail/compose') {
    // One blank compose page serves every new message written offline.
    if (query.get('draft') || query.get('mode') || (saving && url.search)) return null;
  } else if (path === '/mail/settings') {
    if (saving && query.get('message')) return null;
    kept.set('tab', query.get('tab') || 'general');
  } else return null;
  const text = kept.toString();
  return url.origin + path + (text ? '?' + text : '');
}

async function metaText(name) {
  const entry = await (await caches.open(META)).match('/__offline/' + name);
  return entry ? entry.text() : '';
}

async function save(requestUrl, response) {
  const key = offlineKey(requestUrl, true);
  if (!key) return;
  let mailbox = '';
  try { mailbox = decodeURIComponent(response.headers.get('X-Kinode-Mailbox') || ''); } catch { return; }
  if (!mailbox || !(await metaText(encodeURIComponent(mailbox)))) return;
  if (Number(response.headers.get('Content-Length')) > MAX_SAVED_BYTES) return;
  const headers = new Headers(response.headers);
  headers.set('X-Kinode-Cached-At', String(Date.now()));
  const copy = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  await (await caches.open(MAIL + mailbox)).put(key, copy);
}

async function saved(requestUrl) {
  const key = offlineKey(requestUrl, false);
  const mailbox = await metaText('current');
  if (!key || !mailbox) return undefined;
  return (await caches.open(MAIL + mailbox)).match(key);
}

function offlinePage() {
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title><style>html{color-scheme:dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101216;color:#eef1f5;font:15px/1.55 "Segoe UI",Arial,sans-serif}main{max-width:430px;padding:28px}h1{font-size:23px;margin:0 0 10px}p{color:#aeb9c5;margin:0 0 20px}a{display:inline-block;padding:10px 18px;border-radius:8px;background:#ff7a00;color:#1b140a;font-weight:700;text-decoration:none}</style></head><body><main><h1>You are offline</h1><p>This page was not saved on this computer. Mail you opened or synced recently is still available.</p><a href="/mail">Back to Inbox</a></main></body></html>';
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function mailPage(event) {
  const request = event.request;
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic' && !response.redirected) event.waitUntil(save(request.url, response.clone()).catch(() => {}));
    return response;
  } catch (error) {
    const copy = await saved(request.url).catch(() => undefined);
    if (copy) return copy;
    if (request.mode === 'navigate') return offlinePage();
    throw error;
  }
}

async function staticAsset(event) {
  const request = event.request;
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      event.waitUntil(caches.open(STATIC).then(cache => cache.put(new URL(request.url).pathname, copy)).catch(() => {}));
    }
    return response;
  } catch (error) {
    const copy = await (await caches.open(STATIC)).match(new URL(request.url).pathname);
    if (copy) return copy;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (STATIC_PATH.test(url.pathname) && url.pathname !== '/sw.js') event.respondWith(staticAsset(event));
  else if (offlineKey(url, false)) event.respondWith(mailPage(event));
});
