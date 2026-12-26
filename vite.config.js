import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'child_process';

// Get the current commit SHA at build time (not gh-pages branch)
const getCommitSha = () => {
    try {
        return process.env.VITE_COMMIT_SHA || execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
    } catch (error) {
        console.warn('Could not get commit SHA:', error);
        return 'unknown';
    }
};

export default defineConfig({
    define: {
        __COMMIT_SHA__: JSON.stringify(getCommitSha()),
    },
    build: {
        modulePreload: false,
    },
    server: {
        port: 5173,
        hmr: {
            protocol: 'ws',
            host: 'localhost',
            port: 5173,
        },
    },
    plugins: [
        {
            // Vite extracts inline modules. Put the bundled entry back in the precached page.
            name: 'inline-app',
            apply: 'build',
            transformIndexHtml(html, { chunk, bundle }) {
                const tag = `<script type="module" crossorigin src="/${chunk.fileName}"></script>`;
                if (!html.includes(tag)) throw new Error('Missing app entry script');
                delete bundle[chunk.fileName];
                const code = chunk.code.replace(/<\/script/gi, '<\\/script');
                return html.replace(tag, () => `<script type="module">${code}</script>`);
            },
        },
        VitePWA({
            injectRegister: 'inline',
            devOptions: {
                enabled: true,
                type: 'module',
                navigateFallback: 'index.html',
            },
            strategies: 'injectManifest',
            srcDir: 'public',
            filename: 'sw.js',
            includeAssets: ['fonts/InterVariable.woff2', 'fonts/Inter-LICENSE.txt'],
            manifest: {
                name: 'localfiles.stream',
                short_name: 'localfiles',
                description: 'Play your local audio/video files',
                theme_color: '#121212',
                background_color: '#121212',
                display: 'standalone',
                shortcuts: [
                    {
                        name: 'Play latest',
                        url: '/#play-latest',
                        icons: [{ src: 'icon-maskable.png', sizes: '512x512', type: 'image/png' }],
                    },
                ],
                icons: [
                    {
                        src: 'icon.svg',
                        sizes: 'any',
                        type: 'image/svg+xml',
                        purpose: 'any',
                    },
                    {
                        src: 'icon-maskable.png',
                        sizes: '512x512',
                        type: 'image/png',
                        purpose: 'maskable',
                    },
                ],
                share_target: {
                    action: '/share-target',
                    method: 'POST',
                    enctype: 'multipart/form-data',
                    params: {
                        files: [
                            {
                                name: 'media',
                                accept: [
                                    'audio/*',
                                    'video/*',
                                    'audio/mpeg',
                                    'audio/mp3',
                                    'audio/wav',
                                    'audio/ogg',
                                    'audio/m4a',
                                    'video/mp4',
                                    'video/webm',
                                    'video/avi',
                                    'video/mov',
                                ],
                            },
                        ],
                    },
                },
            },
        }),
    ],
});
