import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { write } from '../shared.js';

async function log(level, message) {
    console[level](message);
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const client of clients) client.postMessage({ type: 'SW_LOG', level, message });
}

function reportError(error) {
    return log('error', error?.stack || String(error)).catch(console.error);
}

self.addEventListener('error', event => reportError(event.error));
self.addEventListener('unhandledrejection', event => reportError(event.reason));

// Use the versioned index.html for share redirects as well as normal launches.
precacheAndRoute(self.__WB_MANIFEST, {
    ignoreURLParametersMatching: [/^utm_/, /^(fbclid|shared|error|error_msg|error_name)$/],
});
cleanupOutdatedCaches();

registerRoute(
    ({ sameOrigin, url }) => sameOrigin && !url.pathname.startsWith('/share-target'),
    new CacheFirst({ cacheName: 'localfiles-cache' }),
);

registerRoute(({ url }) => url.pathname === '/share-target', handleShareTarget, 'POST');

async function handleShareTarget({ request, event }) {
    try {
        const files = (await request.formData()).getAll('media');
        if (!files.length) return Response.redirect('/', 303);
        await write('sharedFiles', store => {
            store.clear();
            files.forEach((file, id) => store.put({ id, file }));
        });
        event.waitUntil(log('log', `Queued ${files.length} shared files`).catch(console.error));
        return Response.redirect('/?shared=true', 303);
    } catch (error) {
        event.waitUntil(reportError(error));
        const params = new URLSearchParams({
            error: 'share_failed',
            error_msg: error.message || 'Unknown error',
            error_name: error.name || 'Error',
        });
        return Response.redirect('/?' + params, 303);
    }
}
