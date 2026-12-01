import { defineConfig } from 'tsup';

// Shared @oxog code is bundled, so the published package has no runtime
// dependencies: the JavaScript inlines @oxog/types (PluginError), and the
// declarations inline the types this package's API uses from it.
const OXOG = /^@oxog\//;

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: { resolve: [OXOG] },
  noExternal: [OXOG],
  treeshake: true,
  minify: true,
  clean: true,
  target: 'es2022',
  sourcemap: true,
  splitting: false,
});
