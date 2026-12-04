/**
 * Kernel Instance - Main micro-kernel implementation.
 *
 * Provides plugin registration, lifecycle management, event bus,
 * and plugin queries. This is the core of the @oxog/plugin system.
 *
 * @module kernel
 */

import type { DeepPartial, Unsubscribe } from '@oxog/types';
import { PluginError as OPluginError } from '@oxog/types';
import type {
  KernelConfig,
  InternalPlugin,
  KernelState,
  InternalKernelEvents,
  Plugin,
} from './types.js';
import { PluginState } from './types.js';
import { KernelState as KS } from './types.js';
import { ContextManager } from './context-manager.js';
import { EventBus } from './event-bus.js';
import { DependencyResolver } from './dependency-resolver.js';
import { ErrorBoundary } from './error-boundary.js';
import { LifecycleManager } from './lifecycle-manager.js';

/**
 * Micro-kernel instance for plugin management.
 *
 * The kernel is the central component that manages plugins throughout
 * their lifecycle: registration → initialization → operation → destruction.
 *
 * Features:
 * - Fluent chainable API
 * - Automatic dependency resolution
 * - Type-safe event bus
 * - Configurable error handling
 * - Shared context management
 * - Dynamic plugin management
 *
 * @template TContext - Type of shared context between plugins
 * @template TEvents - Event map for typed events
 *
 * @example
 * ```typescript
 * const kernel = createKernel();
 * kernel.use(loggerPlugin).use(dbPlugin);
 * await kernel.init();
 * // ... use kernel ...
 * await kernel.destroy();
 * ```
 */
/**
 * Combined event type that includes both user events and internal kernel events.
 *
 * NOTE: this must be a plain intersection, NOT `Omit<TEvents, keyof
 * InternalKernelEvents> & InternalKernelEvents`. `EventMap` declares a string
 * index signature (`[event: string]: unknown`), so `keyof TEvents` collapses to
 * `string` and `Omit` erases every user-declared event type - making every
 * event payload `unknown`. Intersecting preserves the declared properties.
 *
 * A user event that collides with an internal name is therefore typed as the
 * intersection of both payloads rather than being silently replaced by the
 * internal one. For a custom payload on an internal event name, subscribe with
 * `onWildcard()` or `onPattern()`.
 *
 * `InternalKernelEvents` has no index signature, so with an explicit event map
 * (no index signature either) the event names are limited to the user's events
 * plus the built-in kernel events, and a typo such as `'user:logn'` is a type
 * error. The default map (`EventMap`) keeps its index signature, so an untyped
 * kernel still accepts any event name.
 *
 * @internal
 */
type CombinedEvents<TEvents extends object> = TEvents & InternalKernelEvents;

export class KernelInstance<TContext, TEvents extends object> {
  private state: KernelState = KS.Created;
  private plugins = new Map<string, InternalPlugin<TContext>>();
  private context: ContextManager<TContext>;
  private events: EventBus<CombinedEvents<TEvents>>;
  private resolver: DependencyResolver;
  private errorBoundary: ErrorBoundary;
  private lifecycle: LifecycleManager<TContext>;
  private config: KernelConfig<TContext, TEvents>;

  /**
   * Map of pending plugin initialization promises.
   * Used to track and await late plugin initializations.
   * @internal
   */
  private pendingInits = new Map<string, Promise<void>>();

  /**
   * Settles when the running init() finishes (either way); destroy() waits on
   * it so teardown never interleaves with initialization.
   * @internal
   */
  private initInFlight?: Promise<void>;

  /**
   * The running destroy(), shared by overlapping callers.
   * @internal
   */
  private destroyInFlight?: Promise<void>;

  /**
   * Emit an internal kernel event.
   *
   * Internal events are always valid since CombinedEvents includes
   * InternalKernelEvents with correct types.
   *
   * @internal
   */
  private emitInternal<K extends keyof InternalKernelEvents>(
    event: K,
    payload: InternalKernelEvents[K]
  ): void {
    // Safe cast: CombinedEvents always includes InternalKernelEvents
    this.events.emit(event, payload as CombinedEvents<TEvents>[keyof CombinedEvents<TEvents>]);
  }

  /**
   * Extended kernel namespace for plugins.
   *
   * Plugins can add properties to this object during their
   * `install()` hook to expose functionality to other plugins.
   *
   * @example
   * ```typescript
   * const plugin: Plugin = {
   *   name: 'logger',
   *   install(kernel) {
   *     kernel.log = (...args) => console.log(...args);
   *   }
   * };
   * ```
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- plugins attach arbitrary APIs in install()
  [key: string]: any;

  /**
   * Create a new kernel instance.
   *
   * @param config - Optional kernel configuration
   *
   * @example
   * ```typescript
   * const kernel = new KernelInstance({
   *   context: { env: 'production' },
   *   errorStrategy: 'isolate',
   *   onError: (err, name) => console.error(`[${name}]`, err)
   * });
   * ```
   */
  constructor(config?: KernelConfig<TContext, TEvents>) {
    this.config = config || {};
    this.context = new ContextManager((this.config.context as TContext) ?? ({} as TContext));
    this.events = new EventBus<CombinedEvents<TEvents>>();
    this.resolver = new DependencyResolver();
    this.errorBoundary = new ErrorBoundary(
      this.config.errorStrategy || 'isolate',
      this.config.onError
    );
    this.lifecycle = new LifecycleManager<TContext>();
  }

  // ========================
  // Plugin Management
  // ========================

  /**
   * Register a plugin with the kernel.
   *
   * The plugin's `install()` hook is called immediately and
   * synchronously. The plugin will be initialized when `init()` is
   * called, in dependency order.
   *
   * @param plugin - The plugin to register
   * @returns This kernel instance for chaining
   * @throws {PluginError} If kernel is destroyed or plugin name is duplicate
   *
   * @example
   * ```typescript
   * kernel
   *   .use(loggerPlugin)
   *   .use(databasePlugin)
   *   .use(apiPlugin);
   * ```
   */
  use(plugin: Plugin<TContext>): this {
    if (this.state === KS.Destroyed) {
      throw new OPluginError('Cannot add plugins to destroyed kernel', 'kernel');
    }

    if (this.state === KS.Initializing) {
      throw new OPluginError(
        'Cannot add plugins while kernel is initializing. ' +
          'Register all plugins before calling init(), or wait until kernel is ready.',
        'kernel'
      );
    }

    if (this.plugins.has(plugin.name)) {
      throw new OPluginError(`Plugin '${plugin.name}' is already registered`, 'kernel');
    }

    const internal: InternalPlugin<TContext> = {
      plugin,
      state: PluginState.Registered,
    };

    this.plugins.set(plugin.name, internal);
    this.resolver.addPlugin(plugin.name, [...(plugin.dependencies || [])]);
    // Edges come from declarations. Unregistering a plugin strips it from its
    // dependents' edges, so registering that name again must restore them
    // (before validation below, so a cycle through them is still rejected).
    for (const [name, other] of this.plugins) {
      if (other.plugin.dependencies?.includes(plugin.name)) {
        this.resolver.addDependency(name, plugin.name);
      }
    }

    try {
      // Validate dependencies before install() runs, so a rejected
      // registration leaves no trace at all: no plugin entry, no graph
      // entry and no install() side effects applied to the kernel.
      if (this.state === KS.Ready) {
        this.resolver.validateSinglePlugin(plugin.name);
      }

      // Call install synchronously
      plugin.install(this);

      // Emit kernel event
      this.emitInternal('plugin:install', {
        name: plugin.name,
        version: plugin.version,
      });

      // Auto-initialize if kernel is already ready
      // Track the promise so callers can await if needed
      if (this.state === KS.Ready) {
        // Ensure all dependencies are ready before initializing
        const initPromise = this.initializeWithDependencies(plugin.name);
        this.pendingInits.set(plugin.name, initPromise);
        // Clean up after completion
        // initializeWithDependencies never rejects: failures become plugin:error events
        void initPromise.finally(() => {
          // Only our own entry: after an unregister the name may already be
          // registered again, with its own pending init.
          if (this.pendingInits.get(plugin.name) === initPromise) {
            this.pendingInits.delete(plugin.name);
          }
        });
      }
    } catch (error) {
      // Roll back so a failed use() cannot leave a half-registered plugin
      // behind: the caller sees the throw and expects nothing to have
      // happened.
      this.pendingInits.delete(plugin.name);
      this.plugins.delete(plugin.name);
      this.resolver.removePlugin(plugin.name);
      throw error;
    }

    return this;
  }

  /**
   * Wait for a specific plugin's initialization to complete.
   *
   * This is useful when adding plugins after kernel initialization.
   *
   * @param name - Plugin name to wait for
   * @returns Promise that resolves when plugin is initialized
   *
   * @example
   * ```typescript
   * kernel.use(latePlugin);
   * await kernel.waitForPlugin('late-plugin');
   * // Now safe to use late-plugin
   * ```
   */
  async waitForPlugin(name: string): Promise<void> {
    const pending = this.pendingInits.get(name);
    if (pending) {
      await pending;
    }
  }

  /**
   * Wait for all pending plugin initializations to complete.
   *
   * @returns Promise that resolves when all pending plugins are initialized
   *
   * @example
   * ```typescript
   * kernel.use(plugin1).use(plugin2);
   * await kernel.waitForAll();
   * // All plugins are now initialized
   * ```
   */
  async waitForAll(): Promise<void> {
    await Promise.all(this.pendingInits.values());
  }

  /**
   * Initialize a plugin after ensuring all its dependencies are ready.
   *
   * Waits for pending dependency initializations and validates that
   * all dependencies are in Ready state before proceeding.
   *
   * @internal
   */
  private async initializeWithDependencies(name: string): Promise<void> {
    const internal = this.plugins.get(name);
    // Defensive: plugin always exists when this method is called from use()
    /* c8 ignore next */
    if (!internal) return;

    const deps = internal.plugin.dependencies || [];

    // Wait for any pending dependency initializations
    for (const dep of deps) {
      const pending = this.pendingInits.get(dep);
      if (pending) {
        await pending;
      }
    }

    // Verify all dependencies are in Ready state
    for (const dep of deps) {
      const depInternal = this.plugins.get(dep);
      if (!depInternal || depInternal.state !== PluginState.Ready) {
        internal.state = PluginState.Failed;
        const error = new OPluginError(
          `Dependency '${dep}' is not ready for plugin '${name}'`,
          name
        );
        this.emitInternal('plugin:error', { name, error });
        // Don't throw - just mark as failed and return
        // This prevents unhandled promise rejections during dynamic plugin loading
        return;
      }
    }

    // Now initialize the plugin
    await this.initializePlugin(name);
  }

  /**
   * Initialize a single plugin by name.
   *
   * @internal
   */
  private async initializePlugin(name: string): Promise<void> {
    const internal = this.plugins.get(name);
    // Defensive check - plugin is always in map and Registered when called
    /* c8 ignore next */
    if (!internal || internal.state !== PluginState.Registered) return;

    try {
      internal.state = PluginState.Initializing;

      await this.errorBoundary.withBoundary(name, internal.plugin, async () => {
        if (internal.plugin.onInit) {
          await internal.plugin.onInit(this.context.get());
        }
      });

      internal.state = PluginState.Ready;
      internal.initializedAt = Date.now();

      this.emitInternal('plugin:init', { name });
    } catch (error) {
      internal.state = PluginState.Failed;
      // ErrorBoundary already converts non-Errors to Errors
      this.emitInternal('plugin:error', {
        name,
        error: error as Error,
      });
    }
  }

  /**
   * Register multiple plugins at once.
   *
   * @param plugins - Array of plugins to register
   * @returns This kernel instance for chaining
   *
   * @example
   * ```typescript
   * kernel.useAll([loggerPlugin, dbPlugin, apiPlugin]);
   * ```
   */
  useAll(plugins: Plugin<TContext>[]): this {
    for (const plugin of plugins) {
      this.use(plugin);
    }
    return this;
  }

  /**
   * Unregister a plugin from the kernel.
   *
   * If the kernel is initialized and the plugin has an `onDestroy`
   * hook, it will be called before removal. Note: this is the synchronous
   * version from the Kernel interface - for proper async cleanup, use
   * `unregisterAsync()` instead.
   *
   * WARNING: If the plugin is currently initializing, the sync version
   * cannot properly wait for initialization to complete. Use `unregisterAsync()`
   * for proper cleanup of initializing plugins.
   *
   * @param name - Name of the plugin to unregister
   * @returns true if removed, false if not found
   *
   * @example
   * ```typescript
   * kernel.unregister('old-plugin');
   * ```
   */
  unregister(name: string): boolean {
    const internal = this.plugins.get(name);
    if (!internal) return false;

    // Handle initializing plugins - wait for init then destroy (fire-and-forget).
    // The onInit may be a late one (use() after init()) or one that
    // kernel.init() is running right now.
    const pendingInit = this.pendingInits.get(name) ?? internal.initializing;
    if (internal.state === PluginState.Initializing && pendingInit) {
      // Fire and forget: wait for init, then call onDestroy
      void pendingInit
        .finally(() => {
          if (internal.plugin.onDestroy) {
            return internal.plugin.onDestroy();
          }
        })
        .then(() => this.emitInternal('plugin:destroy', { name }))
        .catch((error: unknown) => this.reportDestroyError(name, internal.plugin, error));
      this.pendingInits.delete(name);
    } else if (internal.state === PluginState.Ready && internal.plugin.onDestroy) {
      // Call onDestroy if initialized (fire-and-forget for async).
      // Nobody awaits this, so a failing onDestroy goes to onError (or
      // console.error) instead of becoming an unhandled rejection.
      void Promise.resolve()
        .then(() => internal.plugin.onDestroy!())
        .then(() => this.emitInternal('plugin:destroy', { name }))
        .catch((error: unknown) => this.reportDestroyError(name, internal.plugin, error));
    }

    this.plugins.delete(name);
    this.resolver.removePlugin(name);

    return true;
  }

  /**
   * Unregister a plugin from the kernel (async version).
   *
   * This is the async version that properly awaits onDestroy.
   * If the plugin is currently initializing, it waits for initialization
   * to complete before calling onDestroy to prevent resource leaks.
   *
   * @param name - Name of the plugin to unregister
   * @returns Promise resolving to true if removed, false if not found
   *
   * @example
   * ```typescript
   * await kernel.unregisterAsync('old-plugin');
   * ```
   */
  async unregisterAsync(name: string): Promise<boolean> {
    const internal = this.plugins.get(name);
    if (!internal) return false;

    // Detach before waiting, as unregister() does: a running kernel.init()
    // (including a retry) must not initialize it again, and a concurrent
    // destroy() must not run its onDestroy a second time.
    const pendingInit = this.pendingInits.get(name) ?? internal.initializing;
    this.pendingInits.delete(name);
    this.plugins.delete(name);
    this.resolver.removePlugin(name);

    // Wait for pending initialization to complete (a late plugin's, or the
    // onInit kernel.init() is running right now)
    if (internal.state === PluginState.Initializing && pendingInit) {
      try {
        await pendingInit;
        /* c8 ignore start */
      } catch {
        // Defensive: neither promise rejects (initializePlugin catches errors
        // internally, LifecycleManager settles `initializing` in a finally).
      }
      /* c8 ignore stop */
    }

    // Call onDestroy if plugin was initialized (Ready) or just finished initializing
    // After waiting for pendingInit, the state could be Ready or Failed
    if (
      (internal.state === PluginState.Ready || internal.state === PluginState.Failed) &&
      internal.plugin.onDestroy
    ) {
      try {
        await internal.plugin.onDestroy();
        this.emitInternal('plugin:destroy', { name });
      } catch (error) {
        // Not rethrown (unregisterAsync() resolves true once the plugin is
        // removed): reported like a failing onDestroy in destroy().
        this.reportDestroyError(name, internal.plugin, error);
      }
    }

    return true;
  }

  /**
   * Send an onDestroy failure from unregister() / unregisterAsync() to the
   * plugin's and the kernel's onError (console.error when neither exists).
   *
   * @internal
   */
  private reportDestroyError(name: string, plugin: Plugin<TContext>, error: unknown): void {
    this.errorBoundary.report(
      name,
      plugin,
      error instanceof Error ? error : new Error(String(error))
    );
  }

  /**
   * Replace an existing plugin with a new version.
   *
   * Unregisters the existing plugin and registers the new one.
   * If the kernel is initialized, the new plugin will be initialized.
   *
   * @param plugin - The new plugin to register
   *
   * @example
   * ```typescript
   * await kernel.replace(updatedPlugin);
   * ```
   */
  async replace(plugin: Plugin<TContext>): Promise<void> {
    // unregisterAsync() strips the edges of plugins that depend on this name;
    // use() restores them from their declarations.
    await this.unregisterAsync(plugin.name);
    this.use(plugin);

    // Wait for pending initialization from use() if kernel is ready
    // use() already triggers initializePlugin() when kernel is Ready
    if (this.state === KS.Ready) {
      await this.waitForPlugin(plugin.name);
    }
  }

  /**
   * Reload a plugin (destroy then re-initialize).
   *
   * Calls the plugin's `onDestroy` and `onInit` hooks in sequence.
   * Only works if the kernel is initialized.
   *
   * @param name - Name of the plugin to reload
   *
   * @example
   * ```typescript
   * await kernel.reload('config-plugin');
   * ```
   */
  async reload(name: string): Promise<void> {
    const internal = this.plugins.get(name);
    if (!internal) return;

    const strategy = this.errorBoundary.getStrategy();

    if (internal.state === PluginState.Ready) {
      try {
        if (internal.plugin.onDestroy) {
          await this.errorBoundary.withBoundary(name, internal.plugin, async () =>
            internal.plugin.onDestroy!()
          );
        }
        this.emitInternal('plugin:destroy', { name });
      } catch (error) {
        if (strategy === 'fail-fast') {
          throw error;
        }
        // For isolate and collect, continue despite error
      }

      internal.state = PluginState.Registered;

      try {
        if (internal.plugin.onInit) {
          await this.errorBoundary.withBoundary(name, internal.plugin, async () =>
            internal.plugin.onInit!(this.context.get())
          );
        }

        internal.state = PluginState.Ready;
        this.emitInternal('plugin:init', { name });
      } catch (error) {
        if (strategy === 'fail-fast') {
          throw error;
        }
        // For isolate and collect, mark as failed
        internal.state = PluginState.Failed;
      }
    }
  }

  // ========================
  // Lifecycle
  // ========================

  /**
   * Initialize all plugins.
   *
   * Resolves dependencies, calls `onBeforeInit`, initializes all
   * plugins in dependency order, calls `onAfterInit`.
   *
   * @throws {PluginError} If circular dependencies detected
   * @throws {PluginError} If missing dependencies detected
   * @throws {AggregateError} If errors occurred and strategy is 'collect'
   *
   * @example
   * ```typescript
   * await kernel.init();
   * console.log('Kernel is ready!');
   * ```
   */
  async init(): Promise<void> {
    if (this.state !== KS.Created) {
      throw new OPluginError('Kernel already initialized', 'kernel');
    }

    this.state = KS.Initializing;

    let settle!: () => void;
    this.initInFlight = new Promise<void>((resolve) => (settle = resolve));

    try {
      if (this.config.onBeforeInit) {
        await this.config.onBeforeInit();
      }

      const order = this.resolver.resolve();

      this.emitInternal('kernel:init', { timestamp: Date.now() });

      await this.lifecycle.initialize(
        this.plugins,
        order,
        this.context.get(),
        this.errorBoundary,
        (name) => this.emitInternal('plugin:init', { name })
      );

      this.state = KS.Ready;

      this.emitInternal('kernel:ready', {
        timestamp: Date.now(),
        plugins: Array.from(this.plugins.keys()),
      });

      if (this.config.onAfterInit) {
        await this.config.onAfterInit();
      }

      this.errorBoundary.throwIfErrors();
    } catch (error) {
      // Reset state on failure to allow retry
      this.state = KS.Created;
      throw error;
    } finally {
      this.initInFlight = undefined;
      settle();
    }
  }

  /**
   * Destroy all plugins.
   *
   * Calls `onBeforeDestroy`, destroys all plugins in reverse
   * dependency order, calls `onAfterDestroy`, clears all event
   * subscriptions.
   *
   * @example
   * ```typescript
   * await kernel.destroy();
   * console.log('Kernel destroyed');
   * ```
   */
  destroy(): Promise<void> {
    if (this.state === KS.Destroyed) return Promise.resolve();

    // Overlapping calls (e.g. SIGINT and SIGTERM handlers) share one teardown,
    // so every onDestroy runs once. Cleared when it settles, so a failed
    // destroy() can still be retried.
    this.destroyInFlight ??= this.runDestroy().finally(() => {
      this.destroyInFlight = undefined;
    });
    return this.destroyInFlight;
  }

  private async runDestroy(): Promise<void> {
    // destroy() during init(): let init() settle first. Tearing down now would
    // let init() carry on afterwards, calling onInit on destroyed plugins and
    // flipping the kernel back to Ready.
    if (this.initInFlight) {
      await this.initInFlight;
    }

    this.state = KS.Destroying;

    // A failing hook or onDestroy must not stop the teardown halfway (leaving
    // plugins alive, listeners attached and the kernel stuck in Destroying):
    // finish everything, then reject with the first error.
    let firstError: unknown;
    let failed = false;
    const attempt = async (step: () => unknown): Promise<void> => {
      try {
        await step();
      } catch (error) {
        if (!failed) {
          failed = true;
          firstError = error;
        }
      }
    };

    await attempt(() => this.config.onBeforeDestroy?.());

    this.emitInternal('kernel:destroy', { timestamp: Date.now() });

    // Plugins added after init() may still be inside onInit. Let them finish so
    // their onDestroy runs below; otherwise they acquire resources after the
    // kernel is gone and nothing ever releases them.
    await Promise.allSettled(this.pendingInits.values());

    // Destroy in reverse *dependency* order, not reverse registration order:
    // LifecycleManager.destroy() reverses the order it is given, so it must be
    // handed the initialization order. If the graph cannot be resolved (e.g.
    // init() already failed on a missing or circular dependency) fall back to
    // registration order so that destruction still runs.
    let order: string[];
    try {
      order = this.resolver.resolve();
    } catch {
      order = Array.from(this.plugins.keys());
    }

    await attempt(() =>
      this.lifecycle.destroy(this.plugins, order, this.errorBoundary, (name) =>
        this.emitInternal('plugin:destroy', { name })
      )
    );

    this.state = KS.Destroyed;

    this.emitInternal('kernel:destroyed', { timestamp: Date.now() });

    this.events.clear();

    await attempt(() => this.config.onAfterDestroy?.());

    if (failed) {
      throw firstError;
    }
  }

  /**
   * Check if the kernel is initialized.
   *
   * @returns true if kernel is in Ready state
   *
   * @example
   * ```typescript
   * if (kernel.isInitialized()) {
   *   // Safe to use plugins
   * }
   * ```
   */
  isInitialized(): boolean {
    return this.state === KS.Ready;
  }

  /**
   * Check if the kernel is destroyed.
   *
   * @returns true if kernel is in Destroyed state
   *
   * @example
   * ```typescript
   * if (kernel.isDestroyed()) {
   *   console.log('Kernel no longer usable');
   * }
   * ```
   */
  isDestroyed(): boolean {
    return this.state === KS.Destroyed;
  }

  // ========================
  // Plugin Queries
  // ========================

  /**
   * Get a plugin by name.
   *
   * @param name - Plugin name
   * @returns The plugin or undefined if not found
   *
   * @example
   * ```typescript
   * const logger = kernel.getPlugin('logger');
   * if (logger) {
   *   console.log(`Logger v${logger.version}`);
   * }
   * ```
   */
  getPlugin<T extends Plugin<TContext> = Plugin<TContext>>(name: string): T | undefined {
    return this.plugins.get(name)?.plugin as T | undefined;
  }

  /**
   * Check if a plugin is registered.
   *
   * @param name - Plugin name
   * @returns true if plugin is registered
   *
   * @example
   * ```typescript
   * if (kernel.hasPlugin('logger')) {
   *   // Logger is available
   * }
   * ```
   */
  hasPlugin(name: string): boolean {
    return this.plugins.has(name);
  }

  /**
   * List all registered plugins.
   *
   * @returns Readonly array of plugins
   *
   * @example
   * ```typescript
   * const plugins = kernel.listPlugins();
   * console.log(`Installed ${plugins.length} plugins`);
   * ```
   */
  listPlugins(): ReadonlyArray<Plugin<TContext>> {
    return Array.from(this.plugins.values()).map((p) => p.plugin);
  }

  /**
   * Get all plugin names.
   *
   * @returns Array of plugin names
   *
   * @example
   * ```typescript
   * const names = kernel.getPluginNames();
   * // ['logger', 'database', 'api']
   * ```
   */
  getPluginNames(): string[] {
    return Array.from(this.plugins.keys());
  }

  /**
   * Get the dependency graph.
   *
   * @returns Object mapping plugin names to their dependencies
   *
   * @example
   * ```typescript
   * const graph = kernel.getDependencyGraph();
   * // { api: ['database', 'cache'], database: [], cache: ['database'] }
   * ```
   */
  getDependencyGraph(): Record<string, string[]> {
    return this.resolver.getGraph();
  }

  // ========================
  // Events
  // ========================

  /**
   * Subscribe to an event.
   *
   * @param event - Event name
   * @param handler - Event handler function
   * @returns Unsubscribe function
   *
   * @example
   * ```typescript
   * const unsub = kernel.on('user:login', (payload) => {
   *   console.log('User logged in:', payload.userId);
   * });
   * // Call unsub() to unsubscribe
   * ```
   */
  on<K extends keyof CombinedEvents<TEvents>>(
    event: K,
    handler: (payload: CombinedEvents<TEvents>[K]) => void
  ): Unsubscribe;
  /**
   * Compatibility signature, not meant to be called: it keeps a kernel with an
   * explicit event map assignable to `Kernel<TContext>` from `@oxog/types`
   * (whose methods take any string). It accepts no event name.
   */
  on(event: never, handler: (payload: never) => void): Unsubscribe;
  on(event: keyof CombinedEvents<TEvents>, handler: (payload: never) => void): Unsubscribe {
    return this.events.on(event, handler as (payload: unknown) => void);
  }

  /**
   * Subscribe to an event for a single emission.
   *
   * @param event - Event name
   * @param handler - Event handler function
   * @returns Unsubscribe function (usually not needed)
   *
   * @example
   * ```typescript
   * kernel.once('kernel:ready', () => {
   *   console.log('Kernel is ready!');
   * });
   * ```
   */
  once<K extends keyof CombinedEvents<TEvents>>(
    event: K,
    handler: (payload: CombinedEvents<TEvents>[K]) => void
  ): Unsubscribe {
    return this.events.once(event, handler);
  }

  /**
   * Unsubscribe from an event.
   *
   * @param event - Event name
   * @param handler - Handler to remove
   *
   * @example
   * ```typescript
   * const handler = (payload) => console.log(payload);
   * kernel.on('event', handler);
   * kernel.off('event', handler);
   * ```
   */
  off<K extends keyof CombinedEvents<TEvents>>(
    event: K,
    handler: (payload: CombinedEvents<TEvents>[K]) => void
  ): void {
    this.events.off(event, handler);
  }

  /**
   * Emit an event to all subscribers.
   *
   * @param event - Event name
   * @param payload - Event payload
   *
   * @example
   * ```typescript
   * kernel.emit('user:login', { userId: '123', timestamp: Date.now() });
   * ```
   */
  emit<K extends keyof CombinedEvents<TEvents>>(
    event: K,
    payload: CombinedEvents<TEvents>[K]
  ): void;
  /**
   * Compatibility signature, not meant to be called: it keeps a kernel with an
   * explicit event map assignable to `Kernel<TContext>` from `@oxog/types`
   * (whose methods take any string). It accepts no event name.
   */
  emit(event: never, payload?: unknown): void;
  emit<K extends keyof CombinedEvents<TEvents>>(
    event: K,
    payload: CombinedEvents<TEvents>[K]
  ): void {
    this.events.emit(event, payload);
  }

  /**
   * Subscribe to all events (wildcard).
   *
   * @param handler - Handler receiving (event, payload)
   * @returns Unsubscribe function
   *
   * @example
   * ```typescript
   * kernel.onWildcard((event, payload) => {
   *   console.log(`[${event}]`, payload);
   * });
   * ```
   */
  onWildcard(handler: (event: string, payload: unknown) => void): Unsubscribe {
    return this.events.onWildcard(handler);
  }

  /**
   * Subscribe to events matching a pattern.
   *
   * @param pattern - Pattern like `'user:*'`
   * @param handler - Handler receiving (event, payload)
   * @returns Unsubscribe function
   *
   * @example
   * ```typescript
   * kernel.onPattern('user:*', (event, payload) => {
   *   console.log('User event:', event);
   * });
   * ```
   */
  onPattern(pattern: string, handler: (event: string, payload: unknown) => void): Unsubscribe {
    return this.events.onPattern(pattern, handler);
  }

  // ========================
  // Context
  // ========================

  /**
   * Get the current context.
   *
   * @returns The shared context object
   *
   * @example
   * ```typescript
   * const ctx = kernel.getContext();
   * console.log(ctx.env);
   * ```
   */
  getContext(): TContext {
    return this.context.get();
  }

  /**
   * Update the context with a partial merge (shallow).
   *
   * Only top-level properties are merged. For deep merging of
   * nested objects, use `deepUpdateContext()`.
   *
   * @param partial - Partial context to merge
   *
   * @example
   * ```typescript
   * kernel.updateContext({ env: 'production' });
   * ```
   */
  updateContext(partial: Partial<TContext>): void {
    this.context.update(partial);
  }

  /**
   * Update the context with a deep merge.
   *
   * Nested objects are recursively merged instead of being replaced.
   * Arrays are replaced, not merged.
   *
   * Use this when you have nested configuration and want to update
   * only specific nested properties without losing other nested values.
   *
   * @param partial - Partial context to deep merge
   *
   * @example
   * ```typescript
   * interface Context { config: { db: string; api: string } };
   * const kernel = createKernel<Context>({
   *   context: { config: { db: 'localhost', api: 'http://localhost' } }
   * });
   *
   * // Deep merge - only updates db, keeps api
   * kernel.deepUpdateContext({ config: { db: 'postgres://prod' } });
   * kernel.getContext(); // { config: { db: 'postgres://prod', api: 'http://localhost' } }
   * ```
   */
  deepUpdateContext(partial: DeepPartial<TContext>): void {
    this.context.deepUpdate(partial);
  }
}

/**
 * Export KernelState enum for public use.
 */
export { KernelState } from './types.js';
