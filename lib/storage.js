/**
 * storage.js — Centralized chrome.storage access
 *
 * sync keys: sheetId, tabName, qaCaptureEnabled, autoDomains, defaultStatus
 * local keys: recentLogs, offlineQueue, pendingSubmissions, interceptorTokens
 */

export const SYNC_DEFAULTS = {
  sheetId: '',
  tabName: 'JobLog',
  qaCaptureEnabled: false,
  autoDomains: [],
  defaultStatus: 'Applied'
};

export const LOCAL_DEFAULTS = {
  recentLogs: [],
  offlineQueue: [],
  pendingSubmissions: {},
  interceptorTokens: {}
};

// --- Sync storage ---

export async function getSyncSettings() {
  const data = await chrome.storage.sync.get(Object.keys(SYNC_DEFAULTS));
  return { ...SYNC_DEFAULTS, ...data };
}

export async function setSyncSettings(updates) {
  await chrome.storage.sync.set(updates);
}

// --- Recent logs (local, capped at 50) ---

export async function getRecentLogs() {
  const { recentLogs = [] } = await chrome.storage.local.get('recentLogs');
  return recentLogs;
}

export async function addRecentLog(entry) {
  const { recentLogs = [] } = await chrome.storage.local.get('recentLogs');
  recentLogs.unshift(entry);
  if (recentLogs.length > 50) recentLogs.length = 50;
  await chrome.storage.local.set({ recentLogs });
}

// --- Offline queue ---

export async function getOfflineQueue() {
  const { offlineQueue = [] } = await chrome.storage.local.get('offlineQueue');
  return offlineQueue;
}

export async function enqueueOffline(entry) {
  const { offlineQueue = [] } = await chrome.storage.local.get('offlineQueue');
  offlineQueue.push({ ...entry, _queuedAt: Date.now(), _retries: 0, _nextRetry: Date.now() });
  await chrome.storage.local.set({ offlineQueue });
}

export async function setOfflineQueue(queue) {
  await chrome.storage.local.set({ offlineQueue: queue });
}

// --- Pending submissions ---

export async function getPendingSubmissions() {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  return pendingSubmissions;
}

export async function savePendingSubmission(submissionId, record) {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  pendingSubmissions[submissionId] = record;
  await chrome.storage.local.set({ pendingSubmissions });
}

export async function getPendingSubmission(submissionId) {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  return pendingSubmissions[submissionId] || null;
}

export async function deletePendingSubmission(submissionId) {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  delete pendingSubmissions[submissionId];
  await chrome.storage.local.set({ pendingSubmissions });
}

export async function updatePendingSubmission(submissionId, partialData) {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  if (!pendingSubmissions[submissionId]) return false;
  pendingSubmissions[submissionId].data = {
    ...pendingSubmissions[submissionId].data,
    ...partialData
  };
  pendingSubmissions[submissionId].updatedAt = Date.now();
  await chrome.storage.local.set({ pendingSubmissions });
  return true;
}

/** Remove stale pending submissions older than maxAgeMs (default 30 min) */
export async function cleanStaleSubmissions(maxAgeMs = 30 * 60 * 1000) {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  const now = Date.now();
  let changed = false;
  for (const [id, rec] of Object.entries(pendingSubmissions)) {
    if (now - rec.timestamp > maxAgeMs) {
      delete pendingSubmissions[id];
      changed = true;
    }
  }
  if (changed) await chrome.storage.local.set({ pendingSubmissions });
}

/** Find any pending submission for a given tabId */
export async function getPendingForTab(tabId) {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  for (const [id, rec] of Object.entries(pendingSubmissions)) {
    if (rec.tabId === tabId) return { submissionId: id, ...rec };
  }
  return null;
}

/** Remove any existing pending submission for a tabId (one-per-tab enforcement) */
export async function clearPendingForTab(tabId) {
  const { pendingSubmissions = {} } = await chrome.storage.local.get('pendingSubmissions');
  let changed = false;
  for (const [id, rec] of Object.entries(pendingSubmissions)) {
    if (rec.tabId === tabId) {
      delete pendingSubmissions[id];
      changed = true;
    }
  }
  if (changed) await chrome.storage.local.set({ pendingSubmissions });
}

// --- Interceptor tokens (in-memory cache, also persisted for SW restart resilience) ---

export async function getInterceptorToken(tabId) {
  const { interceptorTokens = {} } = await chrome.storage.local.get('interceptorTokens');
  return interceptorTokens[tabId] || null;
}

export async function setInterceptorToken(tabId, token) {
  const { interceptorTokens = {} } = await chrome.storage.local.get('interceptorTokens');
  interceptorTokens[tabId] = token;
  await chrome.storage.local.set({ interceptorTokens });
}

export async function clearAllInterceptorTokens() {
  await chrome.storage.local.set({ interceptorTokens: {} });
}
