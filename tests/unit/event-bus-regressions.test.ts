/**
 * Regression tests for the event bus defects found in the audit.
 *
 * F4 - emit() iterated the live handler array, so a once() wrapper splicing
 *      itself out shifted every later handler down and it was never called.
 * F5 - onceWrappers was keyed by handler alone, so off() could not cancel a
 *      once() subscription when the same handler was used on two events.
 */

import { describe, it, expect } from 'vitest';
import { EventBus } from '../../src/event-bus';

type Ev = Record<string, unknown>;
const bus = () => new EventBus<Ev>();

describe('event bus regression: F4 - emit() dispatches to a snapshot', () => {
  it('calls a handler registered after a once() handler', () => {
    const b = bus();
    const got: string[] = [];

    b.once('evt', () => got.push('once'));
    b.on('evt', () => got.push('on'));

    b.emit('evt', {});
    expect(got).toEqual(['once', 'on']);
  });

  it('calls every once() handler on the same event', () => {
    const b = bus();
    const got: string[] = [];

    b.once('evt', () => got.push('first'));
    b.once('evt', () => got.push('second'));

    b.emit('evt', {});
    expect(got).toEqual(['first', 'second']);
  });

  it('still runs siblings when a handler unsubscribes itself mid-dispatch', () => {
    const b = bus();
    const got: string[] = [];

    const unsub = b.on('evt', () => {
      got.push('self');
      unsub();
    });
    b.on('evt', () => got.push('other'));

    b.emit('evt', {});
    expect(got).toEqual(['self', 'other']);

    got.length = 0;
    b.emit('evt', {});
    expect(got).toEqual(['other']);
  });

  it('runs every wildcard handler even when one removes itself', () => {
    const b = bus();
    const got: string[] = [];

    const unsub = b.onWildcard(() => {
      got.push('wc1');
      unsub();
    });
    b.onWildcard(() => got.push('wc2'));

    b.emit('evt', {});
    expect(got).toEqual(['wc1', 'wc2']);
  });

  it('runs every pattern handler for the same pattern', () => {
    const b = bus();
    const got: string[] = [];

    const unsub = b.onPattern('user:*', () => {
      got.push('p1');
      unsub();
    });
    b.onPattern('user:*', () => got.push('p2'));

    b.emit('user:login', {});
    b.emit('user:login', {});
    expect(got).toEqual(['p1', 'p2', 'p2']);
  });

  it('does not double-fire a once handler on a re-entrant emit', () => {
    const b = bus();
    const got: string[] = [];

    b.once('evt', () => {
      got.push('outer');
      b.emit('evt', {});
    });

    b.emit('evt', {});
    expect(got).toEqual(['outer']);
  });

  it('does not call a handler subscribed during the in-flight dispatch', () => {
    const b = bus();
    const got: string[] = [];

    b.on('evt', () => {
      got.push('first');
      b.on('evt', () => got.push('late'));
    });

    b.emit('evt', {});
    expect(got).toEqual(['first']);

    got.length = 0;
    b.emit('evt', {});
    expect(got).toEqual(['first', 'late']);
  });
});

describe('event bus regression: F5 - once() wrappers are scoped per event', () => {
  it('off() cancels a once() subscription on the first of two events', () => {
    const b = bus();
    const got: string[] = [];
    const handler = () => got.push('h');

    b.once('alpha', handler);
    b.once('beta', handler);
    b.off('alpha', handler);

    // Previously the wrapper mapping was overwritten by the 'beta' call, so
    // off() looked in the wrong list and removed nothing.
    b.emit('alpha', {});
    expect(got).toEqual([]);
  });

  it('off() cancels a once() subscription on the second of two events', () => {
    const b = bus();
    const got: string[] = [];
    const handler = () => got.push('h');

    b.once('alpha', handler);
    b.once('beta', handler);
    b.off('beta', handler);

    b.emit('beta', {});
    expect(got).toEqual([]);
  });

  it('cancelling one event leaves the other subscription working', () => {
    const b = bus();
    const got: string[] = [];
    const handler = () => got.push('h');

    b.once('alpha', handler);
    b.once('beta', handler);
    b.off('alpha', handler);

    b.emit('beta', {});
    expect(got).toEqual(['h']);
  });

  it('cancelling one once() handler leaves a sibling on the same event', () => {
    const b = bus();
    const got: string[] = [];
    const first = () => got.push('first');

    b.once('evt', first);
    b.once('evt', () => got.push('second'));
    b.off('evt', first);

    b.emit('evt', {});
    expect(got).toEqual(['second']);
  });

  it('off() still removes a plain handler when a once() handler exists', () => {
    const b = bus();
    const got: string[] = [];

    b.once('evt', () => got.push('once'));
    const plain = () => got.push('plain');
    b.on('evt', plain);
    b.off('evt', plain);

    b.emit('evt', {});
    expect(got).toEqual(['once']);
  });

  it('dispatches a mixed once/on set correctly across two emits', () => {
    const b = bus();
    const got: string[] = [];

    b.on('e', () => got.push('a'));
    b.once('e', () => got.push('b'));
    b.on('e', () => got.push('c'));

    b.emit('e', {});
    b.emit('e', {});
    expect(got).toEqual(['a', 'b', 'c', 'a', 'c']);
  });
});
describe('event bus regression: once() unsubscribe drops its off() mapping', () => {
  it('off() removes an on() handler after a once() of it was unsubscribed', () => {
    const b = bus();
    const got: unknown[] = [];
    const h = (p: unknown) => got.push(p);

    b.once('evt', h)();
    b.on('evt', h);
    b.off('evt', h);

    b.emit('evt', 1);
    expect(got).toEqual([]);
  });

  it('unsubscribing an older once() keeps a newer once() cancellable by off()', () => {
    const b = bus();
    const got: unknown[] = [];
    const h = (p: unknown) => got.push(p);

    const first = b.once('evt', h);
    b.once('evt', h);
    first();
    b.off('evt', h);

    b.emit('evt', 1);
    expect(got).toEqual([]);
  });
});

describe('event bus regression: F10 - async handler rejections are isolated', () => {
  it('ignores a rejecting async handler like a throwing one', async () => {
    const unhandled: unknown[] = [];
    const probe = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', probe);
    try {
      const b = bus();
      const got: unknown[] = [];
      const fail = async (): Promise<void> => {
        await Promise.resolve();
        throw new Error('handler failed');
      };
      b.on('evt', fail);
      b.once('evt', fail);
      b.onWildcard(fail);
      b.onPattern('ev*', fail);
      b.on('evt', (payload) => got.push(payload));

      b.emit('evt', 1);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(got).toEqual([1]);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', probe);
    }
  });
});
