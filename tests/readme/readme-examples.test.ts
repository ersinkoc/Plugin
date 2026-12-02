/**
 * README examples, verbatim. Every ```typescript block of README.md is reproduced
 * below between `README` markers (the `import` lines are hoisted to the top of this
 * file and point at the package source) and run, or, for the `Plugin` interface
 * listing, compiled and compared with the exported `Plugin` type. A line the README
 * marks `// type error` is preceded here by `// @ts-expect-error`, so `npm run
 * typecheck` proves it is one; the drift guard ignores those marker lines.
 *
 * The drift guard at the bottom fails when the README changes without this file, and
 * checks that every name a README block imports is exported by the package entry.
 */
/* eslint-disable @typescript-eslint/no-empty-object-type -- the README passes `{}` as the context type */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createKernel } from '../../src/index';
import type { Plugin } from '../../src/index';
import type { EventMap, Kernel, MaybePromise } from '../../src/index';
import type { Plugin as ExportedPlugin } from '../../src/index';

afterEach(() => {
  vi.restoreAllMocks();
});

function captureLogs(): unknown[][] {
  const logs: unknown[][] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logs.push(args);
  });
  return logs;
}

describe('README examples', () => {
  it('Quick Start', async () => {
    const logs = captureLogs();
    // README:begin
    // Create a kernel
    const kernel = createKernel();

    // Define a plugin
    const loggerPlugin: Plugin = {
      name: 'logger',
      version: '1.0.0',
      install(kernel) {
        kernel.log = (...args: unknown[]) => console.log('[LOG]', ...args);
      }
    };

    // Register and initialize
    kernel.use(loggerPlugin);
    await kernel.init();

    // Use the plugin
    kernel.log('Hello, World!');

    // Cleanup
    await kernel.destroy();
    // README:end
    expect(logs).toEqual([['[LOG]', 'Hello, World!']]);
    expect(kernel.isDestroyed()).toBe(true);
  });

  it('Typed events', async () => {
    // README:begin
    const kernel = createKernel<{}, { 'user:login': { userId: string } }>();
    kernel.on('user:login', (p) => p.userId); // ok
    // @ts-expect-error -- the README's "type error": the name is not in the event map
    kernel.on('user:logn', () => {});         // type error
    // README:end
    const seen: string[] = [];
    kernel.on('user:login', (p) => {
      seen.push(p.userId);
    });
    await kernel.init();
    kernel.emit('user:login', { userId: 'u1' });
    expect(seen).toEqual(['u1']);
    // @ts-expect-error -- a payload of the wrong shape is a type error too
    kernel.emit('user:login', { id: 'u1' });
    // Built-in kernel events stay available
    const destroyed = vi.fn();
    kernel.on('kernel:destroyed', destroyed);
    await kernel.destroy();
    expect(destroyed).toHaveBeenCalledTimes(1);

    // Without an event map any name is accepted
    const loose = createKernel();
    loose.on('user:logn', () => {});
    // ...nor with a map that has a string index signature
    interface Events extends EventMap {
      'user:login': { userId: string };
    }
    const indexed = createKernel<{}, Events>();
    indexed.on('user:logn', () => {});
  });

  it('Plugin Interface (compiled and compared with the exported type)', () => {
    // README:begin
    interface Plugin<TContext> {
      name: string;
      version: string;
      dependencies?: string[];

      install(kernel: Kernel<TContext>): void;
      onInit?(context: TContext): MaybePromise<void>;
      onDestroy?(): MaybePromise<void>;
      onError?(error: Error): void;
    }
    // README:end
    type Ctx = { env: string };
    type Exported = ExportedPlugin<Ctx>;
    // The README's listing and the exported type accept each other's plugins
    expectTypeOf<Plugin<Ctx>>().toExtend<Exported>();
    expectTypeOf<Exported>().toExtend<Omit<Plugin<Ctx>, 'dependencies'>>();
    expectTypeOf<Exported['dependencies']>().toEqualTypeOf<readonly string[] | undefined>();
    const plugin: Plugin<Ctx> = { name: 'p', version: '1.0.0', install() {} };
    const kernel = createKernel<Ctx>({ context: { env: 'test' } });
    kernel.use(plugin);
    expect(kernel.hasPlugin('p')).toBe(true);
  });
});

describe('README drift guard', () => {
  const readme = readFileSync(resolve(process.cwd(), 'README.md'), 'utf8');
  const source = readFileSync(resolve(process.cwd(), 'tests/readme/readme-examples.test.ts'), 'utf8');
  const blocks = [...readme.matchAll(/```(?:typescript|ts|tsx|js|javascript)\n([\s\S]*?)```/g)].map(
    (m) => m[1]!,
  );
  /** `import` lines of the package (they are hoisted to the top of this file). */
  const IMPORT = /^import (?:type )?\{[^}]*\} from '(@oxog\/plugin)';$/gm;
  const normalize = (text: string) =>
    text
      .replace(IMPORT, '')
      .replace(/^\s*\/\/ @ts-expect-error\b.*$/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
  /** README blocks that are not code to run, each with the reason (none so far). */
  const FRAGMENTS = new Map<string, string>();
  /** Every README import of the package, in order. */
  const README_IMPORTS = [
    "import { createKernel } from '@oxog/plugin';",
    "import type { Plugin } from '@oxog/plugin';",
  ];
  const imports = blocks.flatMap((block) => [...block.matchAll(IMPORT)].map((m) => m[0]));

  it('every README example is reproduced verbatim in this file', () => {
    const reproduced = [...source.matchAll(/\/\/ README:begin\n([\s\S]*?)\/\/ README:end/g)].map(
      (m) => normalize(m[1]!),
    );
    const code = blocks.map(normalize).filter((text) => text !== '');
    expect(code.filter((text) => FRAGMENTS.has(text))).toEqual([...FRAGMENTS.keys()]);
    for (const text of code) {
      if (!FRAGMENTS.has(text)) expect(reproduced, text.slice(0, 60)).toContain(text);
    }
    expect(reproduced).toHaveLength(code.length - FRAGMENTS.size);
  });

  it('README imports of the package are the recorded ones', () => {
    expect(imports).toEqual(README_IMPORTS);
  });

  it('every value a README block imports is exported by the package entry', async () => {
    const entry = (await import('../../src/index')) as Record<string, unknown>;
    for (const text of imports) {
      if (text.startsWith('import type ')) continue;
      for (const name of /\{([^}]*)\}/.exec(text)![1]!.split(',').map((n) => n.trim())) {
        expect(entry, name).toHaveProperty(name);
      }
    }
    // The names the API Reference tables document exist on a kernel
    const kernel = createKernel();
    for (const method of [...readme.matchAll(/^\| `(\w+)\(/gm)].map((m) => m[1]!)) {
      expect(kernel[method], method).toBeTypeOf('function');
    }
  });
});
