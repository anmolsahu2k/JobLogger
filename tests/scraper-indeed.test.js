/**
 * scraper-indeed.test.js — HTML snapshot fixtures for Indeed scraper
 */

import { describe, test, expect } from '@jest/globals';

function scrapeIndeed(doc) {
  function getText(sel) {
    const el = doc.querySelector(sel);
    return el ? el.textContent.trim() : '';
  }
  function extractSalary(text) {
    const match = text.match(/[\$€£¥][\d,]+(?:k|K)?(?:\s*[-–]\s*[\$€£¥]?[\d,]+(?:k|K)?)?/i);
    return match ? match[0].trim() : '';
  }

  const title =
    getText('h1.jobsearch-JobInfoHeader-title') ||
    getText('[data-testid="jobsearch-JobInfoHeader-title"]') ||
    getText('h1');

  const company =
    getText('[data-testid="inlineHeader-companyName"] a') ||
    getText('[data-testid="inlineHeader-companyName"]');

  const location = getText('[data-testid="job-location"]');

  const salaryText = getText('[data-testid="attribute_snippet_testid"]');
  const salary = extractSalary(salaryText || doc.body.textContent);

  const descEl = doc.querySelector('#jobDescriptionText') || doc.querySelector('[data-testid="jobDescriptionText"]');
  const description = descEl ? descEl.textContent.trim() : '';

  const externalBtn = doc.querySelector('[data-testid="indeedApplyButton-notAvailable"]');
  const notes = externalBtn ? 'External ATS application (redirected from Indeed)' : '';

  return { title, company, location, salary, description, notes };
}

describe('scraper-indeed: HTML snapshots', () => {
  test('extracts title and company from testid attributes', () => {
    document.body.innerHTML = `
      <h1 data-testid="jobsearch-JobInfoHeader-title">Data Scientist</h1>
      <div data-testid="inlineHeader-companyName"><a href="#">OpenAI</a></div>
      <div data-testid="job-location">New York, NY</div>
    `;
    const result = scrapeIndeed(document);
    expect(result.title).toBe('Data Scientist');
    expect(result.company).toBe('OpenAI');
    expect(result.location).toBe('New York, NY');
  });

  test('extracts salary from attribute snippet', () => {
    document.body.innerHTML = `
      <h1 class="jobsearch-JobInfoHeader-title">SRE</h1>
      <div data-testid="attribute_snippet_testid">$150,000 - $200,000 a year</div>
    `;
    const result = scrapeIndeed(document);
    expect(result.salary).toMatch(/\$150,000/);
  });

  test('notes external ATS', () => {
    document.body.innerHTML = `
      <h1>QA Engineer</h1>
      <button data-testid="indeedApplyButton-notAvailable">Apply on company site</button>
    `;
    const result = scrapeIndeed(document);
    expect(result.notes).toMatch(/External ATS/);
  });

  test('extracts job description', () => {
    document.body.innerHTML = `
      <h1>ML Engineer</h1>
      <div id="jobDescriptionText">Build and deploy machine learning models at scale.</div>
    `;
    const result = scrapeIndeed(document);
    expect(result.description).toContain('machine learning');
  });
});
