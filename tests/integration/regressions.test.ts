import { describe, it, expect, vi } from 'vitest';
import { KernelInstance } from '../../src/kernel';
import type { Plugin } from '../../src/types';

describe('regressions', () => {
  it('cleans up a plugin unregistered while its onInit is still running', async () => {
    const kernel = new KernelInstance();
    let allocated = false;
    const slow: Plugin<unknown> = {
      name: 'slow',
      version: '1.0.0',
      install: () => {},
      onInit: async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        allocated = true;
      },
      onDestroy: async () => {
        allocated = false;
      },
    };

    await kernel.init();
    kernel.use(slow);
    kernel.unregister('slow');
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(allocated).toBe(false);
    expect(kernel.getPlugin('slow')).toBeUndefined();
  });

  it('rejects a plugin with a missing dependency added after init', async () => {
    const kernel = new KernelInstance();
    const onInit = vi.fn();
    await kernel.init();

    let failure: unknown;
    try {
      kernel.use({
        name: 'dependent',
        version: '1.0.0',
        dependencies: ['missing'],
        install: () => {},
        onInit,
      });
      await kernel.waitForPlugin('dependent');
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(String((failure as Error).message)).toMatch(/missing/);
    expect(onInit).not.toHaveBeenCalled();
  });
});

describe('destroy during late plugin initialization', () => {
  it('does not leave resources allocated by an in-flight onInit', async () => {
    const kernel = new KernelInstance();
    let allocated = false;
    const onDestroy = vi.fn(async () => {
      allocated = false;
    });
    await kernel.init();
    kernel.use({
      name: 'slow',
      version: '1.0.0',
      install: () => {},
      onInit: async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        allocated = true;
      },
      onDestroy,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));

    await kernel.destroy();
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(allocated).toBe(false);
    expect(onDestroy).toHaveBeenCalledTimes(1);
  });
});
