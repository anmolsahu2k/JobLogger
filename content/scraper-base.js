/**
 * scraper-base.js — Shared DOM utilities for all scrapers
 * Runs in ISOLATED world content script context.
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.base = (() => {

  function getTextContent(selector, root = document) {
    const el = root.querySelector(selector);
    return el ? el.textContent.trim() : '';
  }

  function getMetaContent(name) {
    const el = document.querySelector(`meta[name="${name}"], meta[property="${name}"]`);
    return el ? (el.getAttribute('content') || '').trim() : '';
  }

  function extractEmails(text) {
    const matches = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g);
    return matches ? [...new Set(matches)].join(', ') : '';
  }

  function extractSalary(text) {
    // Match patterns like $120k, $80,000, $80,000 - $120,000, €50k/yr
    const match = text.match(
      /[\$€£¥][\d,]+(?:k|K)?(?:\s*[-–]\s*[\$€£¥]?[\d,]+(?:k|K)?)?(?:\s*(?:\/yr|\/year|per year|annually|\/hr|\/hour))?/i
    );
    return match ? match[0].trim() : '';
  }

  function extractJobType(text) {
    const lower = text.toLowerCase();
    if (/\bremote\b/.test(lower)) return 'Remote';
    if (/\bhybrid\b/.test(lower)) return 'Hybrid';
    if (/\bon-?site\b|\bin.?person\b|\bin.?office\b/.test(lower)) return 'Onsite';
    return '';
  }

  function extractSkills(text) {
    if (!text) return '';

    const lines = text
      .replace(/\r/g, '')
      .split('\n')
      .map(line => line.trim());

    const LABEL_RE = /^(?:skills?|requirements?|qualifications?)\s*:?\s*(.*)$/i;
    const SECTION_RE = /^(?:job\s+description|responsibilities?|duties|about|overview|benefits?|compensation|salary|location|how\s+to\s+apply|application\s+process|schedule|work\s+authorization|preferred\s+qualifications?)\b[:\s-]*$/i;
    const BAD_ITEM_RE = /^(?:proficiency|experience|ability|strong|excellent|must|should|will|while|working|knowledge|familiarity|interest|passion|understanding|ability\s+to|able\s+to)\b/i;

    function cleanItem(item) {
      return item
        .replace(/^[\s\-*•·|]+/, '')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function isLikelySkillItem(item) {
      if (!item) return false;
      if (item.length < 2 || item.length > 60) return false;
      if (/[.?!]/.test(item)) return false;
      if (BAD_ITEM_RE.test(item)) return false;

      const words = item.split(/\s+/);
      if (words.length > 5) return false;
      if (words.some(word => word.length > 25)) return false;

      return /[A-Za-z]/.test(item);
    }

    function extractSkillList(candidate) {
      const normalized = candidate
        .replace(/[•·]/g, ',')
        .replace(/\s*\|\s*/g, ',')
        .replace(/\s*\/\s*/g, ',')
        .replace(/\s*;\s*/g, ',')
        .replace(/\s+/g, ' ')
        .trim();

      if (!normalized || /[.?!]/.test(normalized)) return '';

      const items = normalized
        .split(',')
        .map(cleanItem)
        .filter(Boolean)
        .filter(isLikelySkillItem);

      if (items.length < 2) return '';

      return [...new Set(items)].join(', ').substring(0, 500);
    }

    for (let i = 0; i < lines.length; i += 1) {
      const match = lines[i].match(LABEL_RE);
      if (!match) continue;

      const candidateLines = [];
      if (match[1]) candidateLines.push(match[1]);

      for (let j = i + 1; j < lines.length && candidateLines.length < 6; j += 1) {
        const next = lines[j];
        if (!next) break;
        if (LABEL_RE.test(next) || SECTION_RE.test(next)) break;
        candidateLines.push(next);
      }

      const skills = extractSkillList(candidateLines.join(', '));
      if (skills) return skills;
    }

    return '';
  }

  function truncate(str, maxLen = 1000) {
    if (!str) return '';
    const s = str.trim();
    return s.length > maxLen ? s.substring(0, maxLen) + '…' : s;
  }

  function detectPlatform() {
    const host = location.hostname;
    if (host.includes('linkedin.com')) return 'LinkedIn';
    if (host.includes('indeed.com')) return 'Indeed';
    if (host.includes('glassdoor.com')) return 'Glassdoor';
    if (host.includes('wellfound.com')) return 'Wellfound';
    if (host.includes('joinhandshake.com')) return 'Handshake';
    if (host.includes('greenhouse.io') || host.includes('boards.greenhouse.io')) return 'Greenhouse';
    if (host.includes('lever.co')) return 'Lever';
    if (host.includes('workday.com')) return 'Workday';
    if (host.includes('smartrecruiters.com')) return 'SmartRecruiters';
    if (host.includes('icims.com')) return 'iCIMS';
    if (host.includes('taleo.net')) return 'Taleo';
    return 'Unknown';
  }

  function canonicalizeURL(url) {
    try {
      const u = new URL(url);
      ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','ref','referer'].forEach(p => {
        u.searchParams.delete(p);
      });
      return u.origin + u.pathname;
    } catch {
      return url;
    }
  }

  function waitForElement(selector, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const el = document.querySelector(selector);
      if (el) { resolve(el); return; }
      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) { observer.disconnect(); resolve(found); }
      });
      observer.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => {
        observer.disconnect();
        reject(new Error(`waitForElement timeout: ${selector}`));
      }, timeoutMs);
    });
  }

  function getJSONLD() {
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    for (const script of scripts) {
      try {
        const data = JSON.parse(script.textContent);
        if (data['@type'] === 'JobPosting') return data;
        if (Array.isArray(data)) {
          const job = data.find(d => d['@type'] === 'JobPosting');
          if (job) return job;
        }
      } catch { /* ignore malformed */ }
    }
    return null;
  }

  return {
    getTextContent,
    getMetaContent,
    extractEmails,
    extractSalary,
    extractJobType,
    extractSkills,
    truncate,
    detectPlatform,
    canonicalizeURL,
    waitForElement,
    getJSONLD
  };
})();
