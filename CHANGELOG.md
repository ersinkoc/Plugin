# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed
- `destroy()` stopped halfway when `onBeforeDestroy` threw, or (under `fail-fast`) when a plugin's `onDestroy` threw: the remaining plugins were never destroyed, event listeners stayed attached, `onAfterDestroy` never ran and the kernel stayed in the `Destroying` state. It now destroys every plugin, clears the listeners and runs `onAfterDestroy`, then rejects with the first error.
- A plugin's `onDestroy` that failed during `unregister()` or `unregisterAsync()` was silently ignored. It now goes to the plugin's and the kernel's `onError`, like a failure in `destroy()` (printed with `console.error` when neither exists); `unregisterAsync()` still resolves `true`.
- Errors nobody could catch vanished without a trace: an event handler that threw or rejected (the docs said they were "caught and logged"), an `onError` handler that threw or rejected, and a plugin failure under `isolate` with no `onError` at all. They are now printed with `console.error`, prefixed `[@oxog/plugin]`; `emit()` still never throws and the other handlers still run.

## [1.2.5] - 2026-12-04

### Fixed
- `updateContext()` and `deepUpdateContext()` wrote an own `__proto__` key (as `JSON.parse` creates for configuration read from a file or a request) by assignment, which replaced the prototype of the context, or of a nested object, instead of adding a field: `updateContext(JSON.parse('{"__proto__":{"isAdmin":true}}'))` made `context.isAdmin` read `true` while the key itself disappeared. Such keys are now stored as ordinary fields, and the deep merge only merges into the target's own properties.
- `kernel.emit()` ignored an event handler that threw, as documented ("errors are isolated"), but an async handler (`on`, `once`, `onWildcard`, `onPattern`) that rejected escaped as an unhandled promise rejection, which stops the process on Node 15 and later. Such rejections are now ignored like a throw.
- A plugin's `onError` or the kernel's global `onError` that threw was ignored, but an async one that rejected (for example while reporting the error to a remote service) became an unhandled promise rejection, even under the `isolate` strategy. It is now ignored like a throw.

## [1.2.4] - 2026-12-03

### Fixed
- `deepUpdateContext()` assigns a `Date`, `Map`, `Set` or class instance as is. It copied the object's own properties into a plain object, so a service put in the context lost its methods (`kernel.deepUpdateContext({ services: { db } })` replacing an existing `db` left an object without `query()`), and a `Date` or `Map` became `{}`. Plain objects are still merged recursively.

## [1.2.3] - 2026-12-02

### Documentation
- Every README example is tested: `tests/readme/readme-examples.test.ts` runs the Quick Start verbatim against the sources, type-checks the typed-events example (its `// type error` line is a `@ts-expect-error`), compiles the `Plugin` interface listing against the exported type, and fails when a README block changes without it.

## [1.2.2] - 2026-12-02

### Fixed
- `unregister()` / `unregisterAsync()` of a plugin whose `onInit` was still running inside `init()` never called its `onDestroy`, so whatever `onInit` set up was never released. They now wait for that `onInit` to finish (or fail) and then call `onDestroy` once; `unregisterAsync()` resolves after it. A retried `init()` no longer initializes the plugin again.
- `unregisterAsync()` racing `destroy()` could call a plugin's `onDestroy` twice when it was slow (async). The plugin is now removed from the kernel as soon as `unregisterAsync()` starts, as `unregister()` already did, so `destroy()` no longer sees it; `hasPlugin()` returns `false` from that point. Registering the same name again during that time no longer loses track of the new plugin's initialization in `waitForPlugin()`.
- `replace()` dropped the dependency of every plugin that depended on the replaced one, so `destroy()` could tear the replacement down before its dependents. Dependents now keep depending on the replacement, and a replacement that would close a dependency cycle is rejected with a circular-dependency error.
- Unregistering a plugin and registering it again with `use()` had the same problem: plugins that declare it in `dependencies` lost that dependency, so they could be initialized after it or destroyed after it. Registering a plugin now restores the dependency for every registered plugin that declares it, and a registration that would close a cycle that way is rejected. While the plugin is unregistered, its dependents still do not depend on it (`getDependencyGraph()` omits it), as before.

## [1.2.1] - 2026-12-02

### Fixed
- Calling `destroy()` while `init()` was still running tore plugins down mid-initialization; `init()` then carried on, ran `onInit` on plugins that had already been destroyed, and left the kernel reporting itself as initialized rather than destroyed. `destroy()` now waits for the running `init()` to finish (or fail) and then destroys everything as usual.
- Overlapping `destroy()` calls (for example from both a `SIGINT` and a `SIGTERM` handler) ran every plugin's `onDestroy`, and `onAfterDestroy`, once per call. They now share a single teardown; a `destroy()` that fails can still be retried.
- Cancelling a `once()` subscription through the unsubscribe function it returned left a stale entry behind, so a later `off(event, handler)` for the same handler registered with `on()` did nothing and the handler kept firing.

## [1.2.0] - 2026-12-02

### Changed
- No runtime dependencies: `@oxog/types` is bundled into the build, JavaScript and type declarations alike, so installing `@oxog/plugin` installs nothing else. The public API and its types are unchanged; `PluginError`, `Kernel`, `MaybePromise`, `Unsubscribe` and `EventMap` are still exported, now from this package's own declarations.
- `PluginError` exported by `@oxog/plugin` is now a bundled copy of the class from `@oxog/types`. Errors thrown by the kernel are instances of it, so `instanceof PluginError` with `PluginError` imported from `@oxog/plugin` keeps working, but `instanceof` against `PluginError` (or `OxogError`, or `isPluginError()`) from `@oxog/types` is false for them. Check `error.name === 'PluginError'` or `error.code === 'PLUGIN_ERROR'` when mixing the two packages. The interfaces (`Kernel`, `Plugin`) stay structural, so upstream `@oxog/types` plugins and kernels are still accepted.
- `engines.node` is `>=18` (was `>=18.0.0`, same range).

### Internal
- Tooling: adopted oxog-standard (TypeScript 5.9, the shared ESLint 10 config with type-aware rules for `src` and `tests`, the managed package check with publint, attw and packed-archive type and smoke tests, the managed CI and tag-triggered publish workflows).

## [1.1.1] - 2026-12-01

### Fixed
- On a kernel with an explicit event map (`createKernel<Ctx, Events>()`), `on()`, `once()`, `off()` and `emit()` accepted any event name, so typos such as `'user:logn'` compiled. They now accept only your events plus the built-in kernel events (`plugin:*`, `kernel:*`). Kernels without an event map, or with a map that has a string index signature (e.g. `interface Events extends EventMap`), still accept any name, and a typed kernel is still assignable to `Kernel` from `@oxog/types`. Code that emitted or subscribed to events missing from its event map now gets a type error: add those events to the map.
- A circular-dependency `PluginError` reported `pluginName: 'dependency-resolver'`. It now names a plugin in the cycle (the plugin being added, for `use()` after `init()`), and `error.context.cycle` lists the cycle, as the message does.

### Documentation
- README notes the `[key: string]: any` index signature on `KernelInstance` (used for plugin-added APIs) as a known looseness.
- `llms.txt` matches the website copy.

## [1.1.0] - 2026-11-30

### Fixed
- `destroy()` no longer leaks resources from plugins added after `init()` whose `onInit` is still running: it waits for them and then calls their `onDestroy`.
- CommonJS consumers could not `require('@oxog/plugin')`: the package only exported an `import` condition. Both ESM and CommonJS builds and type declarations are now exported.
- A context-agnostic `Plugin` can be registered with a kernel that has a specific context type (requires `@oxog/types` 1.1.2).
- Event maps and contexts declared as plain `interface`s are accepted (no index signature required).
- `deepUpdate()` / `deepUpdateContext()` accept deep partial objects, matching the documented examples.

### Changed
- Linting works again (it had no TypeScript parser) and covers tests; tests are type-checked.
- `npm test` runs once; `prepublishOnly` runs lint, type checks, coverage, build and an installed-package check.
- Removed leftover reproduction scripts from the package root; they are now regression tests.

## [1.0.3] - 2026-01-25

### Fixed

- **Dynamic Plugin Dependency Validation**
  - Plugins added after `init()` now properly validate dependencies before initialization
  - Missing dependencies throw `PluginError` immediately when calling `use()` on ready kernel
  - Circular dependencies involving dynamically added plugins are now detected
  - Dependent plugins wait for their dependencies to complete initialization
  - If a dependency fails to initialize, dependent plugins are marked as failed with `plugin:error` event

- **Zombie Plugin Resource Leak Prevention**
  - `unregister()` and `unregisterAsync()` now properly handle plugins in `Initializing` state
  - When unregistering an initializing plugin, the system waits for init to complete then calls `onDestroy`
  - `onDestroy` is now called even if `onInit` failed, ensuring resource cleanup
  - Prevents memory leaks from orphaned resources (DB connections, event listeners, etc.)

- **EventBus.once() Subscription Cancellation**
  - `off()` now correctly removes `once()` subscriptions using the original handler reference
  - Previously, calling `off(event, handler)` after `once(event, handler)` would silently fail
  - Internal wrapper mapping tracks original handlers for proper cleanup

- **Plugin Registration During Initialization**
  - `use()` now throws `PluginError` when called while kernel is in `Initializing` state
  - Previously, plugins added during initialization would be silently ignored (never initialized)
  - Clear error message guides users to register plugins before `init()` or wait until ready

- **Internal Events Type-Safety**
  - Removed unsafe `unknown` type cast when emitting internal kernel events
  - EventBus now uses combined type `CombinedEvents<TEvents>` for type-safe internal events
  - Users can subscribe to internal events (`plugin:install`, `kernel:ready`, etc.) with full type inference
  - Internal event names are protected: user-defined events with same names use internal event types
  - Prevents runtime type mismatches when subscribing to internal events

### Added

- **DependencyResolver.validateSinglePlugin()**
  - New method to validate a single plugin's dependencies
  - Used internally for dynamic plugin validation
  - Checks for missing dependencies and circular references

- **Deep Context Merge**
  - `deepUpdateContext()` method for recursive nested object merging
  - Prevents data loss when updating nested configuration objects
  - `updateContext()` remains unchanged (shallow merge) for backward compatibility
  - Arrays are replaced, not merged (consistent with common deep merge behavior)

### Technical Details

- 245 tests with 100% code coverage
- No breaking changes from 1.0.1

## [1.0.1] - 2026-01-16

### Added

- **Late Plugin Initialization Control**
  - `waitForPlugin(name)` - Wait for specific plugin to complete initialization
  - `waitForAll()` - Wait for all pending plugin initializations
  - Useful when adding plugins after `init()` and need to ensure they're ready

- **Handler Deduplication**
  - Event bus now prevents duplicate handler registration
  - Same handler registered multiple times will only be called once per event
  - Applies to `on()`, `onWildcard()`, and `onPattern()` methods

- **Plugin Error Events**
  - `plugin:error` event now emitted when plugin initialization fails
  - Payload includes `{ name: string; error: Error }`

### Fixed

- **Race Condition in Late Plugin Initialization**
  - Plugins added after `init()` now properly tracked with pending promises
  - `replace()` now waits for pending initialization instead of double-initializing

### Changed

- Improved internal type safety with `InternalKernelEvents` interface
- Removed redundant error conversion in catch blocks (ErrorBoundary handles this)
- Documentation updates for new methods and events

### Technical Details

- 212 tests with 100% coverage
- No breaking changes from 1.0.0

## [1.0.0] - 2026-01-15

### Added

- **Core Kernel Implementation**
  - `createKernel()` factory function for creating micro-kernel instances
  - Fluent API with chainable method calls
  - Full TypeScript support with generics for context and events

- **Plugin Lifecycle Management**
  - `install()` - Synchronous plugin registration hook
  - `onInit()` - Async initialization with context access
  - `onDestroy()` - Async cleanup on shutdown
  - `onError()` - Per-plugin error handling

- **Typed Event System**
  - Type-safe event emission and subscription
  - `on()`, `once()`, `off()` for standard subscriptions
  - `onWildcard()` for listening to all events
  - `onPattern()` for prefix-based pattern matching (e.g., `user:*`)

- **Dependency Resolution**
  - Automatic topological sorting of plugins based on dependencies
  - Circular dependency detection with helpful error messages
  - Missing dependency validation

- **Error Handling Strategies**
  - `isolate` - Continue execution, isolate failing plugins
  - `fail-fast` - Stop immediately on first error
  - `collect` - Collect all errors, throw aggregate at end

- **Context Management**
  - Shared context object accessible to all plugins
  - `getContext()` and `updateContext()` methods
  - Type-safe context with generics

- **Dynamic Plugin Operations**
  - `unregister()` / `unregisterAsync()` - Remove plugins at runtime
  - `replace()` - Hot-swap plugin implementations
  - `reload()` - Re-initialize plugins without full restart

- **Kernel Lifecycle Hooks**
  - `onBeforeInit` / `onAfterInit` - Pre/post initialization
  - `onBeforeDestroy` / `onAfterDestroy` - Pre/post destruction

- **Query Methods**
  - `getPlugin()` - Get plugin by name
  - `hasPlugin()` - Check plugin existence
  - `listPlugins()` - Get all registered plugins
  - `getPluginNames()` - Get plugin name list
  - `getDependencyGraph()` - Get dependency graph object

- **Helper Utilities**
  - `definePlugin()` - Type-safe plugin factory helper
  - `KernelState` enum export

### Technical Details

- Zero runtime dependencies (only `@oxog/types` for type definitions)
- ESM-only package with TypeScript declarations
- Node.js >= 18 required
- < 4KB gzipped core bundle
- 100% test coverage (210 tests)

[1.0.3]: https://github.com/ersinkoc/plugin/releases/tag/v1.0.3
[1.0.2]: https://github.com/ersinkoc/plugin/releases/tag/v1.0.2
[1.0.1]: https://github.com/ersinkoc/plugin/releases/tag/v1.0.1
[1.0.0]: https://github.com/ersinkoc/plugin/releases/tag/v1.0.0
