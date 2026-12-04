# @oxog/plugin

[![npm version](https://badge.fury.io/js/%40oxog%2Fplugin.svg)](https://www.npmjs.com/package/@oxog/plugin)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

> Micro-kernel plugin system for the @oxog ecosystem with typed events, lifecycle hooks, and dependency resolution.

**@oxog/plugin** is the heart of the @oxog ecosystem. It provides the core micro-kernel implementation that all other @oxog packages build upon.

## Features

- **Plugin Lifecycle** - `install` → `init` → `destroy` with full async support
- **Typed Events** - Type-safe event bus for inter-plugin communication
- **Dependency Resolution** - Automatic topological sorting of plugins
- **Error Boundaries** - Configurable strategies: isolate, fail-fast, collect
- **Context Management** - Shared state between plugins
- **Dynamic Plugins** - Add, remove, replace, and reload at runtime
- **Fluent API** - Chainable method calls
- **Zero Dependencies** - The few `@oxog/types` pieces it uses are bundled in
- **Universal** - Works in Node.js >= 18 and modern browsers
- **Tiny Bundle** - < 4KB gzipped core, < 6KB total

## Installation

```bash
npm install @oxog/plugin
```

## Quick Start

```typescript
import { createKernel } from '@oxog/plugin';
import type { Plugin } from '@oxog/plugin';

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
```

## Documentation

For full documentation, examples, and API reference, visit [plugin.oxog.dev](https://plugin.oxog.dev).

### Examples

- [01 - Basic Kernel](./examples/01-basic-kernel)
- [02 - Plugin Registration](./examples/02-plugin-registration)
- [03 - Lifecycle Hooks](./examples/03-lifecycle-hooks)
- [04 - Typed Events](./examples/04-typed-events)
- [05 - Wildcard Events](./examples/05-wildcard-events)
- [06 - Dependencies](./examples/06-dependencies)
- [07 - Error Handling](./examples/07-error-handling)
- [08 - Context Sharing](./examples/08-context-sharing)
- [09 - Plugin Factories](./examples/09-plugin-factories)
- [10 - Dynamic Plugins](./examples/10-dynamic-plugins)
- [11 - Plugin Queries](./examples/11-plugin-queries)
- [12 - Kernel Events](./examples/12-kernel-events)
- [13 - Error Strategies](./examples/13-error-strategies)
- [14 - Replace & Reload](./examples/14-replace-reload)
- [15 - Real-World App](./examples/15-real-world-app)

## API Reference

### `createKernel<TContext, TEvents>(options?)`

Creates a new micro-kernel instance.

**Options:**
- `context` - Initial shared context
- `errorStrategy` - 'isolate' | 'fail-fast' | 'collect'
- `onError` - Global error handler
- `onBeforeInit`, `onAfterInit` - Init lifecycle hooks
- `onBeforeDestroy`, `onAfterDestroy` - Destroy lifecycle hooks

**Returns:** `KernelInstance<TContext, TEvents>`

**Typed events:** with an event map, `on()`, `once()`, `off()` and `emit()` accept only your
events plus the built-in kernel events (`plugin:install`, `plugin:init`, `plugin:destroy`,
`plugin:error`, `kernel:init`, `kernel:ready`, `kernel:destroy`, `kernel:destroyed`), so a typo
is a type error:

```typescript
const kernel = createKernel<{}, { 'user:login': { userId: string } }>();
kernel.on('user:login', (p) => p.userId); // ok
kernel.on('user:logn', () => {});         // type error
```

Without an event map (`createKernel()`), or with a map that has a string index signature
(such as `interface Events extends EventMap`), any event name is accepted.

**Known looseness:** `KernelInstance` has a `[key: string]: any` index signature so plugins can
attach APIs in `install()` (`kernel.db = ...`). As a side effect, any property name type-checks on
a kernel, including misspelled method names (`kernel.initt()`), and plugin-added properties are
typed `any`. Removing it would be a breaking change, so it stays for now.

**Errors:** dependency problems throw `PluginError`. For a circular dependency the message lists
the cycle (`Circular dependency detected: a -> b -> a`), `pluginName` is a plugin in the cycle and
`context.cycle` holds the cycle as an array.

**Errors thrown by your callbacks:** a failing `onInit` or `onDestroy` goes to the plugin's and the
kernel's `onError`; under `fail-fast` `init()` and `destroy()` also reject with it (under `collect`,
`init()` rejects with an `AggregateError`), a throwing lifecycle hook (`onBeforeInit`,
`onBeforeDestroy`, ...) rejects its call, and `destroy()` always finishes destroying every plugin
before it rejects. Errors nobody can catch (event handlers, since `emit()` never throws, a throwing
`onError`, and an `isolate` or `unregister()` failure with no `onError` at all) are printed with
`console.error`, prefixed `[@oxog/plugin]`.

### KernelInstance Methods

| Method | Description |
|--------|-------------|
| `use(plugin)` | Register a plugin |
| `useAll(plugins[])` | Register multiple plugins |
| `init()` | Initialize all plugins |
| `destroy()` | Destroy all plugins |
| `waitForPlugin(name)` | Wait for plugin initialization |
| `waitForAll()` | Wait for all pending inits |
| `getPlugin(name)` | Get a plugin by name |
| `hasPlugin(name)` | Check if plugin exists |
| `listPlugins()` | Get all plugins |
| `getPluginNames()` | Get all plugin names |
| `getDependencyGraph()` | Get dependency graph |
| `on(event, handler)` | Subscribe to event |
| `once(event, handler)` | Subscribe once |
| `emit(event, payload)` | Emit event |
| `off(event, handler)` | Unsubscribe |
| `onWildcard(handler)` | Subscribe to all events |
| `onPattern(pattern, handler)` | Subscribe to pattern |
| `getContext()` | Get shared context |
| `updateContext(partial)` | Shallow update context |
| `deepUpdateContext(partial)` | Deep merge context |
| `unregister(name)` | Remove plugin |
| `replace(plugin)` | Replace plugin |
| `reload(name)` | Reload plugin |

## Plugin Interface

```typescript
interface Plugin<TContext> {
  name: string;
  version: string;
  dependencies?: string[];

  install(kernel: Kernel<TContext>): void;
  onInit?(context: TContext): MaybePromise<void>;
  onDestroy?(): MaybePromise<void>;
  onError?(error: Error): void;
}
```

## License

[MIT](LICENSE) © Ersin Koç

## Links

- [GitHub](https://github.com/ersinkoc/plugin)
- [Website](https://plugin.oxog.dev)
- [Documentation](https://plugin.oxog.dev)
- [npm](https://www.npmjs.com/package/@oxog/plugin)

---

Made with ❤️ by Ersin Koç
