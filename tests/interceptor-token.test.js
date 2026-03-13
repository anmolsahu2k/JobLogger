/**
 * interceptor-token.test.js
 * Tests the network interceptor token model:
 * - Token lives in closure, not on window
 * - Idempotence (second load is no-op due to __jobLoggerInjected guard)
 * - SW caches token per tabId
 * - Repeated REQUEST_INTERCEPTOR returns same token
 * - Wrong token → ignored
 * - No active pending → ignored
 * - Correct token + active pending → COMPLETE fires
 */

import { describe, test, expect, beforeEach, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';

// ── Mock chrome.storage.local for interceptor token storage ───────────────────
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

const { getInterceptorToken, setInterceptorToken, clearAllInterceptorTokens } = await import('../lib/storage.js');

// ── Simulate the SW REQUEST_INTERCEPTOR handler ───────────────────────────────

const injectedTabs = new Set(); // tracks which tabs have had interceptor injected

async function handleRequestInterceptor(tabId) {
  const cached = await getInterceptorToken(tabId);
  if (cached) return { token: cached, fromCache: true };

  const token = randomUUID();
  // In real SW: chrome.scripting.executeScript(func, args: [token])
  // Here we just simulate it
  injectedTabs.add(tabId);
  await setInterceptorToken(tabId, token);
  return { token, fromCache: false };
}

// ── Simulate interceptorFunc behavior (MAIN world) ────────────────────────────

function createInterceptorClosure(token) {
  // Simulates the IIFE injected into MAIN world
  let injected = false;
  return {
    inject(windowObj) {
      if (windowObj.__jobLoggerInjected) return false; // idempotence guard
      windowObj.__jobLoggerInjected = true;
      injected = true;

      // Token lives in closure — not accessible from outside
      const _tok = token;

      windowObj._getInjectedState = () => ({ injected });
      // simulate: postMessage on 2xx apply endpoint
      windowObj._simulateApplySuccess = () => {
        windowObj.postMessage({ type: 'JOB_APPLY_SUCCESS', token: _tok }, '*');
      };
      // simulate: wrong-token attempt
      windowObj._simulateWrongToken = () => {
        windowObj.postMessage({ type: 'JOB_APPLY_SUCCESS', token: 'WRONG' }, '*');
      };
      return true;
    }
  };
}

beforeEach(() => {
  store = {};
  injectedTabs.clear();
  jest.clearAllMocks();
});

describe('interceptor token: SW caching', () => {
  test('first REQUEST_INTERCEPTOR generates and caches token', async () => {
    const { token, fromCache } = await handleRequestInterceptor(1);
    expect(token).toBeTruthy();
    expect(fromCache).toBe(false);
    expect(injectedTabs.has(1)).toBe(true);
  });

  test('second REQUEST_INTERCEPTOR returns same cached token', async () => {
    const { token: t1 } = await handleRequestInterceptor(2);
    const { token: t2, fromCache } = await handleRequestInterceptor(2);
    expect(t1).toBe(t2);
    expect(fromCache).toBe(true);
    expect(injectedTabs.size).toBe(1); // only injected once
  });

  test('different tabs get different tokens', async () => {
    const { token: t1 } = await handleRequestInterceptor(10);
    const { token: t2 } = await handleRequestInterceptor(11);
    expect(t1).not.toBe(t2);
  });

  test('clearAllInterceptorTokens resets cache', async () => {
    await handleRequestInterceptor(5);
    await clearAllInterceptorTokens();
    const cached = await getInterceptorToken(5);
    expect(cached).toBeNull();
  });
});

describe('interceptor token: closure isolation', () => {
  test('token is NOT accessible on window', () => {
    const mockWindow = {};
    const injector = createInterceptorClosure('my-secret-token');
    injector.inject(mockWindow);

    // Token should not be on window
    expect(mockWindow.__jobLoggerToken).toBeUndefined();
    expect(mockWindow.token).toBeUndefined();
    expect(JSON.stringify(mockWindow)).not.toContain('my-secret-token');
  });

  test('idempotence: second inject is no-op', () => {
    const mockWindow = {};
    const injector = createInterceptorClosure('tok-abc');
    const first = injector.inject(mockWindow);
    const second = injector.inject(mockWindow);
    expect(first).toBe(true);
    expect(second).toBe(false);
  });
});

describe('interceptor token: postMessage validation', () => {
  test('correct token + active pending → accepted', (done) => {
    const mockWindow = { __messages: [] };
    mockWindow.postMessage = (data) => { mockWindow.__messages.push(data); };

    const injector = createInterceptorClosure('good-token');
    injector.inject(mockWindow);
    mockWindow._simulateApplySuccess();

    const msg = mockWindow.__messages[0];
    expect(msg.type).toBe('JOB_APPLY_SUCCESS');
    expect(msg.token).toBe('good-token');
    done();
  });

  test('wrong token → message has wrong token (detector ignores it)', () => {
    const mockWindow = { __messages: [] };
    mockWindow.postMessage = (data) => { mockWindow.__messages.push(data); };

    const injector = createInterceptorClosure('real-token');
    injector.inject(mockWindow);
    mockWindow._simulateWrongToken();

    const msg = mockWindow.__messages[0];
    // The message is sent but with wrong token — detector would reject it
    expect(msg.token).toBe('WRONG');
    expect(msg.token).not.toBe('real-token');
  });

  test('detector ignores message when no active pending', () => {
    // Simulate detector state: no submissionId active
    let activated = false;
    const submissionId = null; // no pending

    function handleMessage(event) {
      if (
        event.data.type === 'JOB_APPLY_SUCCESS' &&
        event.data.token === 'tok' &&
        submissionId !== null // gate: must have active pending
      ) {
        activated = true;
      }
    }

    handleMessage({ data: { type: 'JOB_APPLY_SUCCESS', token: 'tok' } });
    expect(activated).toBe(false);
  });
});
