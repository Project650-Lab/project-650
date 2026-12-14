'use strict';

// The release script replaces this inventory with SHA-256 digests of the exact program files.
const inventory = /* release:start */ {
  "index.html": "9e355362339db09feef0387092cb98f4de1ac85b88267ba51a637ccb85290704",
  "styles.css": "b10211ce07317524aeb0675309228cbf0a1eac3e4b97e89ee655293341cd417a",
  "model.js": "cb1c01b5d6e82cf452f2894824dbf892d1eca34b45238158db41a8fd980466cd",
  "insights.js": "5e209cf032c471d9c7f373c8a779a4eea73bf0060e69585154904fa54f2478bf",
  "charts.js": "9ebd69677fa8dcb7301e5befc269d343780310b18de0966e88d373b973504fd1",
  "pwa.js": "22c9ac10f3e2005bc6a8a2246a3d978052eba42993ecdee248c66a9ced0c83ae",
  "sync-config.js": "7c31f68a9f76de62961e5317b7f30e16a789c0e003b07231af8f8a3339a33cd0",
  "sync-client.js": "fdcea1d20c50c7c87bbf638d8058b8b31992242697b73f61e166f4f08b9a86ff",
  "sync.js": "a4bb0de0077fc34ae86d3090fafce7a23e8b79290fe6e33b73644cc3b8676362",
  "app.js": "ed19a18b15ee24bfa307548daab7da70b6fb9b892740495b254b8c8762f28a98",
  "manifest.webmanifest": "0019275b0cc708ff5ae5e06d0b1169400dd97a39215989daa7c159a83fa25e13",
  "icons/brand-192.png": "acb32204e3e2b53456ce417eb1ef44885128f7a920bb68c42eab98327b8a9bec",
  "icons/brand-512.png": "d5509321c120fe3a90961de3ad8ffeeb1f94f3ed6e80b037cbca5afe6457ea71",
  "icons/brand-maskable-512.png": "aeaa0d68b555d8f346126c7dde21278a486ce92cfa15494fccd247562a0257d0",
  "icons/brand-apple-180.png": "e88a20dc4087a146143dd334b9a7ff76c42b934ce0a1455fb386a7e4ec7a1c8b",
  "icons/favicon.ico": "e16e127985453ea503e99a0f9a382a44095a8e8fce0192d32f8db3b4665212aa",
  "repair.html": "087c4babb214ebf1af1b8be966526547c83c52258d7a2e8ad3137fad55151313",
  "repair.js": "47d6711a4dc23b2638d69562a99e532b92418d199ade6caea05c497e0b88dcc2"
} /* release:end */;
const releaseId = /* id:start */ '8412e98c2717e885a2332086' /* id:end */;
const entries = new Map(Object.entries(inventory).map(([path, hash]) => [new URL(path, self.registration.scope).href, hash]));
const prefix = `project650.shell:${self.registration.scope}:`;
const cacheName = prefix + releaseId;
const entryUrl = new URL('index.html', self.registration.scope).href;
const repairUrl = new URL('repair.html', self.registration.scope).href;
const scope = new URL(self.registration.scope);

function offlinePage() {
  return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Project 650 暂不可用</title><main><h1>程序文件暂不可用</h1><p>连接网络后可打开<a href="./repair.html?network=1">程序修复页</a>，或<a href="./">重试入口</a>。请勿清除网站数据。</p></main></html>', {
    status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function fetchVerified(url, hash) {
  const response = await fetch(url, { cache: 'reload', redirect: 'error' });
  if (!response.ok || response.status !== 200 || response.url !== url) throw new Error('Program file unavailable');
  const digest = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer());
  const actual = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== hash) throw new Error('Program file differs from this release');
  return response;
}

async function fillCache() {
  if (!entries.size) throw new Error('Missing release inventory');
  // Verify all network responses before writing. Repair can only write identical release bytes.
  const responses = await Promise.all(Array.from(entries, async ([url, hash]) => [url, await fetchVerified(url, hash)]));
  const cache = await caches.open(cacheName);
  for (const [url, response] of responses) await cache.put(url, response);
}

async function cacheComplete() {
  return entries.size > 0 && (await Promise.all(Array.from(entries.keys(), url => caches.match(url, { cacheName })))).every(Boolean);
}

self.addEventListener('install', event => event.waitUntil(fillCache()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Retain the previous shell. Cache names are scoped to this project directory.
    const previous = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName);
    await Promise.all(previous.slice(0, -1).map(key => caches.delete(key))).catch(() => {});
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range') ||
      request.headers.has('authorization') || request.headers.has('apikey')) return;
  const requested = new URL(request.url);
  if (requested.origin !== scope.origin) return;
  const knownEntry = requested.origin === scope.origin && (requested.pathname === scope.pathname || requested.pathname === new URL(entryUrl).pathname);
  const url = request.mode === 'navigate' && knownEntry ? entryUrl : request.url;
  const digest = entries.get(url);
  if (!digest) return;
  event.respondWith((async () => {
    const cached = await caches.match(url, { cacheName });
    if (cached) return cached;
    try {
      const response = await fetchVerified(url, digest);
      const cache = await caches.open(cacheName);
      await cache.put(url, response.clone()).catch(() => {});
      return response;
    } catch {
      if (request.mode === 'navigate' && (url === entryUrl || url === repairUrl)) return offlinePage();
      return new Response('Project 650 程序文件暂不可用，请联网后重试。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});

self.addEventListener('message', event => {
  const port = event.ports[0];
  if (!port || !event.source?.url.startsWith(self.registration.scope)) return;
  event.waitUntil((async () => {
    try {
      if (event.data === 'status') return port.postMessage({ ok: await cacheComplete() });
      if (event.data === 'repair') { await fillCache(); return port.postMessage({ ok: true }); }
      if (event.data === 'activate') {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (windows.some(client => client.id !== event.source.id && client.url.startsWith(self.registration.scope))) {
          return port.postMessage({ ok: false, busy: true });
        }
        if (!await cacheComplete()) return port.postMessage({ ok: false });
        port.postMessage({ ok: true });
        await self.skipWaiting();
      }
    } catch { port.postMessage({ ok: false }); }
  })());
});
