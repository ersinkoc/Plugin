import { describe, it, expect } from 'vitest';
import { createKernel, definePlugin } from '../../src/index.js';
import type { Plugin } from '../../src/index.js';
import type { Plugin as UpstreamPlugin } from '@oxog/types';

describe('F14: onInit receives only the context', () => {
  it('should not pass a second argument to onInit', async () => {
    const seen: unknown[] = [];

    const plugin: Plugin = {
      name: 'arg-count',
      version: '1.0.0',
      install() {},
      onInit(...args: unknown[]) {
        seen.push(...args);
      },
    };

    const kernel = createKernel();
    kernel.use(plugin);
    await kernel.init();

    // Examples 06/10/15 declared `onInit(context, kernel)`. Only the context
    // is supplied, so a plugin written that way dereferences `undefined`.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(kernel.getContext());

    await kernel.destroy();
  });

  it('should give every plugin the same context reference', async () => {
    const references: unknown[] = [];

    const make = (name: string): Plugin => ({
      name,
      version: '1.0.0',
      install() {},
      onInit(context) {
        references.push(context);
      },
    });

    const context = { shared: true };
    const kernel = createKernel<typeof context>({ context });
    kernel.useAll([make('a'), make('b')]);
    await kernel.init();

    expect(references).toHaveLength(2);
    expect(references[0]).toBe(context);
    expect(references[1]).toBe(context);

    await kernel.destroy();
  });

  it('should not throw when a plugin ignores the context argument', async () => {
    // The pattern used by examples 06 and 10 after the fix.
    const plugin: Plugin = {
      name: 'no-args',
      version: '1.0.0',
      install() {},
      async onInit() {
        await Promise.resolve();
      },
    };

    const kernel = createKernel();
    kernel.use(plugin);
    await expect(kernel.init()).resolves.toBeUndefined();

    await kernel.destroy();
  });
});

describe('F15: the kernel is extensible from install()', () => {
  it('should attach and read back plugin API', async () => {
    const logger: Plugin = {
      name: 'logger',
      version: '1.0.0',
      install(kernel) {
        kernel.log = (...args: unknown[]) => args.join(' ');
      },
    };

    const kernel = createKernel();
    kernel.use(logger);

    expect(kernel.log('a', 'b')).toBe('a b');

    await kernel.destroy();
  });

  it('should accept an upstream @oxog/types Plugin', async () => {
    // The exported Plugin type must stay assignable both ways, so plugins
    // typed against the upstream package keep working.
    const upstream: UpstreamPlugin = {
      name: 'upstream',
      version: '1.0.0',
      install(kernel) {
        kernel.getContext();
      },
    };

    const kernel = createKernel();
    kernel.use(upstream);
    expect(kernel.hasPlugin('upstream')).toBe(true);

    await kernel.destroy();
  });

  it('should pass the live kernel instance to install()', async () => {
    let received: unknown;

    const plugin: Plugin = {
      name: 'capture',
      version: '1.0.0',
      install(kernel) {
        received = kernel;
      },
    };

    const kernel = createKernel();
    kernel.use(plugin);

    expect(received).toBe(kernel);

    await kernel.destroy();
  });
});

describe('F16: README Quick Start', () => {
  it('should run the documented snippet', async () => {
    const kernel = createKernel();

    const loggerPlugin: Plugin = {
      name: 'logger',
      version: '1.0.0',
      install(kernel) {
        kernel.log = (...args: unknown[]) => `logged:${args.length}`;
      },
    };

    kernel.use(loggerPlugin);
    await kernel.init();

    expect(kernel.log('Hello, World!')).toBe('logged:1');

    await kernel.destroy();
  });
});

describe('F13: definePlugin', () => {
  it('should return the factory unchanged', () => {
    const factory = (_options: { level: string }) => ({
      name: 'p',
      version: '1.0.0',
      install() {},
    });

    expect(definePlugin(factory)).toBe(factory);
  });

  it('should build a plugin from the given options', () => {
    const createLogger = definePlugin((options: { level: string; prefix?: string }) => ({
      name: 'logger',
      version: '1.0.0',
      install(kernel) {
        kernel.logLevel = `${options.prefix ?? ''}${options.level}`;
      },
    }));

    const kernel = createKernel();
    const plugin = createLogger({ level: 'info', prefix: '[APP]' });
    kernel.use(plugin);
    plugin.install(kernel as never);

    expect(plugin.name).toBe('logger');
    expect(kernel.logLevel).toBe('[APP]info');
  });
});
