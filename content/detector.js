/**
 * detector.js — Success-gated application detection state machine
 *
 * States: idle → capture → watch → done / timeout
 *
 * Capture mode: triggered on submit click / form submit
 *   → scrapes data → SAVE_PENDING_SUBMISSION → watch mode
 *
 * Watch mode: 30s timer. Accepts:
 *   - DOM confirmation text (MutationObserver)
 *   - URL success patterns (pushState/popstate)
 *   - window.postMessage with valid token and active pending
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.Detector = class Detector {
  constructor({ submissionId = null, token = null, qaCaptureEnabled = false } = {}) {
    this._submissionId = submissionId;
    this._token = token;
    this._qaCaptureEnabled = qaCaptureEnabled;
    this._state = submissionId ? 'watch' : 'idle';
    this._timer = null;
    this._observer = null;
    this._postMessageHandler = null;
    this._easyApplyWatcher = null;

    if (this._state === 'watch') {
      this._startWatch();
    } else {
      this._startCapture();
    }
  }

  // ── Capture mode ───────────────────────────────────────────────────────────

  _startCapture() {
    this._state = 'capture';
    this._attachSubmitListeners();
  }

  _attachSubmitListeners() {
    // Listen on forms
    document.addEventListener('submit', (e) => {
      if (this._state !== 'capture') return;
      if (isApplyForm(e.target)) {
        this._onSubmitAttempt(e.target);
      }
    }, true);

    // Listen on buttons (some SPAs don't use form submit)
    document.addEventListener('click', (e) => {
      if (this._state !== 'capture') return;
      const btn = e.target.closest('button, [role="button"], input[type="submit"]');
      if (btn && isApplyButton(btn)) {
        this._onSubmitAttempt(btn.closest('form') || document.body);
      }
    }, true);
  }

  async _onSubmitAttempt(formRoot) {
    this._state = 'saving';

    // Re-inject latest scraper files so the auto-log path always uses
    // the current on-disk scraper code (fixes stale content scripts in SPAs).
    try {
      await chrome.runtime.sendMessage({ type: 'REFRESH_SCRAPERS' });
    } catch { /* best-effort — proceed with existing scrapers if injection fails */ }

    // Use collectCurrentPageData (which calls expandDescriptions first) so the
    // full description is captured, not the collapsed/truncated preview.
    const scraped = window.JobLogger.collectCurrentPageData
      ? await window.JobLogger.collectCurrentPageData()
      : (window.JobLogger.scrapeCurrentPage ? window.JobLogger.scrapeCurrentPage() : {});

    let questions = [];
    let answers = [];
    if (this._qaCaptureEnabled && window.JobLogger.formCapture) {
      // Scope Q&A capture to actual application form/dialog, not the entire
      // page — otherwise search/filter UI controls (e.g. Handshake sidebar)
      // get captured as pseudo-Q&A data.
      const scopedRoot = formRoot !== document.body
        ? formRoot
        : document.querySelector('[role="dialog"] form, dialog form, .modal form') ||
          document.querySelector('form[action*="apply"], form[action*="application"]') ||
          document.querySelector('[role="dialog"], dialog, .modal') ||
          formRoot;
      const captured = window.JobLogger.formCapture.captureForm(scopedRoot);
      questions = captured.questions;
      answers = captured.answers;
    }

    const data = {
      ...scraped,
      questions,
      answers,
      timestamp: new Date().toISOString(),
      dateApplied: new Date().toLocaleDateString()
    };

    const response = await chrome.runtime.sendMessage({
      type: 'SAVE_PENDING_SUBMISSION',
      data
    });

    if (response && response.submissionId) {
      this._submissionId = response.submissionId;

      // Start LinkedIn Easy Apply multi-step watcher if applicable
      if (window.JobLogger.linkedInEasyApplyWatcher && window.location.hostname.includes('linkedin')) {
        this._easyApplyWatcher = window.JobLogger.linkedInEasyApplyWatcher(
          this._submissionId,
          (id, partialData) => {
            chrome.runtime.sendMessage({
              type: 'UPDATE_PENDING_SUBMISSION',
              submissionId: id,
              partialData
            });
          }
        );
      }

      this._startWatch();
    } else {
      this._state = 'capture'; // reset on failure
    }
  }

  // ── Watch mode ─────────────────────────────────────────────────────────────

  _startWatch() {
    this._state = 'watch';

    // 30s timeout
    this._timer = setTimeout(() => {
      this._onTimeout();
    }, 30000);

    // DOM: MutationObserver for success text
    this._observer = new MutationObserver(() => {
      if (this._state !== 'watch') return;
      if (hasDOMSuccessSignal()) {
        this._onSuccess('dom');
      }
    });
    this._observer.observe(document.body, { childList: true, subtree: true });

    // Check immediately in case page already shows confirmation
    if (hasDOMSuccessSignal()) {
      this._onSuccess('dom');
      return;
    }

    // URL: success path patterns
    const origPushState = history.pushState.bind(history);
    history.pushState = (...args) => {
      origPushState(...args);
      if (this._state === 'watch' && isSuccessURL(location.href)) {
        this._onSuccess('url');
      }
    };
    window.addEventListener('popstate', () => {
      if (this._state === 'watch' && isSuccessURL(location.href)) {
        this._onSuccess('url');
      }
    });

    // Network: postMessage from MAIN world interceptor (token-validated)
    this._postMessageHandler = (event) => {
      if (this._state !== 'watch') return;
      if (
        event.source === window &&
        event.data &&
        event.data.type === 'JOB_APPLY_SUCCESS' &&
        event.data.token === this._token &&
        this._submissionId
      ) {
        this._onSuccess('network');
      }
    };
    window.addEventListener('message', this._postMessageHandler);
  }

  async _onSuccess(signal) {
    if (this._state !== 'watch') return;
    this._state = 'done';
    this._cleanup();

    const response = await chrome.runtime.sendMessage({
      type: 'COMPLETE_PENDING_SUBMISSION',
      submissionId: this._submissionId
    });

    showToast(
      response && response.duplicate
        ? 'Logged! (possible duplicate)'
        : response && response.queued
          ? 'Saved offline — will sync when reconnected.'
          : 'Application logged!'
    );

    // Reset to capture mode so subsequent applies in the same SPA session
    // (e.g. Handshake) are detected without a page reload.
    this._state = 'capture';
  }

  _onTimeout() {
    if (this._state !== 'watch') return;
    this._cleanup();
    // Reset to capture so subsequent applies in the same SPA session still work.
    this._state = 'capture';
    showToast('Could not confirm submission — log manually?', 'warn');
  }

  _cleanup() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (this._observer) { this._observer.disconnect(); this._observer = null; }
    if (this._postMessageHandler) {
      window.removeEventListener('message', this._postMessageHandler);
      this._postMessageHandler = null;
    }
    if (this._easyApplyWatcher) {
      this._easyApplyWatcher.stop();
      this._easyApplyWatcher = null;
    }
  }
};

// ── Signal detection helpers ─────────────────────────────────────────────────

const SUCCESS_TEXT_PATTERNS = [
  /application\s+submitted/i,
  /successfully\s+applied/i,
  /thank\s+you\s+for\s+(your\s+)?applying/i,
  /thank\s+you\s+for\s+your\s+application/i,
  /your\s+application\s+(has\s+been\s+)?received/i,
  /we.ve\s+(received|got)\s+your\s+application/i,
  /application\s+complete/i,
  /you.ve\s+applied/i,
  /applied\s+on\s+/i,            // Handshake: "Applied on March 7, 2026"
  /withdraw\s+application/i      // Handshake: button that replaces Apply after submitting
];

function hasDOMSuccessSignal() {
  const text = document.body.innerText || '';
  return SUCCESS_TEXT_PATTERNS.some(re => re.test(text));
}

const SUCCESS_URL_PATTERNS = [
  /[/=]success/i,
  /[/=]thank[_-]?you/i,
  /[/=]confirmation/i,
  /[/=]applied/i,
  /[/=]submitted/i
];

function isSuccessURL(url) {
  return SUCCESS_URL_PATTERNS.some(re => re.test(url));
}

const APPLY_BUTTON_PATTERNS = [
  /apply/i,
  /submit\s+(application|resume)/i,
  /easy\s+apply/i
];

function isApplyButton(btn) {
  const text = btn.textContent || btn.value || btn.getAttribute('aria-label') || '';
  // Exclude withdraw/cancel/retract actions — they also contain "apply"
  if (/withdraw|cancel|retract|remove/i.test(text)) return false;
  return APPLY_BUTTON_PATTERNS.some(re => re.test(text));
}

function isApplyForm(form) {
  if (!form) return false;
  const action = form.action || '';
  const id = form.id || '';
  const cls = form.className || '';
  return /apply|application|submit/i.test(action + id + cls);
}

// ── Toast notification ───────────────────────────────────────────────────────

function showToast(message, type = 'success') {
  const existing = document.getElementById('__jl-toast__');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.id = '__jl-toast__';
  toast.className = `jl-toast jl-toast--${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  setTimeout(() => toast.remove(), 4000);
}
