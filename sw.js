const CACHE = 'my-music-v6';

const SCOPE = self.registration.scope;

const url = name => new URL(name, SCOPE).href;

const INDEX = url('index.html');

const REQUIRED = [
  INDEX,
  url('style.css'),
  url('app.js')
];

const OPTIONAL = [
  url('manifest.webmanifest'),
  url('icon-192.png'),
  url('icon-512.png')
];

// Установка офлайн-кеша.

self.addEventListener('install', event => {

  event.waitUntil((async () => {

    const cache = await caches.open(CACHE);

    await cache.addAll(
      REQUIRED.map(path =>
        new Request(path, {cache: 'reload'})
      )
    );

    await Promise.allSettled(
      OPTIONAL.map(path =>
        cache.add(
          new Request(path, {cache: 'reload'})
        )
      )
    );

    const page = await cache.match(INDEX);

    if (!page) {
      throw new Error('Offline page missing');
    }

    await cache.put(url(''), page.clone());

    await self.skipWaiting();

  })());
});

// Активация новой версии.

self.addEventListener('activate', event => {

  event.waitUntil((async () => {

    const names = await caches.keys();

    await Promise.all(

      names

        .filter(name =>
          name.startsWith('my-music-') &&
          name !== CACHE
        )

        .map(name => caches.delete(name))
    );

    await self.clients.claim();

  })());
});

// Работа без интернета.

self.addEventListener('fetch', event => {

  const request = event.request;

  if (request.method !== 'GET' ||
      !request.url.startsWith(SCOPE)) {

    return;
  }

  if (request.mode === 'navigate' ||
      request.destination === 'document') {

    event.respondWith((async () => {

      const cache = await caches.open(CACHE);

      return (await cache.match(INDEX))
        || fetch(request);

    })());

    return;
  }

  event.respondWith((async () => {

    const cache = await caches.open(CACHE);

    const cached = await cache.match(request, {
      ignoreSearch: true
    });

    return cached || fetch(request);

  })());
});
