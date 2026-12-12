import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfigFromFile, resolveConfig } from 'vite';

test('Vite backend proxy configuration', async t => {
    // Restore both variables because Vite can set NODE_ENV while loading the configuration.
    const savedEnv = { PORT: process.env.PORT, NODE_ENV: process.env.NODE_ENV };
    t.after(() => {
        for (const [name, value] of Object.entries(savedEnv)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });

    const root = join(process.cwd(), 'frontend');
    const config = join(root, 'vite.config.ts');
    // Check the invalid values in both server modes before either one opens a port.
    for (const port of ['0', '1.5', '65536', 'invalid']) {
        await t.test(`serve and preview reject PORT=${port} before accepting requests`, async () => {
            process.env.PORT = port;
            for (const isPreview of [false, true]) {
                const mode = isPreview ? 'production' : 'development';
                await assert.rejects(
                    () => loadConfigFromFile({ command: 'serve', mode, isPreview }, config, root, 'silent'),
                    /\bport\b/i,
                );
            }
        });
    }

    await t.test('production build can load the config without a backend', async () => {
        // An invalid backend port should have no effect when Vite only builds static files.
        process.env.PORT = '65536';
        const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, config, root, 'silent');
        assert.ok(loaded);
    });

    // Cover the default, both ends of the valid range and a decimal port with a leading zero.
    for (const port of [undefined, '1', '04187', '65535']) {
        await t.test(`development and preview proxy /api with PORT=${port ?? 'unset'}`, async () => {
            if (port === undefined) delete process.env.PORT;
            else process.env.PORT = port;
            const options = { root, configFile: config, logLevel: 'silent' as const };
            const dev = await resolveConfig(options, 'serve');
            const preview = await resolveConfig(options, 'serve', 'production', 'production', true);

            // Changing the backend port should affect only the API destination.
            assert.equal(dev.server.port, 5173);
            assert.equal(preview.preview.port, 4173);
            const target = new URL(`http://127.0.0.1:${port ?? '3000'}`);
            for (const server of [dev.server, preview.preview]) {
                const proxy = server.proxy?.['/api'];
                assert.ok(proxy && typeof proxy === 'object', 'missing /api proxy');
                assert.equal(new URL(String(proxy.target)).href, target.href);
                assert.equal(proxy.changeOrigin, true);
                // Keep the path and encoded query intact when forwarding the request.
                const request = '/api/problems?q=two%20words&limit=5';
                assert.equal(proxy.rewrite ? proxy.rewrite(request) : request, request);
            }
        });
    }
});
