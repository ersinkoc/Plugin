import type { DeepPartial } from '@oxog/types';

/**
 * Context Manager - Shared state management for plugins.
 *
 * Provides a simple mutable context store that plugins can use
 * to share state. Context is passed to each plugin's `onInit` hook.
 *
 * @module context-manager
 */

/**
 * Copy `source`'s own enumerable keys onto `target` like `Object.assign`, but
 * keep an own `__proto__` key (as `JSON.parse` creates) as a field: assigning
 * it would replace `target`'s prototype instead.
 */
function assignOwn(target: object, source: object | null | undefined): object {
  if (source == null || !Object.prototype.hasOwnProperty.call(source, '__proto__')) {
    return Object.assign(target, source);
  }
  const rest: Record<string, unknown> = { ...source };
  const value = rest['__proto__'];
  delete rest['__proto__'];
  Object.assign(target, rest);
  Object.defineProperty(target, '__proto__', {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
  return target;
}

/**
 * Manages shared context state between plugins.
 *
 * Context is a simple mutable store that plugins can use to share
 * configuration, services, or other state. Updates use shallow merge.
 *
 * @template TContext - The type of the context object
 *
 * @example
 * ```typescript
 * const manager = new ContextManager({ env: 'dev', debug: true });
 * manager.get(); // { env: 'dev', debug: true }
 * manager.update({ debug: false });
 * manager.get(); // { env: 'dev', debug: false }
 * ```
 */
export class ContextManager<TContext> {
  private context: TContext;

  /**
   * Create a new context manager.
   *
   * @param initial - The initial context value
   */
  constructor(initial: TContext) {
    this.context = initial;
  }

  /**
   * Get the current context value.
   *
   * @returns The current context
   */
  get(): TContext {
    return this.context;
  }

  /**
   * Update the context with a partial merge.
   *
   * This performs a shallow merge - only top-level properties
   * are merged. For deep merging of nested objects, use `deepUpdate()`.
   *
   * @param partial - Partial context to merge
   *
   * @example
   * ```typescript
   * interface Context { config: { api: string; timeout: number } };
   * const manager = new ContextManager<Context>({
   *   config: { api: 'http://localhost', timeout: 5000 }
   * });
   * // This replaces config entirely, not a deep merge
   * manager.update({ config: { api: 'http://api.example.com', timeout: 10000 } });
   * ```
   */
  update(partial: Partial<TContext>): void {
    // Assign in place rather than replacing the object. Plugins receive the
    // context object in onInit and keep that reference, so replacing it would
    // silently detach every plugin that stored it.
    this.context = assignOwn(this.context as object, partial) as TContext;
  }

  /**
   * Update the context with a deep merge.
   *
   * This performs a deep merge - nested objects are recursively merged
   * instead of being replaced. Arrays are replaced, not merged.
   *
   * Use this when you have nested configuration and want to update
   * only specific nested properties without losing other nested values.
   *
   * @param partial - Partial context to deep merge
   *
   * @example
   * ```typescript
   * interface Context { config: { db: string; api: string } };
   * const manager = new ContextManager<Context>({
   *   config: { db: 'postgres://localhost', api: 'http://localhost' }
   * });
   *
   * // Deep merge - only updates db, keeps api
   * manager.deepUpdate({ config: { db: 'postgres://prod' } });
   * manager.get(); // { config: { db: 'postgres://prod', api: 'http://localhost' } }
   *
   * // Compare with shallow update - would lose api
   * manager.update({ config: { db: 'postgres://prod' } });
   * manager.get(); // { config: { db: 'postgres://prod' } } - api is lost!
   * ```
   */
  deepUpdate(partial: DeepPartial<TContext>): void {
    const merged = this.deepMerge(this.context, partial) as TContext;
    // Same reason as update(): keep the top-level object identity stable.
    this.context = assignOwn(this.context as object, merged as object | undefined) as TContext;
  }

  /**
   * Recursively merge source into target.
   *
   * - Plain objects are merged recursively
   * - Arrays are replaced (not merged)
   * - Primitives and null values are replaced
   *
   * @param target - Target object
   * @param source - Source object to merge
   * @returns Merged object
   *
   * @internal
   */
  private deepMerge(target: unknown, source: unknown): unknown {
    // If source is not an object or is null, return source
    if (source === null || typeof source !== 'object') {
      return source;
    }

    // If source is an array, return a copy of the array (replace, don't merge)
    if (Array.isArray(source)) {
      return [...(source as unknown[])];
    }

    // Only plain objects are merged: a Date, Map or class instance (a service) is
    // assigned as is, since copying its own properties would drop its prototype.
    const proto: unknown = Object.getPrototypeOf(source);
    if (proto !== Object.prototype && proto !== null) {
      return source;
    }

    // If target is not an object or is null or is an array, return a shallow copy of source
    if (target === null || typeof target !== 'object' || Array.isArray(target)) {
      return { ...source };
    }

    // Both are plain objects - merge recursively
    const result: Record<string, unknown> = { ...(target as Record<string, unknown>) };

    for (const key of Object.keys(source)) {
      const sourceValue = (source as Record<string, unknown>)[key];
      // Own keys only: "__proto__" / "constructor" must not merge into inherited objects
      const targetValue = Object.prototype.hasOwnProperty.call(result, key)
        ? result[key]
        : undefined;

      const value = this.deepMerge(targetValue, sourceValue);
      if (key === '__proto__') {
        Object.defineProperty(result, key, {
          value,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else {
        result[key] = value;
      }
    }

    return result;
  }
}
