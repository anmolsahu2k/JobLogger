/**
 * queue-replay.test.js — Tests offline queue and exponential backoff logic
 */

import { describe, test, expect, beforeEach, jest } from '@jest/globals';

let store = {};
const chromeMock = {
  storage: {
    local: {
      get: jest.fn(async (keys) => {
        if (typeof keys === 'string') return { [keys]: store[keys] };
        if (Array.isArray(keys)) return Object.fromEntries(keys.map(k => [k, store[k]]));
        return { ...store };
      }),
      set: jest.fn(async (data) => { Object.assign(store, data); })
    }
  }
};
global.chrome = chromeMock;

const { getOfflineQueue, enqueueOffline, setOfflineQueue } = await import('../lib/storage.js');

// Backoff schedule (minutes)
const BACKOFF_SCHEDULE = [1, 2, 4, 8, 16, 32, 60];

async function flushOfflineQueue(logFn) {
  const queue = await getOfflineQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0 };
  const now = Date.now();
  const remaining = [];
  let flushed = 0;
  for (const entry of queue) {
    if (entry._nextRetry > now) { remaining.push(entry); continue; }
    try {
      await logFn(entry);
      flushed++;
    } catch {
      const retries = (entry._retries || 0) + 1;
      const backoffMin = BACKOFF_SCHEDULE[Math.min(retries - 1, BACKOFF_SCHEDULE.length - 1)];
      remaining.push({ ...entry, _retries: retries, _nextRetry: now + backoffMin * 60 * 1000 });
    }
  }
  await setOfflineQueue(remaining);
  return { flushed, remaining: remaining.length };
}

beforeEach(() => {
  store = {};
  jest.clearAllMocks();
});

describe('offline queue: enqueue and flush', () => {
  test('enqueues entries with metadata', async () => {
    await enqueueOffline({ title: 'Eng', company: 'Acme' });
    const queue = await getOfflineQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].title).toBe('Eng');
    expect(queue[0]._queuedAt).toBeDefined();
    expect(queue[0]._retries).toBe(0);
  });

  test('successful flush removes entry', async () => {
    await enqueueOffline({ title: 'Dev' });
    const successLog = jest.fn();
    const { flushed, remaining } = await flushOfflineQueue(successLog);
    expect(flushed).toBe(1);
    expect(remaining).toBe(0);
    expect(successLog).toHaveBeenCalledTimes(1);
  });

  test('failed flush reschedules with backoff', async () => {
    await enqueueOffline({ title: 'Eng' });
    const failLog = jest.fn().mockRejectedValue(new Error('Network error'));
    const { flushed, remaining } = await flushOfflineQueue(failLog);
    expect(flushed).toBe(0);
    expect(remaining).toBe(1);
    const queue = await getOfflineQueue();
    expect(queue[0]._retries).toBe(1);
    expect(queue[0]._nextRetry).toBeGreaterThan(Date.now());
  });

  test('backoff increases exponentially', async () => {
    // Pre-populate with 2 retries already done
    store.offlineQueue = [{
      title: 'Test',
      _retries: 2,
      _nextRetry: 0, // ready to retry
      _queuedAt: Date.now() - 10000
    }];
    const failLog = jest.fn().mockRejectedValue(new Error('fail'));
    await flushOfflineQueue(failLog);
    const queue = await getOfflineQueue();
    // 3rd retry = backoff index 2 = 4 minutes
    expect(queue[0]._retries).toBe(3);
    const expected4min = Date.now() + 4 * 60 * 1000;
    expect(queue[0]._nextRetry).toBeGreaterThan(Date.now() + 3 * 60 * 1000);
    expect(queue[0]._nextRetry).toBeLessThan(expected4min + 5000);
  });

  test('respects _nextRetry — does not retry early', async () => {
    store.offlineQueue = [{
      title: 'Test',
      _retries: 1,
      _nextRetry: Date.now() + 60000, // 1 minute from now
      _queuedAt: Date.now()
    }];
    const logFn = jest.fn();
    const { flushed, remaining } = await flushOfflineQueue(logFn);
    expect(flushed).toBe(0);
    expect(remaining).toBe(1);
    expect(logFn).not.toHaveBeenCalled();
  });

  test('caps backoff at 60 minutes', async () => {
    store.offlineQueue = [{
      title: 'Test',
      _retries: 10, // way past schedule length
      _nextRetry: 0,
      _queuedAt: Date.now()
    }];
    const failLog = jest.fn().mockRejectedValue(new Error('fail'));
    await flushOfflineQueue(failLog);
    const queue = await getOfflineQueue();
    expect(queue[0]._nextRetry).toBeLessThan(Date.now() + 61 * 60 * 1000);
    expect(queue[0]._nextRetry).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
  });
});
