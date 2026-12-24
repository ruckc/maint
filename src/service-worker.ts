/// <reference lib="webworker" />
// Maint is online-only: the worker makes it installable, serves the hashed app files from cache,
// and shows an offline page when a navigation cannot reach the server. No user data is cached.
import { assets, immutable } from '$app/manifest';
import { version } from '$app/env';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `maint-${version}`;
const ASSETS = new Set(
	[...immutable, ...assets].map(({ path }) => (path.startsWith('/') ? path : `/${path}`))
);

const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline · Maint</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center;color-scheme:light dark}button{font:inherit;padding:8px 16px}</style></head>
<body><main><h1>You are offline</h1><p>Maint needs a connection. Reconnect and try again.</p><button onclick="location.reload()">Try again</button></main></body></html>`;

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((c) => c.addAll([...ASSETS]))
			.then(() => sw.skipWaiting())
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== sw.location.origin) return;
	if (ASSETS.has(url.pathname)) {
		event.respondWith(caches.match(url.pathname).then((hit) => hit ?? fetch(request)));
	} else if (request.mode === 'navigate') {
		event.respondWith(
			fetch(request).catch(
				() =>
					new Response(OFFLINE, {
						status: 503,
						headers: { 'content-type': 'text/html; charset=utf-8' }
					})
			)
		);
	}
});
