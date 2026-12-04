/**
 * Event Bus - Type-safe event emission and subscription.
 *
 * Provides typed event communication between plugins with support
 * for wildcards, pattern matching, and auto-cleanup.
 *
 * @module event-bus
 */

import type { Unsubscribe } from '@oxog/types';
import type { EventHandler, WildcardHandler, PatternHandler } from './types.js';

/**
 * Run an event handler with its errors isolated: a throw, or the rejection of
 * the promise an async handler returns, neither stops the other handlers nor
 * surfaces as an unhandled rejection. Nobody can catch it (emit() does not
 * throw), so it is printed with `console.error`.
 */
function callIsolated(event: string, call: () => unknown): void {
  const report = (error: unknown) => {
    console.error(`[@oxog/plugin] handler for event "${event}" failed:`, error);
  };
  try {
    const result = call();
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      (result as PromiseLike<unknown>).then(undefined, report);
    }
  } catch (error) {
    report(error);
  }
}

/**
 * Type-safe event bus for plugin communication.
 *
 * Features:
 * - Typed events via generics
 * - Wildcard subscription (`'*'`)
 * - Pattern subscription (`'prefix:*'`)
 * - `once()` for single-fire subscriptions
 * - Auto-cleanup on unsubscribe
 *
 * @template TEvents - Event map interface
 *
 * @example
 * ```typescript
 * interface Events {
 *   'user:login': { userId: string };
 *   'user:logout': { userId: string };
 * };
 *
 * const bus = new EventBus<Events>();
 *
 * // Subscribe to specific event
 * const unsub = bus.on('user:login', (payload) => {
 *   console.log(payload.userId); // string
 * });
 *
 * // Emit event
 * bus.emit('user:login', { userId: '123' });
 *
 * // Unsubscribe
 * unsub();
 * ```
 */
export class EventBus<TEvents extends object> {
  private handlers = new Map<string, Array<EventHandler<unknown>>>();
  private wildcardHandlers = new Array<WildcardHandler>();
  private patternHandlers = new Map<string, Array<PatternHandler>>();

  /**
   * Maps original handlers to their wrapped versions for once() subscriptions.
   * Keyed by event name first, then by the original handler, so that the same
   * handler registered on several events keeps an independent wrapper per
   * event and off() always resolves the right one.
   */
  private onceWrappers = new Map<string, Map<EventHandler<unknown>, EventHandler<unknown>>>();

  /**
   * Subscribe to a specific event.
   *
   * @param event - Event name
   * @param handler - Event handler function
   * @returns Unsubscribe function
   *
   * @example
   * ```typescript
   * const unsub = bus.on('user:login', (payload) => {
   *   console.log('User logged in:', payload.userId);
   * });
   * // Call unsub() to remove the handler
   * ```
   */
  on<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): Unsubscribe {
    const eventKey = String(event);
    if (!this.handlers.has(eventKey)) {
      this.handlers.set(eventKey, []);
    }

    const handlers = this.handlers.get(eventKey)!;
    const typedHandler = handler as EventHandler<unknown>;

    // Prevent duplicate handler registration
    if (!handlers.includes(typedHandler)) {
      handlers.push(typedHandler);
    }

    return () => {
      const currentHandlers = this.handlers.get(eventKey);
      if (currentHandlers) {
        const index = currentHandlers.indexOf(typedHandler);
        if (index !== -1) {
          currentHandlers.splice(index, 1);
        }
      }
    };
  }

  /**
   * Subscribe to an event for a single emission.
   *
   * The handler is automatically removed after the first event.
   * You can also manually unsubscribe using off() with the original handler.
   *
   * @param event - Event name
   * @param handler - Event handler function
   * @returns Unsubscribe function (usually not needed)
   *
   * @example
   * ```typescript
   * bus.once('app:ready', () => {
   *   console.log('App is ready!');
   * });
   *
   * // Can also be cancelled before firing:
   * const handler = () => console.log('ready');
   * bus.once('app:ready', handler);
   * bus.off('app:ready', handler); // Works correctly
   * ```
   */
  once<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): Unsubscribe {
    const typedHandler = handler as EventHandler<unknown>;
    const eventKey = String(event);

    let byEvent = this.onceWrappers.get(eventKey);
    if (!byEvent) {
      byEvent = new Map<EventHandler<unknown>, EventHandler<unknown>>();
      this.onceWrappers.set(eventKey, byEvent);
    }

    const wrapped: EventHandler<TEvents[K]> = (payload) => {
      // Clean up the mapping and the registration BEFORE invoking, so a
      // re-entrant emit() from inside the handler cannot fire it twice.
      byEvent.delete(typedHandler);
      // Remove from handlers using wrapped (which is what's registered)
      this.off(event, wrapped);
      // Call original handler; its result lets emit() isolate an async rejection
      return (handler as (payload: TEvents[K]) => unknown)(payload);
    };

    // Store mapping so off() can find the wrapper
    byEvent.set(typedHandler, wrapped as EventHandler<unknown>);

    const unsubscribe = this.on(event, wrapped);
    return () => {
      // Drop the mapping too (only if it is still ours): a stale entry would
      // make a later off() of the same handler look for this dead wrapper and
      // leave an on() registration of that handler in place.
      if (byEvent.get(typedHandler) === wrapped) {
        byEvent.delete(typedHandler);
      }
      unsubscribe();
    };
  }

  /**
   * Unsubscribe a specific event handler.
   *
   * Works with both on() and once() subscriptions.
   *
   * @param event - Event name
   * @param handler - Handler to remove
   *
   * @example
   * ```typescript
   * const handler = (payload) => console.log(payload);
   * bus.on('event', handler);
   * bus.off('event', handler);
   *
   * // Also works with once():
   * bus.once('event', handler);
   * bus.off('event', handler); // Cancels the once subscription
   * ```
   */
  off<K extends keyof TEvents>(event: K, handler: EventHandler<TEvents[K]>): void {
    const eventKey = String(event);
    const handlers = this.handlers.get(eventKey);
    if (handlers) {
      const typedHandler = handler as EventHandler<unknown>;

      // Check if this handler has a once() wrapper FOR THIS EVENT
      const byEvent = this.onceWrappers.get(eventKey);
      const wrappedHandler = byEvent?.get(typedHandler);
      const handlerToRemove = wrappedHandler || typedHandler;

      const index = handlers.indexOf(handlerToRemove);
      if (index !== -1) {
        handlers.splice(index, 1);
        // Clean up the wrapper mapping if it was a once() handler
        if (wrappedHandler) {
          byEvent!.delete(typedHandler);
        }
      }
    }
  }

  /**
   * Emit an event to all subscribers.
   *
   * Handlers are called synchronously. Errors in handlers (and rejections
   * of async handlers) are caught and printed with `console.error`; they
   * don't stop other handlers from executing.
   *
   * @param event - Event name
   * @param payload - Event payload
   *
   * @example
   * ```typescript
   * bus.emit('user:login', { userId: '123' });
   * ```
   */
  emit<K extends keyof TEvents>(event: K, payload: TEvents[K]): void {
    const eventKey = String(event);

    // Iterate over snapshots: a handler may unsubscribe itself while running
    // (once() wrappers always do), and mutating the live array mid-forEach
    // would shift later handlers down and silently skip them.
    const direct = this.handlers.get(eventKey);
    if (direct) {
      for (const h of [...direct]) {
        callIsolated(eventKey, () => h(payload));
      }
    }

    // Wildcard handlers
    for (const h of [...this.wildcardHandlers]) {
      callIsolated(eventKey, () => h(eventKey, payload));
    }

    // Pattern handlers
    for (const [pattern, handlers] of this.patternHandlers) {
      if (this.matchPattern(pattern, eventKey)) {
        for (const h of [...handlers]) {
          callIsolated(eventKey, () => h(eventKey, payload));
        }
      }
    }
  }

  /**
   * Subscribe to all events (wildcard).
   *
   * @param handler - Handler receiving (event, payload)
   * @returns Unsubscribe function
   *
   * @example
   * ```typescript
   * bus.onWildcard((event, payload) => {
   *   console.log(`[${event}]`, payload);
   * });
   * ```
   */
  onWildcard(handler: WildcardHandler): Unsubscribe {
    // Prevent duplicate handler registration
    if (!this.wildcardHandlers.includes(handler)) {
      this.wildcardHandlers.push(handler);
    }
    return () => {
      const index = this.wildcardHandlers.indexOf(handler);
      if (index !== -1) {
        this.wildcardHandlers.splice(index, 1);
      }
    };
  }

  /**
   * Subscribe to events matching a pattern.
   *
   * Pattern supports:
   * - `'*'` - Match all events
   * - `'prefix:*'` - Match events starting with prefix
   *
   * @param pattern - Pattern string
   * @param handler - Handler receiving (event, payload)
   * @returns Unsubscribe function
   *
   * @example
   * ```typescript
   * bus.onPattern('user:*', (event, payload) => {
   *   console.log('User event:', event);
   * });
   * ```
   */
  onPattern(pattern: string, handler: PatternHandler): Unsubscribe {
    if (!this.patternHandlers.has(pattern)) {
      this.patternHandlers.set(pattern, []);
    }

    const handlers = this.patternHandlers.get(pattern)!;

    // Prevent duplicate handler registration
    if (!handlers.includes(handler)) {
      handlers.push(handler);
    }

    return () => {
      const currentHandlers = this.patternHandlers.get(pattern);
      if (currentHandlers) {
        const index = currentHandlers.indexOf(handler);
        if (index !== -1) {
          currentHandlers.splice(index, 1);
        }
      }
    };
  }

  /**
   * Clear all event subscriptions.
   *
   * This is called automatically when the kernel is destroyed.
   *
   * @internal
   */
  clear(): void {
    this.handlers.clear();
    this.wildcardHandlers.length = 0;
    this.patternHandlers.clear();
    this.onceWrappers.clear();
  }

  /**
   * Match an event against a pattern.
   *
   * @param pattern - Pattern string (supports `*` and `prefix:*`)
   * @param event - Event name to match
   * @returns True if event matches pattern
   *
   * @internal
   */
  private matchPattern(pattern: string, event: string): boolean {
    if (pattern === '*') return true;
    if (pattern.endsWith(':*')) {
      const prefix = pattern.slice(0, -2);
      return event.startsWith(prefix + ':');
    }
    return pattern === event;
  }
}
