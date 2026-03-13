/**
 * popup.js — JobLoggerOpus popup UI controller
 *
 * Execution context rules:
 * - chrome.permissions.request MUST be called only in direct click handlers (gesture preservation)
 * - All chrome.scripting.* and chrome.identity.* calls go through SW messages
 */

'use strict';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sw(type, payload = {}) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, ...payload }, resolve);
  });
}

function show(el) { el.classList.remove('hidden'); }
function hide(el) { el.classList.add('hidden'); }
function setError(el, msg) { el.textContent = msg; show(el); }
function clearMsg(el) { el.textContent = ''; hide(el); }

function setLoading(on) {
  const el = document.getElementById('loading');
  on ? show(el) : hide(el);
}

// ─── State ────────────────────────────────────────────────────────────────────

let currentTab = null;
let currentOrigin = null;
let isKnownPlatform = false;

const KNOWN_ORIGINS = [
  'https://www.linkedin.com',
  'https://www.indeed.com',
  'https://www.glassdoor.com',
  'https://wellfound.com',
  'https://app.joinhandshake.com'
];

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  // Get current tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;
  try {
    currentOrigin = new URL(tab.url).origin;
  } catch {
    currentOrigin = null;
  }

  isKnownPlatform = KNOWN_ORIGINS.some(o => tab.url && tab.url.startsWith(o));

  // Check auth
  const authRes = await sw('GET_AUTH_TOKEN', { interactive: false });
  const token = authRes && authRes.token;
  if (!token) {
    showAuthSection();
    return;
  }

  // Check sheet configured
  const { settings } = await sw('GET_SETTINGS');
  if (!settings.sheetId) {
    showSetupSection();
    return;
  }

  showMainSection(settings);
});

// ─── Sections ─────────────────────────────────────────────────────────────────

function showAuthSection() {
  show(document.getElementById('section-auth'));
}

function showSetupSection() {
  show(document.getElementById('section-setup'));
  // Pre-fill signout button
  show(document.getElementById('btn-signout'));
}

async function showMainSection(settings) {
  show(document.getElementById('section-main'));
  show(document.getElementById('btn-signout'));

  // Populate settings fields
  document.getElementById('settings-sheet-id').value = settings.sheetId || '';
  document.getElementById('settings-tab-name').value = settings.tabName || 'JobLog';
  document.getElementById('settings-default-status').value = settings.defaultStatus || 'Applied';
  document.getElementById('settings-qa-capture').checked = !!settings.qaCaptureEnabled;

  // Page platform badge
  const platformEl = document.getElementById('page-platform');
  const platform = detectPlatformName(currentTab.url);
  if (platform) platformEl.textContent = platform;

  // Auto-detect button: show only for unknown, non-file pages
  if (!isKnownPlatform && currentOrigin && currentOrigin.startsWith('http')) {
    show(document.getElementById('btn-enable-auto'));
  }

  // Check if current page is supported
  const statusEl = document.getElementById('page-status');
  if (!currentOrigin || !currentTab.url.startsWith('http')) {
    statusEl.textContent = 'Not a job page';
    document.getElementById('btn-log-page').disabled = true;
  }

  // Load recent logs
  await loadRecentLogs();
}

function detectPlatformName(url) {
  if (!url) return '';
  if (url.includes('linkedin.com')) return 'LinkedIn';
  if (url.includes('indeed.com')) return 'Indeed';
  if (url.includes('glassdoor.com')) return 'Glassdoor';
  if (url.includes('wellfound.com')) return 'Wellfound';
  if (url.includes('joinhandshake.com')) return 'Handshake';
  return 'Unknown';
}

// ─── Auth section handlers ────────────────────────────────────────────────────

document.getElementById('btn-signin').addEventListener('click', async () => {
  const errEl = document.getElementById('auth-error');
  clearMsg(errEl);
  setLoading(true);
  const res = await sw('GET_AUTH_TOKEN', { interactive: true });
  setLoading(false);
  const token = res && res.token;
  const error = res && res.error;
  if (!token) {
    setError(errEl, `Sign-in failed: ${error || 'Unknown error. Check that your OAuth client_id is set in manifest.json.'}`);
    return;
  }
  location.reload();
});

document.getElementById('btn-signout').addEventListener('click', async () => {
  await sw('SIGN_OUT');
  location.reload();
});

// ─── Setup section handlers ───────────────────────────────────────────────────

document.getElementById('btn-save-sheet').addEventListener('click', async () => {
  const sheetId = document.getElementById('input-sheet-id').value.trim();
  const tabName = document.getElementById('input-tab-name').value.trim() || 'JobLog';
  const errEl = document.getElementById('setup-error');
  clearMsg(errEl);

  if (!sheetId) {
    setError(errEl, 'Sheet ID is required.');
    return;
  }

  setLoading(true);
  await sw('SAVE_SETTINGS', { settings: { sheetId, tabName } });
  const { ok, error } = await sw('CHECK_SHEET');
  setLoading(false);

  if (!ok) {
    setError(errEl, `Could not verify sheet: ${error}`);
    return;
  }

  location.reload();
});

// ─── Main section: Log This Page ─────────────────────────────────────────────

document.getElementById('btn-log-page').addEventListener('click', async () => {
  const errEl = document.getElementById('action-error');
  const successEl = document.getElementById('action-success');
  clearMsg(errEl);
  clearMsg(successEl);

  const btn = document.getElementById('btn-log-page');
  btn.disabled = true;

  try {
    if (!isKnownPlatform) {
      // Unknown domain — request permission first (gesture preserved in this handler)
      const granted = await requestHostPermission(currentOrigin);
      if (!granted) {
        setError(errEl, 'Permission denied. Cannot log this page.');
        return;
      }

      // Inject content scripts
      setLoading(true);
      const { ok, error } = await sw('INJECT_CONTENT_SCRIPTS');
      setLoading(false);

      if (!ok) {
        setError(errEl, `Injection failed: ${error}`);
        return;
      }
    }

    // Re-inject latest scraper files before scraping (fixes stale content scripts)
    setLoading(true);
    await sw('REFRESH_SCRAPERS', { tabId: currentTab.id });

    // Send SCRAPE_PAGE to the content script
    const response = await chrome.tabs.sendMessage(currentTab.id, { type: 'SCRAPE_PAGE' });
    setLoading(false);

    if (!response || !response.ok) {
      setError(errEl, response?.error || 'Could not scrape this page.');
      return;
    }

    if (response.duplicate) {
      successEl.textContent = 'Logged! (possible duplicate — already logged recently)';
    } else if (response.queued) {
      const isAuthError = response.error && /credential|auth|token|oauth|sign.?in/i.test(response.error);
      successEl.textContent = isAuthError
        ? 'Saved offline — please sign out and back in to restore Sheets access.'
        : 'Saved offline — will sync when reconnected.';
    } else {
      successEl.textContent = `Logged: ${response.title || 'job'} at ${response.company || 'company'}`;
    }
    show(successEl);

    await loadRecentLogs();

  } catch (err) {
    setLoading(false);
    setError(errEl, err.message && err.message.includes('Receiving end')
      ? 'Content script not ready — try reloading the page first.'
      : (err.message || 'Unexpected error.'));
  } finally {
    btn.disabled = false;
    setLoading(false);
  }
});

// ─── Main section: Enable Auto-detect ────────────────────────────────────────

document.getElementById('btn-enable-auto').addEventListener('click', async () => {
  const errEl = document.getElementById('action-error');
  clearMsg(errEl);

  // Request permission (gesture preserved)
  const granted = await requestHostPermission(currentOrigin);
  if (!granted) {
    setError(errEl, 'Permission denied. Auto-detect not enabled.');
    return;
  }

  setLoading(true);
  const { ok, error } = await sw('REGISTER_ATS_DOMAIN', { origin: currentOrigin });
  setLoading(false);

  if (!ok) {
    setError(errEl, `Failed to register domain: ${error}`);
    return;
  }

  const successEl = document.getElementById('action-success');
  successEl.textContent = `Auto-detect enabled for ${currentOrigin}`;
  show(successEl);
  hide(document.getElementById('btn-enable-auto'));
});

// ─── Main section: Copy Description ──────────────────────────────────────────

document.getElementById('btn-copy-desc').addEventListener('click', async () => {
  const errEl = document.getElementById('action-error');
  const successEl = document.getElementById('action-success');
  clearMsg(errEl);
  clearMsg(successEl);

  const btn = document.getElementById('btn-copy-desc');
  btn.disabled = true;

  try {
    // Re-inject latest scraper files before scraping (fixes stale content scripts)
    await sw('REFRESH_SCRAPERS', { tabId: currentTab.id });

    const response = await chrome.tabs.sendMessage(currentTab.id, { type: 'GET_JOB_DATA' });
    if (!response || !response.ok) {
      setError(errEl, (response && response.error) ? `Scrape error: ${response.error}` : 'Content script not ready — try reloading the page first.');
      return;
    }

    const d = response.data;
    const parts = [];
    if (d.title) parts.push(`Title: ${d.title}`);
    if (d.company) parts.push(`Company: ${d.company}`);
    if (d.location) parts.push(`Location: ${d.location}`);
    if (d.salary) parts.push(`Salary: ${d.salary}`);
    if (d.jobType) parts.push(`Type: ${d.jobType}`);
    if (d.url) parts.push(`URL: ${d.url}`);
    if (d.description) parts.push(`\n${d.description}`);

    await navigator.clipboard.writeText(parts.join('\n'));
    successEl.textContent = 'Copied to clipboard!';
    show(successEl);
    setTimeout(() => hide(successEl), 2000);
  } catch (err) {
    setError(errEl, err.message && err.message.includes('Receiving end')
      ? 'Content script not ready — try reloading the page first.'
      : (err.message || 'Could not copy.'));
  } finally {
    btn.disabled = false;
  }
});

// ─── Permission helper ────────────────────────────────────────────────────────

function requestHostPermission(origin) {
  return new Promise((resolve) => {
    chrome.permissions.request(
      { origins: [`${origin}/*`] },
      (granted) => resolve(granted)
    );
  });
}

// ─── Settings handlers ────────────────────────────────────────────────────────

document.getElementById('btn-save-settings').addEventListener('click', async () => {
  const msgEl = document.getElementById('settings-msg');
  msgEl.className = 'hidden';

  const settings = {
    sheetId: document.getElementById('settings-sheet-id').value.trim(),
    tabName: document.getElementById('settings-tab-name').value.trim() || 'JobLog',
    defaultStatus: document.getElementById('settings-default-status').value,
    qaCaptureEnabled: document.getElementById('settings-qa-capture').checked
  };

  setLoading(true);
  await sw('SAVE_SETTINGS', { settings });
  const { ok, error } = await sw('CHECK_SHEET');
  setLoading(false);

  msgEl.textContent = ok ? 'Settings saved and sheet verified.' : `Error: ${error}`;
  msgEl.className = ok ? 'ok' : 'err';
  show(msgEl);
});

// ─── Recent logs ──────────────────────────────────────────────────────────────

async function loadRecentLogs() {
  const { logs = [] } = await sw('GET_RECENT_LOGS');
  const list = document.getElementById('log-list');
  const empty = document.getElementById('log-empty');
  const countBadge = document.getElementById('log-count');

  list.innerHTML = '';
  countBadge.textContent = logs.length ? String(logs.length) : '';

  if (logs.length === 0) {
    show(empty);
    return;
  }
  hide(empty);

  const recent = logs.slice(0, 5);
  for (const log of recent) {
    const li = document.createElement('li');
    if (log._duplicate) li.classList.add('duplicate');
    const title = document.createElement('div');
    title.className = 'log-title';
    title.textContent = `${log.title || 'Unknown title'} @ ${log.company || 'Unknown'}`;
    const meta = document.createElement('div');
    meta.className = 'log-meta';
    meta.textContent = `${log.platform || ''} · ${formatDate(log.timestamp)}`;
    li.appendChild(title);
    li.appendChild(meta);
    list.appendChild(li);
  }
}

function formatDate(isoStr) {
  if (!isoStr) return '';
  try {
    return new Date(isoStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return isoStr;
  }
}
