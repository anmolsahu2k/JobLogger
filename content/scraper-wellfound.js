/**
 * scraper-wellfound.js — Wellfound (AngelList) job page scraper
 * React SPA — may need MutationObserver for dynamic content.
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.scrapeWellfound = function () {
  const base = window.JobLogger.base;

  const title =
    base.getTextContent('[data-test="JobListingTitle"]') ||
    base.getTextContent('.styles_title__xpQDw') ||
    base.getTextContent('[class*="JobListing"] h1') ||
    base.getTextContent('[class*="title"]') ||
    base.getTextContent('h1');

  const company =
    base.getTextContent('[data-test="StartupName"]') ||
    base.getTextContent('.styles_startupName__hCpq2') ||
    base.getTextContent('[class*="StartupName"]') ||
    base.getTextContent('[class*="company"]');

  const location =
    base.getTextContent('[data-test="JobLocation"]') ||
    base.getTextContent('[class*="JobLocation"]') ||
    base.getTextContent('[class*="location"]');

  // Wellfound often shows compensation as equity + salary
  const compensationText =
    base.getTextContent('[data-test="Compensation"]') ||
    base.getTextContent('[class*="compensation"]') ||
    base.getTextContent('[class*="salary"]');

  const salary = compensationText ? parseWellfoundCompensation(compensationText) : base.extractSalary(document.body.innerText);

  const jobType = base.extractJobType(
    base.getTextContent('[data-test="RemotePolicy"]') ||
    compensationText ||
    document.body.innerText
  );

  const descEl =
    document.querySelector('[data-test="JobListingDescription"]') ||
    document.querySelector('[class*="description"]');

  const description = base.truncate(descEl ? descEl.innerText : '', 1000);
  const skills = base.extractSkills(description || document.body.innerText);
  const recruiter = base.extractEmails(document.body.innerText);

  return {
    company,
    title,
    url: base.canonicalizeURL(location.href || location.origin + location.pathname),
    location,
    salary,
    jobType,
    description,
    skills,
    recruiter
  };
};

function parseWellfoundCompensation(text) {
  // "₹20L – ₹40L • 0.01% – 0.1%" or "$120K – $180K"
  const cashMatch = text.match(/[\$€£₹][\d,.]+[KkLlMm]?\s*[-–]\s*[\$€£₹]?[\d,.]+[KkLlMm]?/);
  const equityMatch = text.match(/[\d.]+%\s*[-–]\s*[\d.]+%/);

  const parts = [];
  if (cashMatch) parts.push(cashMatch[0]);
  if (equityMatch) parts.push(`Equity: ${equityMatch[0]}`);
  return parts.join(' | ');
}
