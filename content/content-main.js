/**
 * content-main.js — Entry point for all content script contexts
 *
 * On load:
 * (a) CHECK_PENDING_FOR_CURRENT_TAB — re-arm detector if pending submission exists
 * (b) REQUEST_INTERCEPTOR — inject MAIN-world network interceptor; receive token
 * (c) CONTENT_READY — signal SW that injection is complete
 * (d) Listen for SCRAPE_PAGE from popup
 */

'use strict';

(async function () {
  // ── (a) Check for pending submission ────────────────────────────────────────
  const pending = await chrome.runtime.sendMessage({ type: 'CHECK_PENDING_FOR_CURRENT_TAB' });

  // ── (b) Request network interceptor ─────────────────────────────────────────
  const interceptorResponse = await chrome.runtime.sendMessage({ type: 'REQUEST_INTERCEPTOR' });
  const token = interceptorResponse && interceptorResponse.token ? interceptorResponse.token : null;

  // ── (c) Signal ready ─────────────────────────────────────────────────────────
  chrome.runtime.sendMessage({ type: 'CONTENT_READY' });

  // ── Get Q&A capture setting ──────────────────────────────────────────────────
  const { settings } = await new Promise(resolve => {
    chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }, resolve);
  });
  const qaCaptureEnabled = settings && settings.qaCaptureEnabled;

  // ── Start detector ───────────────────────────────────────────────────────────
  new window.JobLogger.Detector({
    submissionId: pending ? pending.submissionId : null,
    token,
    qaCaptureEnabled
  });

  // ── Register page scraper dispatcher ─────────────────────────────────────────
  window.JobLogger.scrapeCurrentPage = function () {
    const platform = window.JobLogger.base.detectPlatform();

    let data = {};

    if (platform === 'LinkedIn' && window.JobLogger.scrapeLinkedIn) {
      data = window.JobLogger.scrapeLinkedIn();
    } else if (platform === 'Indeed' && window.JobLogger.scrapeIndeed) {
      data = window.JobLogger.scrapeIndeed();
    } else if (platform === 'Glassdoor' && window.JobLogger.scrapeGlassdoor) {
      data = window.JobLogger.scrapeGlassdoor();
    } else if (platform === 'Wellfound' && window.JobLogger.scrapeWellfound) {
      data = window.JobLogger.scrapeWellfound();
    } else if (platform === 'Handshake' && window.JobLogger.scrapeHandshake) {
      data = window.JobLogger.scrapeHandshake();
    } else {
      data = window.JobLogger.scrapeGeneric();
    }

    // Fallback generic fill for any empty fields.
    // Excluded for Handshake: document.title = "Jobs | Handshake" and og:site_name = "Handshake"
    // would fill in wrong values — better to leave fields empty than log garbage.
    if (platform !== 'Handshake' && (!data.title || !data.company)) {
      const generic = window.JobLogger.scrapeGeneric();
      if (!data.title) data.title = generic.title;
      if (!data.company) data.company = generic.company;
      if (!data.description) data.description = generic.description;
      if (!data.salary) data.salary = generic.salary;
      if (!data.location) data.location = generic.location;
    }

    data.platform = platform;
    data.url = window.JobLogger.base.canonicalizeURL(location.href);

    return data;
  };

  async function expandDescriptions() {
    // NOTE: No idempotency flag here — Handshake is a SPA where navigating to a
    // new job re-renders the detail pane with a fresh collapsed description. A flag
    // set on job A would prevent expansion on job B. The "Less" button filter below
    // already prevents double-collapsing a manually-expanded description.

    const btns = Array.from(document.querySelectorAll(
      '.view-more-button, [aria-label^="Show more"], [aria-label^="show more"],' +
      ' button[class*="view-more"], button[class*="ViewMore"],' +
      ' [data-hook*="view-more"], [data-testid*="view-more"]'
    ));

    // Fallback: find by visible text for SPAs that don't use stable class/aria names
    if (btns.length === 0) {
      for (const el of document.querySelectorAll('button, a[role="button"]')) {
        const t = (el.textContent || '').trim();
        if (/^(more|view more|show more|read more|see more)$/i.test(t)) btns.push(el);
      }
    }

    if (btns.length === 0) return;

    // Only click buttons that appear to be in collapsed state — skip ones showing "Less"
    // so we never collapse a description the user already expanded manually.
    const toClick = btns.filter(btn => {
      const t = (btn.textContent || '').trim().toLowerCase();
      return !/\b(less|show less|collapse|hide)\b/.test(t);
    });
    if (toClick.length === 0) return;

    // Snapshot button text and page text length BEFORE clicking.
    const initialBtnTexts = toClick.map(btn => (btn.textContent || '').trim());
    const initialBodyLen = (document.body.innerText || '').length;

    for (const btn of toClick) {
      try { btn.click(); } catch { /* ignore */ }
    }

    // Phase 1: wait until every clicked button has changed text or left the DOM.
    // Button text changes synchronously on click in React (state update fires
    // before the async API fetch for content), so this resolves quickly.
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 4000);
      const check = setInterval(() => {
        const allDone = toClick.every((btn, i) => {
          if (!document.contains(btn)) return true;
          return (btn.textContent || '').trim() !== initialBtnTexts[i];
        });
        if (allDone) { clearInterval(check); clearTimeout(timer); resolve(); }
      }, 100);
    });

    // Phase 2: wait for the page text to grow (i.e., async content fetch lands).
    // Poll until body text length stops increasing for 400ms, or 5s hard cap.
    // If content was CSS-toggled (no fetch), length already grew and this exits fast.
    await new Promise(resolve => {
      const hardCap = setTimeout(resolve, 5000);
      let lastLen = (document.body.innerText || '').length;
      let stableMs = 0;
      const check = setInterval(() => {
        const curLen = (document.body.innerText || '').length;
        if (curLen === lastLen) {
          stableMs += 150;
          if (curLen > initialBodyLen || stableMs >= 400) {
            // Content grew and stabilized, or was never going to grow — done.
            clearInterval(check);
            clearTimeout(hardCap);
            resolve();
          }
        } else {
          lastLen = curLen;
          stableMs = 0;
        }
      }, 150);
    });
  }

  // ── Shared: override description with full untruncated DOM text ──────────────
  // Specific selectors are tried first; broad fallbacks (article) only used
  // when nothing specific matched. `main` is intentionally excluded — it
  // captures entire SPA layouts including nav/sidebars.
  const DESC_SELECTORS_SPECIFIC = [
    '#jobDescriptionText',                      // Indeed
    '.jobs-description__content',               // LinkedIn
    '.job-description__content',
    '[data-test="jobDescriptionContent"]',      // Glassdoor
    '.job-description',
    '#job-description',
    '[class*="jobDescription"]',
    '[class*="job-description"]',
    '[class*="description-content"]',
  ];

  function enrichDescription(data) {
    // Try specific selectors — take first match with meaningful content
    for (const sel of DESC_SELECTORS_SPECIFIC) {
      const el = document.querySelector(sel);
      const text = el && el.innerText && el.innerText.trim();
      if (text && text.length > 100 && text.length > (data.description || '').length) {
        data.description = text;
        return;
      }
    }
    // Broad fallback only when we still have very little description
    if (!data.description || data.description.length < 200) {
      const el = document.querySelector('article');
      const text = el && el.innerText && el.innerText.trim();
      if (text && text.length > (data.description || '').length) {
        data.description = text;
      }
    }
  }

  async function collectCurrentPageData() {
    await expandDescriptions();
    const data = window.JobLogger.scrapeCurrentPage();
    enrichDescription(data);
    return data;
  }

  window.JobLogger.collectCurrentPageData = collectCurrentPageData;

  // ── Listen for SCRAPE_PAGE / GET_JOB_DATA ────────────────────────────────────
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'GET_JOB_DATA') {
      (async () => {
        try {
          await expandDescriptions();
          const data = window.JobLogger.scrapeCurrentPage();
          enrichDescription(data);
          sendResponse({ ok: true, data });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
      })();
      return true;
    }

    if (message.type !== 'SCRAPE_PAGE') return false;

    (async () => {
      try {
        await expandDescriptions();
        const data = window.JobLogger.scrapeCurrentPage();
        enrichDescription(data);

        // Capture Q&A if enabled — scope to application form/modal, not the
        // whole page, to avoid capturing search/filter UI controls (Handshake).
        if (qaCaptureEnabled && window.JobLogger.formCapture) {
          const qaRoot =
            document.querySelector('[role="dialog"] form, dialog form, .modal form') ||
            document.querySelector('[role="dialog"], dialog, .modal') ||
            (data.platform === 'Handshake' ? document.querySelector('aside') : null) ||
            document.body;
          const { questions, answers } = window.JobLogger.formCapture.captureForm(qaRoot);
          data.questions = questions;
          data.answers = answers;
        }

        data.timestamp = new Date().toISOString();
        data.dateApplied = new Date().toLocaleDateString();

        const logResponse = await chrome.runtime.sendMessage({
          type: 'LOG_APPLICATION',
          data
        });

        sendResponse({
          ok: true,
          title: data.title,
          company: data.company,
          duplicate: logResponse && logResponse.duplicate,
          queued: logResponse && logResponse.queued
        });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
    })();

    return true; // async response
  });

})();
