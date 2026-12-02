/**
 * Regression tests for the defects found in the kernel/lifecycle audit.
 *
 * Each test names the finding it locks down (F1, F2, F3, F9, F10) so a future
 * regression points straight at the original cause.
 */

import { describe, it, expect, vi } from 'vitest';
import { createKernel } from '../../src/index';
import type { Plugin } from '@oxog/types';

interface Ctx {
  value?: number;
}

type _Ev = Record<string, never>;

function tracked(
  name: string,
  deps: string[] = [],
  log: string[],
  phase: 'onInit' | 'onDestroy'
): Plugin<Ctx> {
  return {
    name,
    version: '1.0.0',
    dependencies: deps,
    install() {},
    onInit() {
      if (phase === 'onInit') log.push(name);
    },
    onDestroy() {
      if (phase === 'onDestroy') log.push(name);
    }
  };
}

describe('kernel regression: F1 - destroy order follows dependencies', () => {
  it('destroys dependents before their dependencies regardless of registration order', async () => {
    const destroyed: string[] = [];
    const kernel = createKernel<Ctx>()
      .use(tracked('api', ['database'], destroyed, 'onDestroy'))
      .use(tracked('database', [], destroyed, 'onDestroy'));

    await kernel.init();
    await kernel.destroy();

    expect(destroyed).toEqual(['api', 'database']);
  });

  it('destroys a three level chain in reverse dependency order', async () => {
    const destroyed: string[] = [];
    const kernel = createKernel<Ctx>()
      .use(tracked('top', ['mid'], destroyed, 'onDestroy'))
      .use(tracked('mid', ['bottom'], destroyed, 'onDestroy'))
      .use(tracked('bottom', [], destroyed, 'onDestroy'));

    await kernel.init();
    await kernel.destroy();

    expect(destroyed).toEqual(['top', 'mid', 'bottom']);
  });

  it('still destroys everything when init() failed on a missing dependency', async () => {
    const destroyed: string[] = [];
    const kernel = createKernel<Ctx>()
      .use(tracked('broken', ['ghost'], destroyed, 'onDestroy'))
      .use(tracked('solid', [], destroyed, 'onDestroy'));

    // resolve() cannot succeed on this graph, so destroy() must fall back to
    // registration order rather than throwing and stranding the kernel.
    await expect(kernel.init()).rejects.toThrow();

    await expect(kernel.destroy()).resolves.toBeUndefined();
    expect(kernel.isDestroyed()).toBe(true);
    expect(destroyed.sort()).toEqual(['broken', 'solid']);
  });
});

describe('kernel regression: F2 - plugin lifecycle events fire on init/destroy', () => {
  it('emits plugin:init for every plugin during kernel.init()', async () => {
    const kernel = createKernel<Ctx>();
    const initEvents: string[] = [];
    const destroyEvents: string[] = [];

    kernel.on('plugin:init', (p) => initEvents.push(p.name));
    kernel.on('plugin:destroy', (p) => destroyEvents.push(p.name));

    kernel.use(tracked('alpha', [], [], 'onInit'));
    kernel.use(tracked('beta', [], [], 'onInit'));

    await kernel.init();
    expect(initEvents).toEqual(['alpha', 'beta']);

    await kernel.destroy();
    expect(destroyEvents).toEqual(['beta', 'alpha']);
  });

  it('does not emit plugin:init for a plugin whose onInit threw', async () => {
    const kernel = createKernel<Ctx>({ errorStrategy: 'isolate' });
    const initEvents: string[] = [];
    kernel.on('plugin:init', (p) => initEvents.push(p.name));

    kernel.use(tracked('good', [], [], 'onInit'));
    kernel.use({
      name: 'bad',
      version: '1.0.0',
      install() {},
      onInit() {
        throw new Error('boom');
      }
    });

    await kernel.init();
    expect(initEvents).toEqual(['good']);
  });

  it('emits plugin:init exactly once for a dynamically added plugin', async () => {
    const kernel = createKernel<Ctx>();
    await kernel.init();

    const initEvents: string[] = [];
    kernel.on('plugin:init', (p) => initEvents.push(p.name));

    kernel.use(tracked('dynamic', [], [], 'onInit'));
    await kernel.waitForPlugin('dynamic');

    expect(initEvents).toEqual(['dynamic']);
  });
});

describe('kernel regression: F3 - a throwing use() leaves no trace', () => {
  it('rolls back registration when dependency validation fails', async () => {
    const kernel = createKernel<Ctx>();
    await kernel.init();

    const sideEffect = vi.fn();
    const bad = {
      name: 'needs-missing',
      version: '1.0.0',
      dependencies: ['does-not-exist'],
      install: sideEffect,
      onInit() {}
    } as unknown as Plugin<Ctx>;

    expect(() => kernel.use(bad)).toThrow(/Missing dependency/);

    expect(kernel.hasPlugin('needs-missing')).toBe(false);
    expect('needs-missing' in kernel.getDependencyGraph()).toBe(false);
    expect(sideEffect).not.toHaveBeenCalled();
  });

  it('leaves the name reusable after a rejected registration', async () => {
    const kernel = createKernel<Ctx>();
    await kernel.init();

    const bad = {
      name: 'reusable',
      version: '1.0.0',
      dependencies: ['ghost'],
      install() {},
      onInit() {}
    } as unknown as Plugin<Ctx>;

    expect(() => kernel.use(bad)).toThrow();

    // Previously this threw "already registered", locking the name forever.
    expect(() => kernel.use(tracked('reusable', [], [], 'onInit'))).not.toThrow();
    expect(kernel.hasPlugin('reusable')).toBe(true);
  });

  it('rolls back when install() itself throws', async () => {
    const kernel = createKernel<Ctx>();
    await kernel.init();

    const exploding = {
      name: 'bad-install',
      version: '1.0.0',
      install() {
        throw new Error('install exploded');
      },
      onInit() {}
    } as unknown as Plugin<Ctx>;

    expect(() => kernel.use(exploding)).toThrow('install exploded');
    expect(kernel.hasPlugin('bad-install')).toBe(false);
    expect('bad-install' in kernel.getDependencyGraph()).toBe(false);
  });
});

describe('kernel regression: F9 - unregister() never leaks an unhandled rejection', () => {
  it('swallows a rejecting onDestroy instead of crashing the process', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const kernel = createKernel<Ctx>({ errorStrategy: 'isolate' });
      kernel.use({
        name: 'leaky',
        version: '1.0.0',
        install() {},
        onInit() {},
        onDestroy() {
          return Promise.reject(new Error('cleanup failed'));
        }
      });

      await kernel.init();
      expect(kernel.unregister('leaky')).toBe(true);

      // Let the microtask queue and the unhandledRejection hook run.
      await new Promise((r) => setTimeout(r, 20));
      expect(unhandled).toEqual([]);

      await kernel.destroy();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('swallows a synchronously throwing onDestroy and still runs teardown', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      let ran = false;
      const kernel = createKernel<Ctx>();
      kernel.use({
        name: 'thrower',
        version: '1.0.0',
        install() {},
        onInit() {},
        onDestroy() {
          ran = true;
          throw new Error('sync cleanup failed');
        }
      });

      await kernel.init();
      expect(() => kernel.unregister('thrower')).not.toThrow();

      await new Promise((r) => setTimeout(r, 20));
      expect(ran).toBe(true);
      expect(unhandled).toEqual([]);

      await kernel.destroy();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('kernel regression: F10 - retrying init() does not re-initialise', () => {
  it('does not re-run onInit on plugins that already succeeded', async () => {
    const kernel = createKernel<Ctx>({ errorStrategy: 'collect' });

    const inits: string[] = [];
    const acquired: string[] = [];

    kernel.use({
      name: 'db',
      version: '1.0.0',
      install() {},
      onInit() {
        inits.push('db');
        acquired.push('db-connection');
      }
    });
    kernel.use({
      name: 'broken',
      version: '1.0.0',
      install() {},
      onInit() {
        throw new Error('cannot connect');
      }
    });

    await expect(kernel.init()).rejects.toThrow(AggregateError);
    expect(inits).toEqual(['db']);
    expect(acquired).toHaveLength(1);

    // Retrying must not acquire a second connection and leak the first.
    await expect(kernel.init()).rejects.toThrow(AggregateError);
    expect(inits).toEqual(['db']);
    expect(acquired).toHaveLength(1);

    await kernel.destroy();
  });

  it('retries only the plugin that actually failed', async () => {
    const kernel = createKernel<Ctx>({ errorStrategy: 'collect' });
    const attempts: string[] = [];

    kernel.use({
      name: 'stable',
      version: '1.0.0',
      install() {},
      onInit() {
        attempts.push('stable');
      }
    });

    let brokenAttempts = 0;
    kernel.use({
      name: 'flaky',
      version: '1.0.0',
      install() {},
      onInit() {
        attempts.push('flaky');
        brokenAttempts += 1;
        if (brokenAttempts === 1) throw new Error('first attempt fails');
      }
    });

    await expect(kernel.init()).rejects.toThrow(AggregateError);

    // Second attempt succeeds for 'flaky'; 'stable' must not run again.
    await kernel.init();
    expect(attempts).toEqual(['stable', 'flaky', 'flaky']);
    expect(kernel.isInitialized()).toBe(true);

    await kernel.destroy();
  });
});
describe('kernel: unregister() of an initializing plugin', () => {
  it('swallows a rejecting onDestroy run after the pending init settles', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const destroy = vi.fn(() => Promise.reject(new Error('cleanup failed')));
      const kernel = createKernel<Ctx>();
      await kernel.init();

      // Registered after init(): the kernel starts its onInit right away.
      kernel.use({
        name: 'slow',
        version: '1.0.0',
        install() {},
        async onInit() {
          await new Promise((r) => setTimeout(r, 10));
        },
        onDestroy: destroy
      });

      expect(kernel.unregister('slow')).toBe(true);

      await new Promise((r) => setTimeout(r, 40));
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(unhandled).toEqual([]);

      await kernel.destroy();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('kernel: reload() of a plugin that is not ready', () => {
  it('does not run any hook before the kernel has initialized', async () => {
    const kernel = createKernel<Ctx>();
    const init = vi.fn();
    const destroy = vi.fn();
    kernel.use({
      name: 'not-ready',
      version: '1.0.0',
      install() {},
      onInit: init,
      onDestroy: destroy
    });

    await kernel.reload('not-ready');

    expect(init).not.toHaveBeenCalled();
    expect(destroy).not.toHaveBeenCalled();
  });
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('kernel regression: destroy() during init()', () => {
  it('waits for init() to settle instead of interleaving with it', async () => {
    const log: string[] = [];
    const gate = deferred();
    const kernel = createKernel<Ctx>()
      .use({
        name: 'a',
        version: '1.0.0',
        install() {},
        async onInit() {
          log.push('init:a');
          await gate.promise;
        },
        onDestroy: () => void log.push('destroy:a')
      })
      .use(tracked('b', ['a'], log, 'onInit'));

    const init = kernel.init();
    const destroy = kernel.destroy();
    gate.resolve();
    await Promise.all([init, destroy]);

    expect(log).toEqual(['init:a', 'b', 'destroy:a']);
    expect(kernel.isDestroyed()).toBe(true);
    expect(kernel.isInitialized()).toBe(false);
  });

  it('still tears down when the init() it waited for fails', async () => {
    const destroyed: string[] = [];
    const gate = deferred();
    const kernel = createKernel<Ctx>({ errorStrategy: 'fail-fast' })
      .use({
        name: 'a',
        version: '1.0.0',
        install() {},
        async onInit() {
          await gate.promise;
          throw new Error('boom');
        },
        onDestroy: () => void destroyed.push('a')
      })
      .use(tracked('b', ['a'], destroyed, 'onDestroy'));

    const init = kernel.init();
    const destroy = kernel.destroy();
    gate.resolve();

    await expect(init).rejects.toThrow('boom');
    await destroy;
    expect(destroyed).toEqual(['b', 'a']);
    expect(kernel.isDestroyed()).toBe(true);
  });
});

describe('kernel regression: overlapping destroy() calls', () => {
  it('run every onDestroy and onAfterDestroy once', async () => {
    const onDestroy = vi.fn();
    const onAfterDestroy = vi.fn();
    const gate = deferred();
    const kernel = createKernel<Ctx>({
      onBeforeDestroy: () => gate.promise,
      onAfterDestroy
    }).use({ name: 'db', version: '1.0.0', install() {}, onDestroy });
    await kernel.init();

    const calls = [kernel.destroy(), kernel.destroy()];
    gate.resolve();
    await Promise.all(calls);

    expect(onDestroy).toHaveBeenCalledTimes(1);
    expect(onAfterDestroy).toHaveBeenCalledTimes(1);
  });

  it('can be retried after a failed destroy()', async () => {
    const onDestroy = vi.fn();
    let fail = true;
    const kernel = createKernel<Ctx>({
      onBeforeDestroy() {
        if (fail) {
          fail = false;
          throw new Error('hook failed');
        }
      }
    }).use({ name: 'db', version: '1.0.0', install() {}, onDestroy });
    await kernel.init();

    await expect(kernel.destroy()).rejects.toThrow('hook failed');
    await kernel.destroy();

    expect(onDestroy).toHaveBeenCalledTimes(1);
    expect(kernel.isDestroyed()).toBe(true);
  });
});
