import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

// Run by scripts/check-package.mjs in a scratch project where the packed archive is installed.
const require = createRequire(import.meta.url);

test('the archive has no runtime dependencies: @oxog/types is bundled', () => {
  const manifest = JSON.parse(readFileSync(require.resolve('@oxog/plugin/package.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), []);
  assert.throws(
    () => require.resolve('@oxog/types'),
    { code: 'MODULE_NOT_FOUND' },
    '@oxog/types must not be installed'
  );
  for (const file of ['dist/index.js', 'dist/index.cjs', 'dist/index.d.ts', 'dist/index.d.cts']) {
    const source = readFileSync(
      require.resolve('@oxog/plugin/package.json').replace('package.json', file),
      'utf8'
    );
    // Code only: JSDoc examples mention '@oxog/plugin' itself
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(
      code,
      /from\s*['"]@oxog\/|require\(['"]@oxog\/|import\(['"]@oxog\//,
      `${file} must not import @oxog packages`
    );
  }
});

for (const [mode, load] of [
  ['ESM', () => import('@oxog/plugin')],
  ['CommonJS', async () => require('@oxog/plugin')],
]) {
  test(`${mode}: kernel installs and initializes plugins and emits events`, async () => {
    const { createKernel, definePlugin, KernelState } = await load();
    const seen = [];
    const kernel = createKernel({ context: { hits: 0 } });
    kernel.use(
      definePlugin(() => ({
        name: 'counter',
        version: '1.0.0',
        install(k) {
          k.on('hit', (payload) => seen.push(payload));
        },
        onInit(context) {
          context.hits += 1;
        },
      }))()
    );
    await kernel.init();
    assert.equal(kernel.isInitialized(), true);
    assert.equal(typeof KernelState, 'object');
    assert.equal(kernel.getContext().hits, 1);
    kernel.emit('hit', { by: 1 });
    assert.deepEqual(seen, [{ by: 1 }]);
    await kernel.destroy();
  });

  test(`${mode}: errors thrown by the kernel are the exported PluginError`, async () => {
    const { createKernel, PluginError } = await load();
    const kernel = createKernel();
    kernel.use({ name: 'dup', version: '1.0.0', install() {} });
    assert.throws(
      () => kernel.use({ name: 'dup', version: '1.0.0', install() {} }),
      (error) =>
        error instanceof PluginError &&
        error.name === 'PluginError' &&
        error.code === 'PLUGIN_ERROR' &&
        typeof error.pluginName === 'string'
    );
  });
}
