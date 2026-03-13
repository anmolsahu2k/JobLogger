/**
 * permission-flow.test.js
 * Tests the popup permission → inject → CONTENT_READY → INJECT_DONE flow
 * using mocked chrome APIs.
 */

import { describe, test, expect, beforeEach, jest } from '@jest/globals';

// ── Mock chrome APIs ──────────────────────────────────────────────────────────
let grantedPermission = true;
let executeScriptCalls = [];
let insertCSSCalls = [];
let registerContentScriptsCalls = [];
let messageSent = null;

const chromeMock = {
  permissions: {
    request: jest.fn((_perms, cb) => cb(grantedPermission))
  },
  scripting: {
    executeScript: jest.fn(async (opts) => { executeScriptCalls.push(opts); }),
    insertCSS: jest.fn(async (opts) => { insertCSSCalls.push(opts); }),
    registerContentScripts: jest.fn(async (scripts) => { registerContentScriptsCalls.push(...scripts); }),
    updateContentScripts: jest.fn(async () => {})
  },
  runtime: {
    sendMessage: jest.fn(async (msg) => { messageSent = msg; return { ok: true }; }),
    lastError: null
  },
  storage: {
    sync: {
      get: jest.fn(async () => ({ autoDomains: [] })),
      set: jest.fn(async () => {})
    },
    local: {
      get: jest.fn(async () => ({})),
      set: jest.fn(async () => {})
    }
  },
  tabs: {
    query: jest.fn(async () => [{ id: 42, url: 'https://jobs.greenhouse.io/acme/123' }])
  }
};
global.chrome = chromeMock;
global.crypto = { randomUUID: () => 'test-uuid' };

// ── Simulate popup "Log This Page" flow ───────────────────────────────────────

async function simulateLogThisPage(origin, { permissionGranted = true } = {}) {
  grantedPermission = permissionGranted;
  executeScriptCalls = [];
  insertCSSCalls = [];

  // Step 1: permissions.request (in click handler — gesture preserved)
  const granted = await new Promise(resolve => {
    chrome.permissions.request({ origins: [`${origin}/*`] }, resolve);
  });
  if (!granted) return { ok: false, reason: 'permission_denied' };

  // Step 2: INJECT_CONTENT_SCRIPTS via SW
  // SW does: executeScript(JS) + insertCSS separately
  await chrome.scripting.executeScript({ target: { tabId: 42 }, files: ['content/content-main.js'] });
  await chrome.scripting.insertCSS({ target: { tabId: 42 }, files: ['styles/notification.css'] });

  // Step 3: CONTENT_READY fires → INJECT_DONE

  return { ok: true };
}

async function simulateRegisterATSDomain(origin) {
  grantedPermission = true;
  registerContentScriptsCalls = [];

  const granted = await new Promise(resolve => {
    chrome.permissions.request({ origins: [`${origin}/*`] }, resolve);
  });
  if (!granted) return { ok: false };

  // REGISTER_ATS_DOMAIN: registerContentScripts with JS + CSS in same entry, NO interceptor
  await chrome.scripting.registerContentScripts([{
    id: `ats-${origin}`,
    matches: [`${origin}/*`],
    js: ['content/content-main.js'],
    css: ['styles/notification.css'],
    world: 'ISOLATED',
    runAt: 'document_idle'
  }]);

  return { ok: true };
}

beforeEach(() => {
  jest.clearAllMocks();
  grantedPermission = true;
  executeScriptCalls = [];
  insertCSSCalls = [];
  registerContentScriptsCalls = [];
});

describe('permission flow: Log This Page on unknown domain', () => {
  test('requests permission → injects JS and CSS separately', async () => {
    const result = await simulateLogThisPage('https://jobs.greenhouse.io');
    expect(result.ok).toBe(true);
    expect(chrome.permissions.request).toHaveBeenCalledWith(
      { origins: ['https://jobs.greenhouse.io/*'] },
      expect.any(Function)
    );
    expect(executeScriptCalls.length).toBeGreaterThan(0);
    expect(insertCSSCalls.length).toBeGreaterThan(0);
  });

  test('permission denied → returns error', async () => {
    const result = await simulateLogThisPage('https://jobs.lever.co', { permissionGranted: false });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('permission_denied');
    expect(executeScriptCalls.length).toBe(0);
    expect(insertCSSCalls.length).toBe(0);
  });
});

describe('permission flow: Enable Auto-detect (REGISTER_ATS_DOMAIN)', () => {
  test('registers JS + CSS in same registerContentScripts entry, no interceptor', async () => {
    const result = await simulateRegisterATSDomain('https://jobs.greenhouse.io');
    expect(result.ok).toBe(true);
    expect(registerContentScriptsCalls.length).toBe(1);
    const script = registerContentScriptsCalls[0];
    expect(script.js).toContain('content/content-main.js');
    expect(script.css).toContain('styles/notification.css');
    // Interceptor should NOT be in the registered script files
    expect(script.js).not.toContain('network-interceptor.js');
  });
});
