/**
 * scraper-indeed.js — Indeed job page scraper
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.scrapeIndeed = function () {
  const base = window.JobLogger.base;

  const title =
    base.getTextContent('h1.jobsearch-JobInfoHeader-title') ||
    base.getTextContent('[data-testid="jobsearch-JobInfoHeader-title"]') ||
    base.getTextContent('h1[class*="title"]') ||
    base.getTextContent('h1');

  const company =
    base.getTextContent('[data-testid="inlineHeader-companyName"] a') ||
    base.getTextContent('[data-testid="inlineHeader-companyName"]') ||
    base.getTextContent('.jobsearch-CompanyInfoContainer a') ||
    base.getTextContent('[class*="company-name"]');

  const location =
    base.getTextContent('[data-testid="job-location"]') ||
    base.getTextContent('[data-testid="inlineHeader-companyLocation"]') ||
    base.getTextContent('.jobsearch-CompanyInfoContainer .icl-u-xs-mt--xs');

  const salary =
    base.getTextContent('[data-testid="attribute_snippet_testid"]') ||
    base.extractSalary(document.body.innerText);

  const jobType = base.extractJobType(
    base.getTextContent('[data-testid="attribute_snippet_testid"]') ||
    document.body.innerText
  );

  const descEl =
    document.querySelector('#jobDescriptionText') ||
    document.querySelector('[data-testid="jobDescriptionText"]') ||
    document.querySelector('.jobsearch-jobDescriptionText');

  // Note: Indeed sometimes loads job details in an iframe
  const description = base.truncate(
    descEl ? descEl.innerText : base.getTextContent('[class*="job-description"]'),
    1000
  );

  const skills = base.extractSkills(description || document.body.innerText);
  const recruiter = base.extractEmails(document.body.innerText);

  // Check if this is an external ATS redirect
  const externalApplyBtn = document.querySelector('[data-testid="indeedApplyButton-notAvailable"]') ||
    document.querySelector('a[href*="apply"][target="_blank"]');
  const notes = externalApplyBtn ? 'External ATS application (redirected from Indeed)' : '';

  return {
    company,
    title,
    url: base.canonicalizeURL(location.href || location.origin + location.pathname),
    location,
    salary,
    jobType,
    description,
    skills,
    recruiter,
    notes
  };
};
