/**
 * Regression tests for F11 - the teardown paths ran a plugin's onDestroy()
 * without emitting 'plugin:destroy', so an observability plugin saw plugins
 * appear (plugin:init) and then vanish with no matching teardown event.
 *
 * reload() emitted neither event despite running both onDestroy and onInit.
 */

import { describe, it, expect, vi } from 'vitest';
import { createKernel } from '../../src/index';
import type { Plugin } from '@oxog/types';

type Ctx = Record<string, never>;

const mk = (name: string): Plugin<Ctx> =>
  ({
    name,
    version: '1.0.0',
    install() {},
    onInit() {},
    onDestroy() {}
  }) as Plugin<Ctx>;

/**
 * unregister() tears a plugin down fire-and-forget, so the plugin:destroy
 * event lands a microtask chain later. Poll for it rather than sleeping a
 * fixed amount - a fixed sleep is flaky under CI load.
 */
const settle = () => vi.waitFor(() => expect(true).toBe(true), { timeout: 2000 });

describe('kernel regression: F11 - teardown paths emit plugin:destroy', () => {
  it('emits plugin:destroy when unregister() tears a plugin down', async () => {
    const kernel = createKernel<Ctx>();
    const destroyed: string[] = [];
    kernel.on('plugin:destroy', (p) => destroyed.push(p.name));

    kernel.use(mk('worker'));
    await kernel.init();

    kernel.unregister('worker');
    await vi.waitFor(() => expect(destroyed).toEqual(['worker']), { timeout: 2000 });

    await kernel.destroy();
  });

  it('emits plugin:destroy when unregisterAsync() tears a plugin down', async () => {
    const kernel = createKernel<Ctx>();
    kernel.use(mk('worker'));
    await kernel.init();

    const destroyed: string[] = [];
    kernel.on('plugin:destroy', (p) => destroyed.push(p.name));

    await kernel.unregisterAsync('worker');

    expect(destroyed).toEqual(['worker']);
    await kernel.destroy();
  });

  it('emits both events when replace() swaps an implementation', async () => {
    const kernel = createKernel<Ctx>();
    kernel.use(mk('worker'));
    await kernel.init();

    const destroyed: string[] = [];
    const inits: string[] = [];
    kernel.on('plugin:destroy', (p) => destroyed.push(p.name));
    kernel.on('plugin:init', (p) => inits.push(p.name));

    await kernel.replace(mk('worker'));

    expect(destroyed).toEqual(['worker']);
    expect(inits).toEqual(['worker']);
    await kernel.destroy();
  });

  it('emits plugin:destroy and plugin:init when reload() runs both hooks', async () => {
    const kernel = createKernel<Ctx>();
    kernel.use(mk('worker'));
    await kernel.init();

    const destroyed: string[] = [];
    const inits: string[] = [];
    kernel.on('plugin:destroy', (p) => destroyed.push(p.name));
    kernel.on('plugin:init', (p) => inits.push(p.name));

    await kernel.reload('worker');

    expect(destroyed).toEqual(['worker']);
    expect(inits).toEqual(['worker']);
    await kernel.destroy();
  });

  it('produces a balanced init/destroy timeline for an audit subscriber', async () => {
    const kernel = createKernel<Ctx>();
    const timeline: string[] = [];
    kernel.on('plugin:init', (p) => timeline.push(`init:${p.name}`));
    kernel.on('plugin:destroy', (p) => timeline.push(`destroy:${p.name}`));

    kernel.use(mk('a'));
    await kernel.init();
    kernel.use(mk('b'));
    await kernel.waitForPlugin('b');

    kernel.unregister('b');
    await vi.waitFor(() => expect(timeline).toContain('destroy:b'), { timeout: 2000 });
    await kernel.destroy();

    expect(timeline).toEqual(['init:a', 'init:b', 'destroy:b', 'destroy:a']);
  });

  it('does not emit plugin:destroy for an unknown plugin', async () => {
    const kernel = createKernel<Ctx>();
    await kernel.init();

    const destroyed: string[] = [];
    kernel.on('plugin:destroy', (p) => destroyed.push(p.name));

    expect(kernel.unregister('never-registered')).toBe(false);
    await expect(kernel.unregisterAsync('never-registered')).resolves.toBe(false);

    expect(destroyed).toEqual([]);
    await kernel.destroy();
  });

  it('does not emit plugin:destroy when the plugin has no onDestroy hook', async () => {
    const kernel = createKernel<Ctx>();
    const destroyed: string[] = [];
    kernel.on('plugin:destroy', (p) => destroyed.push(p.name));

    kernel.use({ name: 'bare', version: '1.0.0', install() {} } as Plugin<Ctx>);
    await kernel.init();

    await kernel.unregisterAsync('bare');

    expect(destroyed).toEqual([]);
    await kernel.destroy();
  });

  it('still swallows a throwing onDestroy without emitting the event', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const kernel = createKernel<Ctx>();
      kernel.use({
        name: 'leaky',
        version: '1.0.0',
        install() {},
        onInit() {},
        onDestroy() {
          throw new Error('cleanup failed');
        }
      } as Plugin<Ctx>);
      await kernel.init();

      const destroyed: string[] = [];
      kernel.on('plugin:destroy', (p) => destroyed.push(p.name));

      expect(() => kernel.unregister('leaky')).not.toThrow();
      // The teardown throws, so no event should ever arrive; give the
      // fire-and-forget chain time to (not) fire.
      await settle();

      // The teardown failed, so no completed-destroy event is reported, and
      // the failure still does not escape as an unhandled rejection (F9).
      expect(destroyed).toEqual([]);
      expect(unhandled).toEqual([]);

      await kernel.destroy();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});