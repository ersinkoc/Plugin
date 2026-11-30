/**
 * Regression tests for the dependency-resolver and context-manager defects
 * found in the audit.
 *
 * F6 - getGraph() handed out the resolver's live internal arrays.
 * F7 - resolve() was O(V*E) because each dequeue rescanned every dependency
 *      list; it now uses a reverse adjacency index and a head-pointer queue.
 * F8 - update()/deepUpdate() replaced the context object, detaching every
 *      plugin that kept the reference it received in onInit.
 */

import { describe, it, expect } from 'vitest';
import { DependencyResolver } from '../../src/dependency-resolver';
import { ContextManager } from '../../src/context-manager';
import { createKernel } from '../../src/index';
import type { Plugin } from '@oxog/types';

describe('dependency resolver regression: F6 - getGraph() returns a snapshot', () => {
  it('does not let a caller mutate the internal graph', () => {
    const r = new DependencyResolver();
    r.addPlugin('database', []);
    r.addPlugin('api', ['database']);

    const graph = r.getGraph();
    graph.api!.push('does-not-exist');

    expect(r.getGraph().api).toEqual(['database']);
    expect(() => r.resolve()).not.toThrow();
  });

  it('ignores mutation of the caller array passed to addPlugin', () => {
    const r = new DependencyResolver();
    const deps = ['database'];
    r.addPlugin('api', deps);

    deps.push('injected');

    expect(r.getGraph().api).toEqual(['database']);
  });

  it('returns independent objects from successive calls', () => {
    const r = new DependencyResolver();
    r.addPlugin('a', ['b']);

    const g1 = r.getGraph();
    const g2 = r.getGraph();
    g1.a!.push('mutated');

    expect(g2.a).toEqual(['b']);
  });

  it('still reads back the same graph it was given', () => {
    const r = new DependencyResolver();
    r.addPlugin('database', []);
    r.addPlugin('api', ['database']);

    expect(r.getGraph()).toEqual({ database: [], api: ['database'] });
  });

  it('kernel.getDependencyGraph() cannot corrupt a later init()', async () => {
    const kernel = createKernel();
    kernel.use({ name: 'database', version: '1.0.0', install() {} } as Plugin);
    kernel.use({
      name: 'api',
      version: '1.0.0',
      dependencies: ['database'],
      install() {}
    } as Plugin);

    kernel.getDependencyGraph().api!.push('phantom');

    await expect(kernel.init()).resolves.toBeUndefined();
    expect(kernel.isInitialized()).toBe(true);
    await kernel.destroy();
  });
});

describe('dependency resolver regression: F7 - resolve() scales linearly', () => {
  function chain(n: number): DependencyResolver {
    const r = new DependencyResolver();
    for (let i = 0; i < n; i++) {
      r.addPlugin(`p${i}`, i === 0 ? [] : [`p${i - 1}`]);
    }
    return r;
  }

  it('resolves a long chain in exact dependency order', () => {
    const order = chain(500).resolve();
    expect(order).toHaveLength(500);
    expect(order[0]).toBe('p0');
    expect(order[order.length - 1]).toBe('p499');
  });

  it('keeps a wide fan-in graph topologically ordered', () => {
    const r = new DependencyResolver();
    r.addPlugin('root', []);
    for (let i = 0; i < 20; i++) r.addPlugin(`mid${i}`, ['root']);
    r.addPlugin(
      'top',
      Array.from({ length: 20 }, (_, i) => `mid${i}`)
    );

    const order = r.resolve();
    const pos = new Map(order.map((n, i) => [n, i]));

    expect(order).toHaveLength(22);
    expect(pos.get('root')!).toBeLessThan(pos.get('mid0')!);
    expect(pos.get('mid19')!).toBeLessThan(pos.get('top')!);
  });

  it('resolves a 4000 node chain far faster than the old quadratic scan', () => {
    const r = chain(4000);

    // Warm up so JIT compilation is not charged to the measurement.
    for (let i = 0; i < 3; i++) r.resolve();

    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      r.resolve();
      samples.push(performance.now() - started);
    }
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];

    // Reference points measured with the identical script (.temp_files):
    //   pre-fix  O(V*E): ~364 ms      post-fix O(V+E): ~4.4 ms
    // The ceiling sits ~34x above the fixed implementation, so it tolerates a
    // far slower CI machine, while still failing loudly on a quadratic
    // regression.
    expect(median).toBeLessThan(150);
  });

  it('still detects cycles', () => {
    const r = new DependencyResolver();
    r.addPlugin('a', ['b']);
    r.addPlugin('b', ['a']);
    expect(() => r.resolve()).toThrow(/Circular dependency/);
  });

  it('resolves an empty graph', () => {
    expect(new DependencyResolver().resolve()).toEqual([]);
  });
});

describe('context manager regression: F8 - the context object keeps its identity', () => {
  it('updates the original object in place', () => {
    const initial = { a: 1 };
    const m = new ContextManager<{ a: number }>(initial);

    m.update({ a: 2 });

    expect(m.get().a).toBe(2);
    expect(initial.a).toBe(2);
    expect(m.get()).toBe(initial);
  });

  it('keeps identity for deep updates too', () => {
    const initial = { cfg: { a: 1, b: 2 } };
    const m = new ContextManager<{ cfg: { a: number; b: number } }>(initial);

    m.deepUpdate({ cfg: { a: 10 } });

    expect(m.get()).toBe(initial);
    expect(m.get().cfg).toEqual({ a: 10, b: 2 });
  });

  it('a plugin holding the onInit context stays in sync with the kernel', async () => {
    const kernel = createKernel<{ hits: number }>({ context: { hits: 0 } });
    let held: { hits: number } | null = null;

    kernel.use({
      name: 'counter',
      version: '1.0.0',
      install() {},
      onInit(ctx) {
        held = ctx;
      }
    } as Plugin<{ hits: number }>);

    await kernel.init();
    kernel.updateContext({ hits: 5 });

    expect(held!.hits).toBe(5);

    // The plugin writing through its own reference must reach the kernel.
    held!.hits = 99;
    expect(kernel.getContext().hits).toBe(99);

    await kernel.destroy();
  });

  it('still replaces nested objects on a shallow update', () => {
    const m = new ContextManager<{ cfg: { a: number; b: number } }>({
      cfg: { a: 1, b: 2 }
    });

    m.update({ cfg: { a: 9 } as never });

    expect(m.get().cfg).toEqual({ a: 9 });
  });

  it('treats an empty update as a no-op that preserves identity', () => {
    const initial = { a: 1 };
    const m = new ContextManager<{ a: number }>(initial);

    m.update({});
    m.deepUpdate({});

    expect(m.get()).toBe(initial);
    expect(m.get()).toEqual({ a: 1 });
  });
});