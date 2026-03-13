/**
 * scraper-handshake.test.js — regression tests for Handshake-specific extraction
 */

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, test } from '@jest/globals';

function installInnerTextPolyfill() {
  const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'innerText');
  if (!desc || typeof desc.get !== 'function') {
    Object.defineProperty(HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
      set(value) { this.textContent = value; }
    });
  }
}

async function importFreshScrapers() {
  window.JobLogger = {};
  const baseSource = readFileSync(new URL('../content/scraper-base.js', import.meta.url), 'utf8');
  const handshakeSource = readFileSync(new URL('../content/scraper-handshake.js', import.meta.url), 'utf8');
  window.eval(baseSource);
  window.eval(handshakeSource);
}

describe('scraper-handshake regressions', () => {
  beforeEach(() => {
    installInnerTextPolyfill();
    document.documentElement.innerHTML = '<html><head><title>Jobs | Handshake</title></head><body></body></html>';
    window.JobLogger = {};
  });

  test('base.extractSkills ignores prose fragments that only mention skills in passing', async () => {
    await importFreshScrapers();

    const text = 'Build your skills while working on projects that matter?';
    expect(window.JobLogger.base.extractSkills(text)).toBe('');
  });

  test('base.extractSkills ignores single qualification sentences instead of inventing a skills list', async () => {
    await importFreshScrapers();

    const text = `
      Qualifications:
      Proficiency in a modern, rapid-development framework
    `;

    expect(window.JobLogger.base.extractSkills(text)).toBe('');
  });

  test('base.extractSkills still returns explicit list-style skills sections', async () => {
    await importFreshScrapers();

    const text = `
      Skills:
      Python
      SQL
      Tableau
    `;

    expect(window.JobLogger.base.extractSkills(text)).toBe('Python, SQL, Tableau');
  });

  test('scrapeHandshake normalizes promotional H1 headlines down to the embedded program name', async () => {
    document.body.innerHTML = `
      <aside>
        <a href="/employers/intergen">InterGen Leadership Academy</a>
        <h1>Start Your Spring Strong with the InterGen Innovators AI Program</h1>
        <div>Posted yesterday</div>
        <h2>Job description</h2>
        <div>Build your skills while working on projects that matter?</div>
      </aside>
    `;

    await importFreshScrapers();

    const result = window.JobLogger.scrapeHandshake();
    expect(result.title).toBe('InterGen Innovators AI Program');
    expect(result.company).toBe('InterGen Leadership Academy');
    expect(result.skills).toBe('');
  });

  // ── Regression tests for HANDSHAKE_FLOW_ISSUES findings ─────────────────────

  test('Finding 1: extracts correct title and company from /e/ employer links', async () => {
    // Simulates Handshake's current layout where the employer link uses /e/ format
    // and the detail pane is anchored from a .view-more-button in the description
    document.body.innerHTML = `
      <div id="detail-panel">
        <a href="/e/zero-degree-enterprises">Zero Degree Enterprises</a>
        <h1>Full-Stack Developer</h1>
        <div>Remote, based in United States</div>
        <div>$40-50/hr</div>
        <div>Internship</div>
        <div>Part-time</div>
        <h2>Job description</h2>
        <div class="desc-container">
          <div>Role Description: Full-Stack Developer (The Coder)</div>
          <div>Required Skills</div>
          <div>JavaScript, React, Node.js</div>
          <button class="view-more-button">More</button>
        </div>
      </div>
    `;

    await importFreshScrapers();

    const result = window.JobLogger.scrapeHandshake();
    expect(result.company).toBe('Zero Degree Enterprises');
    expect(result.title).toBe('Full-Stack Developer');
  });

  test('Finding 1: does not pick up description body text as title or company', async () => {
    // Simulates the case where description sub-headings could be mistaken for title/company
    document.body.innerHTML = `
      <div id="detail-panel">
        <a href="/e/ahold-delhaize">Ahold Delhaize USA</a>
        <h1>Cyber Security Analyst Co-op</h1>
        <div>Hybrid, based in Salisbury, NC</div>
        <div>$20-37/hr</div>
        <h2>Job description</h2>
        <div>
          <div>Cyber Security Analyst Co-op – Fall 2026</div>
          <div>Locations: Salisbury</div>
          <div>Full description text here...</div>
        </div>
      </div>
    `;

    await importFreshScrapers();

    const result = window.JobLogger.scrapeHandshake();
    expect(result.company).toBe('Ahold Delhaize USA');
    expect(result.title).toBe('Cyber Security Analyst Co-op');
    // Must NOT be the description body text
    expect(result.company).not.toContain('Locations');
    expect(result.title).not.toContain('Locations');
  });

  test('Finding 2: captures salary, location, and jobType from metadata area', async () => {
    document.body.innerHTML = `
      <div id="detail-panel">
        <a href="/e/zero-degree-enterprises">Zero Degree Enterprises</a>
        <h1>Full-Stack Developer</h1>
        <div>Remote, based in United States</div>
        <div>$40-50/hr</div>
        <div>Internship</div>
        <div>Part-time</div>
        <h2>Job description</h2>
        <div>This is a great opportunity to work with cutting-edge technology.</div>
      </div>
    `;

    await importFreshScrapers();

    const result = window.JobLogger.scrapeHandshake();
    expect(result.salary).toBe('$40-50/hr');
    expect(result.location).toBe('Remote, based in United States');
    expect(result.jobType).toBe('Remote');
  });

  test('Finding 2: captures hybrid location with city', async () => {
    document.body.innerHTML = `
      <div id="detail-panel">
        <a href="/e/ahold-delhaize">Ahold Delhaize USA</a>
        <h1>Cyber Security Analyst Co-op</h1>
        <div>Hybrid, based in Salisbury, NC</div>
        <div>$20-37/hr</div>
        <h2>Job description</h2>
        <div>Full description text here...</div>
      </div>
    `;

    await importFreshScrapers();

    const result = window.JobLogger.scrapeHandshake();
    expect(result.salary).toBe('$20-37/hr');
    expect(result.location).toBe('Hybrid, based in Salisbury, NC');
    expect(result.jobType).toBe('Hybrid');
  });

  test('Finding 1+2: walks up from narrow description pane to find header with employer link', async () => {
    // Simulates the actual bug: detailPane anchored to description sub-tree via
    // .view-more-button, while title/company/metadata are in a parent container
    document.body.innerHTML = `
      <div id="full-panel">
        <a href="/e/zero-degree-enterprises">Zero Degree Enterprises</a>
        <h1>Full-Stack Developer</h1>
        <div>Remote, based in United States</div>
        <div>$40-50/hr</div>
        <div id="desc-section">
          <h2>Job description</h2>
          <div>Role Description: Full-Stack Developer (The Coder)</div>
          <div>Required Skills: JavaScript, React, Node.js</div>
          <div>Long description text that makes this container exceed the 1000 character
          threshold used by walkUpToPanel. We need enough text here to ensure the
          description container alone triggers the panel detection. Adding more filler
          content to simulate a real job description that would typically be several
          paragraphs long. The ideal candidate will have experience with modern web
          development frameworks and cloud infrastructure. Must be comfortable working
          in a fast-paced startup environment. Additional responsibilities include
          code review, mentoring junior developers, and contributing to architectural
          decisions. We offer competitive compensation, flexible work arrangements,
          and comprehensive benefits including health insurance, 401k matching, and
          professional development stipends.</div>
          <button class="view-more-button">More</button>
        </div>
      </div>
    `;

    await importFreshScrapers();

    const result = window.JobLogger.scrapeHandshake();
    expect(result.company).toBe('Zero Degree Enterprises');
    expect(result.title).toBe('Full-Stack Developer');
    expect(result.location).toBe('Remote, based in United States');
    expect(result.salary).toBe('$40-50/hr');
    expect(result.jobType).toBe('Remote');
  });
});
