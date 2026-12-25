import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { formatLogMessage, openDatabase, objectStore, requestResult } from '../shared.js';

async function logToClients(level, ...args) {
    console[level](...args);
    try {
        const clients = await self.clients.matchAll({ type: 'window' });
        const message = formatLogMessage(args);
        for (const client of clients) {
            client.postMessage({ type: 'SW_LOG', level, message });
        }
    } catch (error) {
        console.error('Failed to send log to clients:', error);
    }
}

// Global error handler for service worker
self.addEventListener('error', (event) => {
    logToClients('error', 'Service Worker Error:', event.error);
});

// Global unhandled rejection handler for service worker
self.addEventListener('unhandledrejection', (event) => {
    logToClients('error', 'Service Worker Unhandled Rejection:', event.reason);
});

// Share redirects need the same versioned index.html as a normal launch.
// Otherwise CacheFirst can keep serving an old page after its assets are gone.
precacheAndRoute(self.__WB_MANIFEST, {
    ignoreURLParametersMatching: [
        /^utm_/,
        /^fbclid$/, // Workbox defaults
        /^shared$/,
        /^error$/,
        /^error_msg$/,
        /^error_name$/,
    ],
});
cleanupOutdatedCaches();

// Cache strategy for the app
registerRoute(
    ({ sameOrigin, url }) => sameOrigin && !url.pathname.startsWith('/share-target'),
    new CacheFirst({ cacheName: 'localfiles-cache' }),
);

registerRoute(({ url }) => url.pathname === '/share-target', handleShareTarget, 'POST');

async function handleShareTarget({ request }) {
    try {
        await logToClients('log', '[SW] Handling share target request');
        const formData = await request.formData();
        const mediaFiles = formData.getAll('media');

        await logToClients('log', '[SW] Received shared files:', mediaFiles.length);

        if (!mediaFiles.length) {
            await logToClients('log', '[SW] No files to share, redirecting to home');
            return Response.redirect('/', 303);
        }

        await logToClients('log', '[SW] Storing shared files in IndexedDB');
        await storeSharedFiles(mediaFiles);
        await logToClients('log', '[SW] Successfully stored shared files');
        return Response.redirect('/?shared=true', 303);
    } catch (error) {
        await logToClients('error', '[SW] Error handling shared files:', error);
        await logToClients('error', '[SW] Error stack:', error.stack);
        await logToClients('error', '[SW] Error name:', error.name);
        await logToClients('error', '[SW] Error message:', error.message);

        // Encode error details in URL for debugging
        const errorMsg = encodeURIComponent(error.message || 'Unknown error');
        const errorName = encodeURIComponent(error.name || 'Error');
        return Response.redirect(`/?error=share_failed&error_msg=${errorMsg}&error_name=${errorName}`, 303);
    }
}

async function storeSharedFiles(files) {
    const db = await openDatabase();
    const store = objectStore(db, 'sharedFiles', 'readwrite');
    await requestResult(store.clear());

    for (const [i, file] of files.entries()) {
        await requestResult(
            store.put({
                id: `shared-${Date.now()}-${i}`,
                name: file.name,
                type: file.type,
                size: file.size,
                file,
                dateShared: new Date().toISOString(),
            }),
        );
    }
}
