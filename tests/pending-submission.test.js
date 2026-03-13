/**
 * pending-submission.test.js
 * Tests SW pending submission logic with a mock chrome.storage.local.
 */

import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';

// ── Mock chrome.storage.local ────────────────────────────────────────────────
let store = {};
const chromeMock = {
  storage: {
    local: {
      get: jest.fn(async (keys) => {
        if (typeof keys === 'string') return { [keys]: store[keys] };
        if (Array.isArray(keys)) {
          return Object.fromEntries(keys.map(k => [k, store[k]]));
        }
        return { ...store };
      }),
      set: jest.fn(async (data) => { Object.assign(store, data); })
    }
  }
};
global.chrome = chromeMock;

// Import after globals are set
const {
  savePendingSubmission,
  getPendingSubmission,
  deletePendingSubmission,
  updatePendingSubmission,
  getPendingForTab,
  clearPendingForTab,
  cleanStaleSubmissions
} = await import('../lib/storage.js');

beforeEach(() => {
  store = {};
  jest.clearAllMocks();
});

describe('pending submissions: save and retrieve', () => {
  test('saves and retrieves by submissionId', async () => {
    const id = randomUUID();
    await savePendingSubmission(id, { tabId: 1, timestamp: Date.now(), data: { title: 'Eng' } });
    const rec = await getPendingSubmission(id);
    expect(rec.data.title).toBe('Eng');
    expect(rec.tabId).toBe(1);
  });

  test('returns null for unknown submissionId', async () => {
    const rec = await getPendingSubmission('nonexistent');
    expect(rec).toBeNull();
  });
});

describe('pending submissions: one-per-tab enforcement', () => {
  test('clearPendingForTab removes all entries for a tabId', async () => {
    const id1 = randomUUID();
    const id2 = randomUUID();
    await savePendingSubmission(id1, { tabId: 5, timestamp: Date.now(), data: {} });
    await savePendingSubmission(id2, { tabId: 5, timestamp: Date.now(), data: {} });
    await clearPendingForTab(5);
    expect(await getPendingSubmission(id1)).toBeNull();
    expect(await getPendingSubmission(id2)).toBeNull();
  });

  test('clearPendingForTab leaves other tabs alone', async () => {
    const id1 = randomUUID();
    const id2 = randomUUID();
    await savePendingSubmission(id1, { tabId: 5, timestamp: Date.now(), data: {} });
    await savePendingSubmission(id2, { tabId: 9, timestamp: Date.now(), data: {} });
    await clearPendingForTab(5);
    expect(await getPendingSubmission(id2)).not.toBeNull();
  });
});

describe('pending submissions: multi-step UPDATE', () => {
  test('merges partial data', async () => {
    const id = randomUUID();
    await savePendingSubmission(id, { tabId: 1, timestamp: Date.now(), data: { title: 'Eng', company: 'Acme' } });
    await updatePendingSubmission(id, { questions: ['Q1'], answers: ['A1'] });
    const rec = await getPendingSubmission(id);
    expect(rec.data.title).toBe('Eng');
    expect(rec.data.questions).toEqual(['Q1']);
  });

  test('returns false for unknown submissionId', async () => {
    const result = await updatePendingSubmission('bad-id', {});
    expect(result).toBe(false);
  });
});

describe('pending submissions: stale cleanup', () => {
  test('removes entries older than maxAgeMs', async () => {
    const id = randomUUID();
    const oldTs = Date.now() - 31 * 60 * 1000; // 31 min ago
    await savePendingSubmission(id, { tabId: 1, timestamp: oldTs, data: {} });
    await cleanStaleSubmissions(30 * 60 * 1000);
    expect(await getPendingSubmission(id)).toBeNull();
  });

  test('keeps fresh entries', async () => {
    const id = randomUUID();
    await savePendingSubmission(id, { tabId: 1, timestamp: Date.now(), data: {} });
    await cleanStaleSubmissions(30 * 60 * 1000);
    expect(await getPendingSubmission(id)).not.toBeNull();
  });
});

describe('pending submissions: getPendingForTab', () => {
  test('finds pending submission for tabId', async () => {
    const id = randomUUID();
    await savePendingSubmission(id, { tabId: 7, timestamp: Date.now(), data: { title: 'Dev' } });
    const result = await getPendingForTab(7);
    expect(result).not.toBeNull();
    expect(result.submissionId).toBe(id);
  });

  test('returns null when no pending for tabId', async () => {
    expect(await getPendingForTab(99)).toBeNull();
  });
});
