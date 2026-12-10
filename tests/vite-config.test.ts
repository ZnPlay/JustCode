import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfigFromFile } from 'vite';

test('an invalid backend PORT affects only the Vite development proxy', async t => {
    const oldPort = process.env.PORT;
    t.after(() => {
        if (oldPort === undefined) delete process.env.PORT;
        else process.env.PORT = oldPort;
    });
    process.env.PORT = '65536';

    const root = join(process.cwd(), 'frontend');
    const config = join(root, 'vite.config.ts');
    await t.test('serve rejects the invalid port before accepting requests', async () => {
        await assert.rejects(
            () => loadConfigFromFile({ command: 'serve', mode: 'development' }, config, root, 'silent'),
            /\bport\b/i,
        );
    });
    await t.test('production build can load the config without a backend', async () => {
        const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' }, config, root, 'silent');
        assert.ok(loaded);
    });
});
