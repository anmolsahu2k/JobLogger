/**
 * service-worker.js — JobLoggerOpus background service worker (MV3)
 *
 * Execution context rules:
 * - SW uses sender.tab.id from all content-script messages (never trust payload tabId)
 * - Only SW calls chrome.scripting.* and chrome.identity.*
 * - chrome.permissions.* is NEVER called here (popup only)
 */

import {
  getSyncSettings,
  getInterceptorToken,
  setInterceptorToken,
  clearAllInterceptorTokens,
  getPendingSubmissions,
  savePendingSubmission,
  getPendingSubmission,
  deletePendingSubmission,
  updatePendingSubmission,
  cleanStaleSubmissions,
  getPendingForTab,
  clearPendingForTab,
  getOfflineQueue,
  enqueueOffline,
  setOfflineQueue,
  addRecentLog,
  getRecentLogs
} from '../lib/storage.js';

import { appendRow, validateSheet, HEADERS } from '../lib/sheets-api.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function generateUUID() {
  return crypto.randomUUID();
}

/** Pending listeners for INJECT_DONE (keyed by tabId) */
const injectDoneListeners = new Map();

// ─── Auth ─────────────────────────────────────────────────────────────────────

async function getAuthToken(interactive = false) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive }, (token) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(token);
      }
    });
  });
}

async function revokeAndRefresh() {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive: false }, (token) => {
      if (token) {
        chrome.identity.removeCachedAuthToken({ token }, () => {
          chrome.identity.getAuthToken({ interactive: false }, (newToken) => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else resolve(newToken);
          });
        });
      } else {
        reject(new Error('No cached token to revoke'));
      }
    });
  });
}

// ─── Sheets logging ───────────────────────────────────────────────────────────

async function logApplication(data) {
  const settings = await getSyncSettings();
  if (!settings.sheetId) throw new Error('No sheet configured');

  const token = await getAuthToken(false);

  const row = [
    data.timestamp || new Date().toISOString(),
    data.company || '',
    data.title || '',
    data.url || '',
    data.dateApplied || new Date().toLocaleDateString(),
    data.location || '',
    data.salary || '',
    data.jobType || '',
    data.status || settings.defaultStatus || 'Applied',
    data.platform || '',
    data.description || '',
    data.skills || '',
    data.recruiter || '',
    Array.isArray(data.questions) ? JSON.stringify(data.questions) : (data.questions || ''),
    Array.isArray(data.answers) ? JSON.stringify(data.answers) : (data.answers || ''),
    data.notes || ''
  ];

  try {
    await appendRow(token, settings.sheetId, settings.tabName, row);
  } catch (err) {
    if (err.status === 401) {
      const freshToken = await revokeAndRefresh();
      await appendRow(freshToken, settings.sheetId, settings.tabName, row);
    } else {
      throw err;
    }
  }

  await addRecentLog({ ...data, timestamp: row[0] });
}

// ─── Offline queue ────────────────────────────────────────────────────────────

const BACKOFF_SCHEDULE = [1, 2, 4, 8, 16, 32, 60]; // minutes

async function flushOfflineQueue() {
  const queue = await getOfflineQueue();
  if (queue.length === 0) return;

  const now = Date.now();
  const remaining = [];

  for (const entry of queue) {
    if (entry._nextRetry > now) {
      remaining.push(entry);
      continue;
    }
    try {
      await logApplication(entry);
      // Successfully flushed — don't add back to remaining
    } catch {
      const retries = (entry._retries || 0) + 1;
      const backoffMinutes = BACKOFF_SCHEDULE[Math.min(retries - 1, BACKOFF_SCHEDULE.length - 1)];
      remaining.push({
        ...entry,
        _retries: retries,
        _nextRetry: now + backoffMinutes * 60 * 1000
      });
    }
  }

  await setOfflineQueue(remaining);
}

// ─── Dedup ────────────────────────────────────────────────────────────────────

function canonicalizeURL(url) {
  try {
    const u = new URL(url);
    // Remove tracking params
    ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','ref','referer'].forEach(p => u.searchParams.delete(p));
    return u.origin + u.pathname;
  } catch {
    return url;
  }
}

async function checkDuplicate(data) {
  const logs = await getRecentLogs();
  const now = Date.now();
  const canonUrl = canonicalizeURL(data.url || '');
  const window24h = 24 * 60 * 60 * 1000;

  return logs.some(log => {
    const logTime = new Date(log.timestamp).getTime();
    if (now - logTime > window24h) return false;
    const logUrl = canonicalizeURL(log.url || '');
    return logUrl === canonUrl &&
      (log.company || '').toLowerCase() === (data.company || '').toLowerCase() &&
      (log.title || '').toLowerCase() === (data.title || '').toLowerCase();
  });
}

// ─── Network interceptor injection ───────────────────────────────────────────

/**
 * The interceptor function injected into the MAIN world.
 * Token is passed as an argument and kept in IIFE closure — never on window.
 */
function interceptorFunc(token) {
  if (window.__jobLoggerInjected) return;
  window.__jobLoggerInjected = true;

  const _tok = token;

  const APPLY_PATTERNS = [
    /\/apply/i,
    /\/application/i,
    /\/submit/i,
    /\/easy-apply/i,
    /applyonline/i,
    /jobapply/i
  ];

  function isApplyEndpoint(url) {
    return APPLY_PATTERNS.some(re => re.test(url));
  }

  function handleSuccessResponse(url) {
    window.postMessage({ type: 'JOB_APPLY_SUCCESS', token: _tok, url }, '*');
  }

  // Patch fetch
  const _origFetch = window.fetch;
  window.fetch = function (...args) {
    const req = args[0];
    const url = req instanceof Request ? req.url : String(req);
    const method = (req instanceof Request ? req.method : (args[1] && args[1].method) || 'GET').toUpperCase();

    return _origFetch.apply(this, args).then(res => {
      if (['POST', 'PUT', 'PATCH'].includes(method) && res.ok && isApplyEndpoint(url)) {
        handleSuccessResponse(url);
      }
      return res;
    });
  };

  // Patch XHR
  const _origOpen = XMLHttpRequest.prototype.open;
  const _origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._jlMethod = method;
    this._jlUrl = url;
    return _origOpen.apply(this, [method, url, ...rest]);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      if (
        ['POST', 'PUT', 'PATCH'].includes((this._jlMethod || '').toUpperCase()) &&
        this.status >= 200 && this.status < 300 &&
        isApplyEndpoint(this._jlUrl || '')
      ) {
        handleSuccessResponse(this._jlUrl);
      }
    });
    return _origSend.apply(this, args);
  };
}

async function handleRequestInterceptor(tabId) {
  // Check cache first
  const cached = await getInterceptorToken(tabId);
  if (cached) return { token: cached };

  // Generate new token and inject
  const token = generateUUID();

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: interceptorFunc,
      args: [token]
    });
    await setInterceptorToken(tabId, token);
    return { token };
  } catch (err) {
    console.error('[SW] Failed to inject interceptor:', err);
    return { token: null, error: err.message };
  }
}

// ─── Scraper refresh (re-inject latest on-disk scraper files) ────────────────
// Handshake is a SPA — manifest-declared content scripts are injected once and
// become stale after extension reloads or file changes.  Re-injecting the
// scraper modules before each scrape ensures window.JobLogger.base /
// window.JobLogger.scrapeHandshake / etc. always run the latest code.

const PLATFORM_SCRAPERS = {
  'linkedin.com':       ['content/scraper-base.js', 'content/scraper-linkedin.js', 'content/scraper-generic.js'],
  'indeed.com':         ['content/scraper-base.js', 'content/scraper-indeed.js', 'content/scraper-generic.js'],
  'glassdoor.com':      ['content/scraper-base.js', 'content/scraper-glassdoor.js', 'content/scraper-generic.js'],
  'wellfound.com':      ['content/scraper-base.js', 'content/scraper-wellfound.js', 'content/scraper-generic.js'],
  'joinhandshake.com':  ['content/scraper-base.js', 'content/scraper-handshake.js', 'content/scraper-generic.js']
};

function getScraperFiles(url) {
  try {
    const host = new URL(url).hostname;
    for (const [domain, files] of Object.entries(PLATFORM_SCRAPERS)) {
      if (host.includes(domain)) return files;
    }
  } catch { /* bad URL */ }
  return ['content/scraper-base.js', 'content/scraper-generic.js'];
}

async function handleRefreshScrapers(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const files = getScraperFiles(tab.url || '');
    await chrome.scripting.executeScript({
      target: { tabId },
      files
    });
    return { ok: true };
  } catch (err) {
    console.error('[SW] Failed to refresh scrapers:', err);
    return { ok: false, error: err.message };
  }
}

// ─── Content script injection (manual / one-time for unknown domains) ─────────

const COMMON_CONTENT_FILES = [
  'content/scraper-base.js',
  'content/scraper-generic.js',
  'content/form-capture.js',
  'content/detector.js',
  'content/content-main.js'
];

async function handleInjectContentScripts(tabId, sendResponse) {
  // Set up CONTENT_READY listener BEFORE injecting (prevents race)
  const readyPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      injectDoneListeners.delete(tabId);
      reject(new Error('CONTENT_READY timeout (10s)'));
    }, 10000);

    injectDoneListeners.set(tabId, () => {
      clearTimeout(timer);
      injectDoneListeners.delete(tabId);
      resolve();
    });
  });

  try {
    // Step A: inject JS
    await chrome.scripting.executeScript({
      target: { tabId },
      files: COMMON_CONTENT_FILES
    });

    // Step B: inject CSS
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['styles/notification.css']
    });

    // Step C: await CONTENT_READY
    await readyPromise;
    sendResponse({ ok: true });
  } catch (err) {
    injectDoneListeners.delete(tabId);
    sendResponse({ ok: false, error: err.message });
  }
}

// ─── ATS domain registration ──────────────────────────────────────────────────

async function handleRegisterATSDomain(origin) {
  const settings = await getSyncSettings();
  const autoDomains = settings.autoDomains || [];

  const matchPattern = origin.replace(/\/$/, '') + '/*';

  if (!autoDomains.includes(matchPattern)) {
    autoDomains.push(matchPattern);
    await chrome.storage.sync.set({ autoDomains });
  }

  const scriptId = `ats-${origin.replace(/[^a-z0-9]/gi, '-')}`;

  try {
    await chrome.scripting.registerContentScripts([{
      id: scriptId,
      matches: [matchPattern],
      js: COMMON_CONTENT_FILES,
      css: ['styles/notification.css'],
      world: 'ISOLATED',
      runAt: 'document_idle',
      persistAcrossSessions: true
    }]);
  } catch (err) {
    // If already registered, update it
    if (err.message && err.message.includes('already')) {
      await chrome.scripting.updateContentScripts([{
        id: scriptId,
        matches: [matchPattern],
        js: COMMON_CONTENT_FILES,
        css: ['styles/notification.css']
      }]);
    } else {
      throw err;
    }
  }
}

async function reRegisterAllATSDomains() {
  const settings = await getSyncSettings();
  const autoDomains = settings.autoDomains || [];

  for (const matchPattern of autoDomains) {
    const origin = matchPattern.replace(/\/\*$/, '');
    const scriptId = `ats-${origin.replace(/[^a-z0-9]/gi, '-')}`;
    try {
      await chrome.scripting.registerContentScripts([{
        id: scriptId,
        matches: [matchPattern],
        js: COMMON_CONTENT_FILES,
        css: ['styles/notification.css'],
        world: 'ISOLATED',
        runAt: 'document_idle',
        persistAcrossSessions: true
      }]);
    } catch {
      // Already registered — that's fine
    }
  }
}

// ─── Message router ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = sender.tab ? sender.tab.id : null;

  switch (message.type) {

    case 'REQUEST_INTERCEPTOR': {
      if (!tabId) { sendResponse({ error: 'No tabId' }); return false; }
      handleRequestInterceptor(tabId).then(sendResponse);
      return true; // async
    }

    case 'REFRESH_SCRAPERS': {
      // Re-inject latest scraper files into a tab before scraping.
      // tabId comes from sender.tab (content script) or message.tabId (popup).
      const refreshTabId = tabId || message.tabId;
      if (!refreshTabId) { sendResponse({ ok: false, error: 'No tabId' }); return false; }
      handleRefreshScrapers(refreshTabId).then(sendResponse);
      return true;
    }

    case 'INJECT_CONTENT_SCRIPTS': {
      // This comes from popup — get active tab
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (!tabs[0]) { sendResponse({ ok: false, error: 'No active tab' }); return; }
        handleInjectContentScripts(tabs[0].id, sendResponse);
      });
      return true;
    }

    case 'CONTENT_READY': {
      const listener = injectDoneListeners.get(tabId);
      if (listener) listener();
      sendResponse({ ok: true });
      return false;
    }

    case 'SAVE_PENDING_SUBMISSION': {
      if (!tabId) { sendResponse({ error: 'No tabId' }); return false; }
      (async () => {
        await cleanStaleSubmissions();
        await clearPendingForTab(tabId); // one-per-tab enforcement
        const submissionId = generateUUID();
        await savePendingSubmission(submissionId, {
          tabId,
          timestamp: Date.now(),
          updatedAt: Date.now(),
          data: message.data || {}
        });
        sendResponse({ submissionId });
      })();
      return true;
    }

    case 'UPDATE_PENDING_SUBMISSION': {
      (async () => {
        const ok = await updatePendingSubmission(message.submissionId, message.partialData || {});
        sendResponse({ ok });
      })();
      return true;
    }

    case 'COMPLETE_PENDING_SUBMISSION': {
      (async () => {
        const rec = await getPendingSubmission(message.submissionId);
        if (!rec) { sendResponse({ ok: false, error: 'Not found' }); return; }
        try {
          const isDup = await checkDuplicate(rec.data);
          await logApplication({ ...rec.data, _duplicate: isDup });
          await deletePendingSubmission(message.submissionId);
          sendResponse({ ok: true, duplicate: isDup });
        } catch (err) {
          // Offline — queue it
          await enqueueOffline(rec.data);
          await deletePendingSubmission(message.submissionId);
          sendResponse({ ok: true, queued: true });
        }
      })();
      return true;
    }

    case 'CHECK_PENDING_FOR_CURRENT_TAB': {
      if (!tabId) { sendResponse(null); return false; }
      getPendingForTab(tabId).then(sendResponse);
      return true;
    }

    case 'LOG_APPLICATION': {
      (async () => {
        try {
          const isDup = await checkDuplicate(message.data);
          await logApplication({ ...message.data, _duplicate: isDup });
          sendResponse({ ok: true, duplicate: isDup });
        } catch (err) {
          await enqueueOffline(message.data);
          sendResponse({ ok: true, queued: true, error: err.message });
        }
      })();
      return true;
    }

    case 'GET_AUTH_TOKEN': {
      getAuthToken(message.interactive || false)
        .then(token => sendResponse({ token }))
        .catch(err => sendResponse({ error: err.message }));
      return true;
    }

    case 'SIGN_OUT': {
      (async () => {
        try {
          const token = await getAuthToken(false);
          await new Promise((res) => chrome.identity.removeCachedAuthToken({ token }, res));
        } catch { /* nothing cached */ }
        sendResponse({ ok: true });
      })();
      return true;
    }

    case 'CHECK_SHEET': {
      (async () => {
        try {
          const token = await getAuthToken(false);
          const settings = await getSyncSettings();
          const result = await validateSheet(token, settings.sheetId, settings.tabName);
          sendResponse({ ok: true, ...result });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
      })();
      return true;
    }

    case 'FLUSH_QUEUE': {
      flushOfflineQueue().then(() => sendResponse({ ok: true }));
      return true;
    }

    case 'REGISTER_ATS_DOMAIN': {
      handleRegisterATSDomain(message.origin)
        .then(() => sendResponse({ ok: true }))
        .catch(err => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    case 'GET_RECENT_LOGS': {
      getRecentLogs().then(logs => sendResponse({ logs }));
      return true;
    }

    case 'GET_SETTINGS': {
      getSyncSettings().then(settings => sendResponse({ settings }));
      return true;
    }

    case 'SAVE_SETTINGS': {
      chrome.storage.sync.set(message.settings || {})
        .then(() => sendResponse({ ok: true }))
        .catch(err => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    default:
      return false;
  }
});

// ─── Alarm handler ────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'flush-queue') {
    flushOfflineQueue().catch(console.error);
  }
});

// ─── Startup / install ────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(async () => {
  chrome.alarms.create('flush-queue', { periodInMinutes: 5 });
  await clearAllInterceptorTokens();
  await reRegisterAllATSDomains();
});

chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create('flush-queue', { periodInMinutes: 5 });
  await clearAllInterceptorTokens();
  await reRegisterAllATSDomains();
  await flushOfflineQueue();
});
