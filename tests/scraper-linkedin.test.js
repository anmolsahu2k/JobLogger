/**
 * scraper-linkedin.test.js — HTML snapshot fixtures for LinkedIn scraper
 */

import { describe, test, expect, beforeEach } from '@jest/globals';

// Inline scraper logic (content scripts aren't importable in Node)
function scrapeLinkedIn(doc) {
  function getText(sel) {
    const el = doc.querySelector(sel);
    return el ? el.textContent.trim() : '';
  }
  function extractSalary(text) {
    const match = text.match(/[\$€£¥][\d,]+(?:k|K)?(?:\s*[-–]\s*[\$€£¥]?[\d,]+(?:k|K)?)?/i);
    return match ? match[0].trim() : '';
  }

  const title =
    getText('.job-details-jobs-unified-top-card__job-title h1') ||
    getText('.top-card-layout__title') ||
    getText('h1');

  const company =
    getText('.job-details-jobs-unified-top-card__company-name a') ||
    getText('.job-details-jobs-unified-top-card__company-name');

  const locationEl = doc.querySelector('.job-details-jobs-unified-top-card__bullet');
  const locationText = locationEl ? locationEl.textContent.trim() : '';
  const location = locationText.split('·')[0].trim();

  const descEl = doc.querySelector('.jobs-description__content');
  const description = descEl ? descEl.innerText || descEl.textContent : '';

  const salary = extractSalary(
    getText('.compensation__salary-range') || getText('.job-details-jobs-unified-top-card__job-insight--highlight') || description
  );

  return { title, company, location, salary };
}

describe('scraper-linkedin: HTML snapshots', () => {
  test('extracts title and company from unified top card', () => {
    document.body.innerHTML = `
      <div class="job-details-jobs-unified-top-card__job-title">
        <h1>Senior Frontend Engineer</h1>
      </div>
      <div class="job-details-jobs-unified-top-card__company-name">
        <a href="/company/stripe">Stripe</a>
      </div>
      <span class="job-details-jobs-unified-top-card__bullet">San Francisco, CA · Hybrid</span>
    `;
    const result = scrapeLinkedIn(document);
    expect(result.title).toBe('Senior Frontend Engineer');
    expect(result.company).toBe('Stripe');
    expect(result.location).toBe('San Francisco, CA');
  });

  test('falls back to h1 when unified card absent', () => {
    document.body.innerHTML = `<h1>Staff Engineer</h1>`;
    const result = scrapeLinkedIn(document);
    expect(result.title).toBe('Staff Engineer');
  });

  test('extracts salary range', () => {
    document.body.innerHTML = `
      <h1>Engineer</h1>
      <div class="compensation__salary-range">$130,000 - $180,000/yr</div>
    `;
    const result = scrapeLinkedIn(document);
    expect(result.salary).toMatch(/\$130,000/);
  });
});
