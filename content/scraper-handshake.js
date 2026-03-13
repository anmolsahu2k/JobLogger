/**
 * scraper-handshake.js — Handshake job detail scraper
 * URL pattern: app.joinhandshake.com/job-search/{jobId}
 *
 * Handshake is a styled-components SPA with hashed class names.
 * Strategy: find the detail pane via stable anchors (.view-more-button,
 * Apply/Withdraw button, aside), then parse text lines for title/company
 * since the layout is always: Company → Industry → Title → Posted…
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.scrapeHandshake = function () {
  const base = window.JobLogger.base;
  const PROMO_TITLE_START_RE = /^(?:start|launch|kickstart|jumpstart|build|boost|grow|explore|discover|unlock|advance|take|begin|join)\b/i;
  const PROMO_TITLE_HINT_RE = /\b(?:your|journey|career|future|path|spring|summer|fall)\b/i;
  const PROGRAM_TITLE_RE = /\b(?:program|fellowship|internship|externship|co-?op|summer school|bootcamp|course|cohort|residency|assistantship|mentorship|training)\b/i;

  function normalizePromotionalTitle(rawTitle) {
    const titleText = (rawTitle || '').trim().replace(/\s+/g, ' ');
    if (!titleText) return '';

    const looksPromotional =
      PROMO_TITLE_START_RE.test(titleText) &&
      (titleText.length > 55 || /[?!]/.test(titleText) || PROMO_TITLE_HINT_RE.test(titleText));

    if (!looksPromotional) return titleText;

    const matchers = [
      /\bwith\s+(?:the\s+)?(.+?\b(?:program|fellowship|internship|externship|co-?op|summer school|bootcamp|course|cohort|residency|assistantship|mentorship|training))\b/i,
      /\bfor\s+(?:the\s+)?(.+?\b(?:program|fellowship|internship|externship|co-?op|summer school|bootcamp|course|cohort|residency|assistantship|mentorship|training))\b/i
    ];

    for (const pattern of matchers) {
      const match = titleText.match(pattern);
      if (!match) continue;
      const extracted = match[1].trim().replace(/^[Tt]he\s+/, '');
      if (extracted.split(/\s+/).length >= 2 && PROGRAM_TITLE_RE.test(extracted)) {
        return extracted;
      }
    }

    return titleText;
  }

  // ── JSON-LD fast path ────────────────────────────────────────────────────────
  const jsonld = base.getJSONLD();
  if (jsonld && (jsonld.title || jsonld.name)) {
    const loc = jsonld.jobLocation;
    let location = '';
    if (loc && typeof loc === 'object' && loc.address) {
      const a = loc.address;
      location = [a.addressLocality, a.addressRegion].filter(Boolean).join(', ');
    }
    return {
      title:     jsonld.title || jsonld.name || '',
      company:   typeof jsonld.hiringOrganization === 'object'
                   ? jsonld.hiringOrganization.name || ''
                   : jsonld.hiringOrganization || '',
      location,
      salary:    base.extractSalary(jsonld.description || ''),
      jobType:   base.extractJobType(jsonld.description || ''),
      description: jsonld.description || '',
      skills:    base.extractSkills(jsonld.description || ''),
      recruiter: base.extractEmails(jsonld.description || '')
    };
  }

  // ── Find the job detail pane ─────────────────────────────────────────────────
  // Anchors tried in order — all are stable across Handshake builds:
  //   1. <aside> (semantic right panel)
  //   2. Ancestor of .view-more-button (always in the description section)
  //   3. Ancestor of the Apply / Withdraw application button

  // Handshake employer link selector — includes /e/ (current slug format)
  const EMPLOYER_LINK_SEL = [
    'a[href*="/employers/"]', 'a[href*="/employer/"]',
    'a[href*="/companies/"]', 'a[href^="/e/"]',
    'a[href*="joinhandshake.com/e/"]'
  ].join(', ');

  function walkUpToPanel(startEl, minTextLen = 800) {
    let el = startEl && startEl.parentElement;
    while (el && el !== document.body) {
      if ((el.innerText || '').trim().length >= minTextLen) return el;
      el = el.parentElement;
    }
    return null;
  }

  let detailPane = null;

  // 1. <aside> — always the right detail panel; threshold low since collapsed desc is short
  const aside = document.querySelector('aside');
  if (aside && (aside.innerText || '').trim().length > 50) {
    detailPane = aside;
  }

  // 2. Via .view-more-button
  if (!detailPane) {
    const vmb = document.querySelector('.view-more-button');
    if (vmb) detailPane = walkUpToPanel(vmb, 1000);
  }

  // 3. Via Apply / Withdraw button (exact text match to avoid false positives)
  if (!detailPane) {
    for (const btn of document.querySelectorAll('button')) {
      const txt = (btn.textContent || '').trim();
      if (txt === 'Apply' || /^withdraw\s+application$/i.test(txt)) {
        detailPane = walkUpToPanel(btn, 800);
        if (detailPane) break;
      }
    }
  }

  // ── Broaden scope to include header ─────────────────────────────────────────
  // walkUpToPanel may stop at the description sub-tree, missing the header
  // (title, company, metadata). Walk up from detailPane until we find a
  // container that includes an employer link, or fall back to document.body.
  let headerRoot = detailPane || document.body;
  if (headerRoot !== document.body && !headerRoot.querySelector(EMPLOYER_LINK_SEL)) {
    let el = headerRoot.parentElement;
    while (el && el !== document.body) {
      if (el.querySelector(EMPLOYER_LINK_SEL)) { headerRoot = el; break; }
      el = el.parentElement;
    }
    if (!el || el === document.body) headerRoot = document.body;
  }

  const paneText = headerRoot
    ? (headerRoot.innerText || '').trim()
    : (document.body.innerText || '');

  // ── Company & Title: structured DOM extraction ──────────────────────────────
  // Extract company FIRST (employer link is the most stable anchor on Handshake),
  // then title from headings — filtering out the company name to avoid inversion.
  let title = '';
  let company = '';

  // 1. Company: look for links to Handshake employer pages (most reliable signal)
  for (const a of headerRoot.querySelectorAll(EMPLOYER_LINK_SEL)) {
    const text = (a.textContent || '').trim();
    if (text.length > 1 && text.length < 150) {
      company = text;
      break;
    }
  }

  // 2. Title: look for heading elements, skipping the company name and section headers
  const SECTION_RE = /^(job\s+description|requirements?|qualifications?|responsibilities?|about|overview|benefits?|at\s+a\s+glance|how\s+to\s+apply)/i;
  for (const h of headerRoot.querySelectorAll('h1, h2, h3, [role="heading"]')) {
    const text = (h.textContent || '').trim();
    if (text.length > 2 && text.length < 200
        && !SECTION_RE.test(text)
        && text !== company) {
      title = text;
      break;
    }
  }

  // 3. Fallback: text-line heuristic — only for whichever field is still missing.
  //    Restricted to short lines BEFORE "Job description" to avoid grabbing body text.
  if (!title || !company) {
    const jdIdx = paneText.search(/\bjob\s+description\b/i);
    const headerText = jdIdx > 0 ? paneText.substring(0, jdIdx) : paneText.substring(0, 500);

    const shortLines = headerText
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 1 && l.length < 80 && !/https?:\/\//.test(l));

    const META_RE = /^(posted|apply|applied|save|share|withdraw|at a glance|job\s+description|requirements?|qualifications?|responsibilities?|benefits?|reports?\s+to|job\s+overview|how\s+to\s+apply|about|what\s+you|we\s+are|join\s+|non-?discrimination|full[- ]time|part[- ]time|contract|intern|remote|hybrid|onsite|on.site|higher education|government|non.?profit|financial services|consumer products|following this employer|work in person|us work auth|open to candidates|paid\b|fellowship\b|\d|\$|•|∙|[-–—]\s|[-–—]\w)/i;

    const topLines = shortLines.filter(l => !META_RE.test(l) && l !== company && l !== title);

    if (!company && topLines.length >= 1) {
      company = topLines[0];
    }
    if (!title && topLines.length >= 2) {
      // Title is typically the second distinct line after company
      title = topLines.find(l => l !== company) || '';
    } else if (!title && topLines.length === 1 && company) {
      title = topLines[0] !== company ? topLines[0] : '';
    }
  }

  title = normalizePromotionalTitle(title);

  // ── H1 "Title with EMPLOYER ORG" split ───────────────────────────────────────
  // Government and academic postings that lack a canonical Handshake employer page
  // sometimes embed the org name in the H1 as "Job Title with ORG NAME".
  // Only fire when (a) company is still empty and (b) ≥ 3 words follow "with",
  // to avoid splitting natural-language titles like "Intern working with APIs".
  if (title && !company) {
    const withMatch = title.match(/^(.+?)\s+with\s+(.+)$/i);
    if (withMatch) {
      const afterWith = withMatch[2].trim();
      if (afterWith.split(/\s+/).length >= 3) {
        title   = withMatch[1].trim();
        company = afterWith;
      }
    }
  }

  // ── Description ───────────────────────────────────────────────────────────────
  // All queries are fresh (no saved refs) so React remounts don't cause stale reads.

  let description = '';

  // Priority 1: find "Job description" heading and collect its siblings
  // By the time scrapeHandshake() runs, expandDescriptions() has already clicked
  // "More" and polled until the button changed, so the full text is now in the DOM.
  const searchRoot = detailPane || document.body;
  for (const el of searchRoot.querySelectorAll('*')) {
    const txt = (el.innerText || el.textContent || '').trim();
    if (txt.length > 25) continue;                   // heading text is short
    if (!/^job\s+description\s*$/i.test(txt)) continue;

    const parts = [];
    let sib = el.nextElementSibling || (el.parentElement && el.parentElement.nextElementSibling);
    while (sib && parts.join('\n').length < 8000) {
      if (sib.matches('h2, h3, h4') && parts.length > 0) break;
      // Skip interactive controls — buttons/links whose text would pollute description
      // (e.g. "More", "Less", "View more" expansion toggles still in the DOM)
      if (sib.matches('button, a[role="button"]')) { sib = sib.nextElementSibling; continue; }
      const t = (sib.innerText || sib.textContent || '').trim();
      if (t) parts.push(t);
      sib = sib.nextElementSibling;
    }
    if (parts.length > 0) {
      description = parts.join('\n').trim();
      break;
    }
  }

  // Strip "More" / "Less" toggle button text that ends up in description via
  // innerText of the containing div (button is a descendant, not a direct sibling).
  if (description) {
    description = description
      .replace(/\n[\t ]*(More|Less|Show more|Show less|View more|View less)[\t ]*$/i, '')
      .trim();
  }

  // Priority 2: full detail pane text (always available; includes title/company at top but
  // enrichDescription in content-main may override this with a better selector anyway)
  if (!description && detailPane) {
    description = (detailPane.innerText || '').trim();
  }

  // ── Metadata area ────────────────────────────────────────────────────────────
  // Handshake shows structured metadata (location, salary, job type) between
  // the title/company header and the "Job description" heading, often under an
  // "At a Glance" label.  Extract from this region ONLY to avoid pulling values
  // from unrelated description prose.
  const jdIdx = paneText.search(/\bjob\s+description\b/i);
  const metadataText = jdIdx > 0
    ? paneText.substring(0, jdIdx)
    : paneText.substring(0, Math.min(600, paneText.length));

  // ── Location ─────────────────────────────────────────────────────────────────
  let location = '';
  const metaLines = metadataText.split('\n').map(l => l.trim()).filter(Boolean);
  for (const line of metaLines) {
    // Match work-mode lines: "Remote", "Hybrid, based in Salisbury, NC", etc.
    if (/^(Remote|Hybrid|Onsite|On[- ]?site)\b/i.test(line) && line.length < 80) {
      location = line;
      break;
    }
    // Match "based in ..." standalone (some layouts split work-mode onto a separate line)
    if (/\bbased\s+in\b/i.test(line) && line.length < 80) {
      location = line;
      break;
    }
    // Match "City, ST" patterns in metadata area
    if (/^[\w\s]+,\s*[A-Z]{2}(?:\s+\+\s*\d+)?$/.test(line) && line.length < 80) {
      location = line;
      break;
    }
  }

  // ── Salary & Job Type from metadata only ───────────────────────────────────
  const salary = base.extractSalary(metadataText);

  // Derive jobType from location first — Handshake formats location as
  // "Remote", "Hybrid", or "Onsite, based in City, ST", so it's more
  // reliable than scanning description text which may contain "hybrid" in prose.
  let jobType = '';
  if (location) {
    if (/\bonsite\b|on[- ]?site/i.test(location)) jobType = 'Onsite';
    else if (/\bhybrid\b/i.test(location)) jobType = 'Hybrid';
    else if (/\bremote\b/i.test(location)) jobType = 'Remote';
  }
  // Only fall back to metadata text, never full pane text
  if (!jobType) jobType = base.extractJobType(metadataText);

  const skills   = base.extractSkills(description || paneText);
  const recruiter = base.extractEmails(description || paneText);

  return { title, company, location, salary, jobType, description, skills, recruiter };
};
