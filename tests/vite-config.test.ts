import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfigFromFile, resolveConfig } from 'vite';

test('Vite backend proxy configuration', async t => {
    const savedEnv = { PORT: process.env.PORT, NODE_ENV: process.env.NODE_ENV };
    t.after(() => {
        for (const [name, value] of Object.entries(savedEnv)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });

    const root = join(process.cwd(), 'frontend');
    const config = join(root, 'vite.config.ts');
    for (const port of ['0', '1.5', '65536']) {
        await t.test(`serve rejects PORT=${port} before accepting requests`, async () => {
            process.env.PORT = port;
            await assert.rejects(
                () => loadConfigFromFile({ command: 'serve', mode: 'development' }, config, root, 'silent'),
                /\bport\b/i,
            );
        });
    }

    await t.test('production build can load the config without a backend', async () => {
        process.env.PORT = '65536';
        const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, config, root, 'silent');
        assert.ok(loaded);
    });

    await t.test('preview proxies /api to the default backend and rewrites the host header', async () => {
        delete process.env.PORT;
        const { preview } = await resolveConfig(
            { root, configFile: config, logLevel: 'silent' }, 'serve', 'production', 'production', true,
        );
        const proxy = preview.proxy?.['/api'];
        assert.ok(proxy && typeof proxy === 'object', 'preview must configure the /api proxy');
        assert.equal(new URL(String(proxy.target)).href, 'http://127.0.0.1:3000/');
        assert.equal(proxy.changeOrigin, true);
    });
});
