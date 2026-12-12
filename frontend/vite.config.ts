import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'
import path from 'node:path'
import { getBackendPort } from '../backend/src/shared/backendPort'

const require = createRequire(import.meta.url)

export default defineConfig(({ command }) => ({
    plugins: [react(), {
        name: 'description-prefetch-url',
        transformIndexHtml(_html, { bundle }) {
            // Expose the hashed URL without putting the module in the startup imports.
            const chunk = bundle && Object.values(bundle).find(item =>
                item.type === 'chunk' && item.facadeModuleId?.endsWith('/src/components/ProblemDescription.tsx'))
            if (bundle && !chunk) return
            const content = chunk ? `/${chunk.fileName}` : '/src/components/ProblemDescription.tsx'
            return [{ tag: 'meta', attrs: { name: 'description-module', content } }]
        },
    }],
    resolve: {
        // Monaco ships a private sanitizer copy; route that exact import to our
        // patched dependency so the runtime uses the same version as npm audit.
        alias: [{
            find: './dompurify/dompurify.js',
            replacement: path.join(path.dirname(require.resolve('dompurify')), 'purify.es.mjs'),
        }],
    },
    server: command === 'serve' ? {
        port: 5173,
        proxy: {
            // Proxy relative API requests to the local backend during development.
            '/api': {
                target: `http://127.0.0.1:${getBackendPort()}`,
                changeOrigin: true,
            },
        },
    } : undefined,
}))
