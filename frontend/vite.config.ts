import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'
import path from 'node:path'
import { getBackendPort } from '../backend/src/shared/backendPort'

const require = createRequire(import.meta.url)

// Vite prepares the React app for both local development and production builds.
export default defineConfig(({ command }) => ({
    plugins: [react(), {
        name: 'description-prefetch-url',
        transformIndexHtml(_html, { bundle }) {
            // Give the problem list a URL to preload the description code only when needed.
            const chunk = bundle && Object.values(bundle).find(item =>
                item.type === 'chunk' && item.facadeModuleId?.endsWith('/src/components/ProblemDescription.tsx'))
            if (bundle && !chunk) return
            const content = chunk ? `/${chunk.fileName}` : '/src/components/ProblemDescription.tsx'
            return [{ tag: 'meta', attrs: { name: 'description-module', content } }]
        },
    }],
    resolve: {
        // Monaco normally imports its own copy of DOMPurify.
        // Use the project's patched copy so npm audit checks the version the editor runs.
        alias: [{
            find: './dompurify/dompurify.js',
            replacement: path.join(path.dirname(require.resolve('dompurify')), 'purify.es.mjs'),
        }],
    },
    // Only the local servers need a backend port, so builds can run without one.
    server: command === 'serve' ? {
        port: 5173,
        proxy: {
            // Forward /api requests to the backend in both development and preview.
            '/api': {
                target: `http://127.0.0.1:${getBackendPort()}`,
                changeOrigin: true,
            },
        },
    } : undefined,
}))
