/**
 * Regression tests for the 1.1.1 fixes: event names on kernels with an explicit
 * event map, and the plugin reported for a circular dependency.
 */

import { describe, it, expect, expectTypeOf } from 'vitest';
import { createKernel, PluginError } from '../../src/index';
import type { Kernel, Plugin } from '@oxog/types';

const plugin = (name: string, dependencies: string[] = []): Plugin => ({
  name,
  version: '1.0.0',
  dependencies,
  install() {},
});

interface AppEvents {
  'user:login': { userId: string };
}

describe('event names on a kernel with an explicit event map', () => {
  it('rejects unlisted event names at compile time', () => {
    const kernel = createKernel<object, AppEvents>();
    const seen: string[] = [];

    kernel.on('user:login', (payload) => {
      expectTypeOf(payload).toEqualTypeOf<{ userId: string }>();
      seen.push(payload.userId);
    });
    kernel.on('kernel:ready', (payload) => {
      expectTypeOf(payload.plugins).toEqualTypeOf<string[]>();
    });
    kernel.emit('user:login', { userId: 'u1' });

    // @ts-expect-error 'user:logn' is not in the event map
    kernel.on('user:logn', () => {});
    // @ts-expect-error 'user:logn' is not in the event map
    kernel.emit('user:logn', { userId: 'u1' });
    // @ts-expect-error unlisted event
    kernel.once('order:created', () => {});
    // @ts-expect-error unlisted event
    kernel.off('order:created', () => {});
    // @ts-expect-error wrong payload
    kernel.emit('user:login', { userId: 1 });

    expect(seen).toEqual(['u1', 1]); // the type errors above do not change runtime behaviour
  });

  it('keeps a typed kernel assignable to Kernel from @oxog/types', () => {
    const kernel = createKernel<object, AppEvents>();
    const asKernel: Kernel<object> = kernel;
    expect(asKernel).toBe(kernel);
  });

  it('still accepts any event name without an explicit event map', () => {
    const kernel = createKernel();
    const seen: unknown[] = [];
    kernel.on('anything:goes', (payload) => seen.push(payload));
    kernel.emit('anything:goes', 42);
    const asKernel: Kernel = kernel;

    expect(seen).toEqual([42]);
    expect(asKernel).toBe(kernel);
  });
});

describe('circular dependency errors name a plugin in the cycle', () => {
  it('on init()', async () => {
    const kernel = createKernel();
    kernel
      .use(plugin('a', ['b']))
      .use(plugin('b', ['c']))
      .use(plugin('c', ['a']));

    const error = await kernel.init().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PluginError);
    const pluginError = error as PluginError;
    expect(pluginError.message).toBe('Circular dependency detected: a -> b -> c -> a');
    expect(['a', 'b', 'c']).toContain(pluginError.pluginName);
    expect(pluginError.context).toMatchObject({ cycle: ['a', 'b', 'c', 'a'] });
  });

  it('on use() after init()', async () => {
    const kernel = createKernel();
    kernel.use(plugin('x'));
    await kernel.init();

    let error: unknown;
    try {
      kernel.use(plugin('z', ['z']));
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(PluginError);
    expect((error as PluginError).pluginName).toBe('z');
    expect((error as PluginError).message).toBe('Circular dependency detected: z -> z');
  });
});
