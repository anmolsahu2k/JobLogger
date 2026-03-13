/**
 * scraper-linkedin.js — LinkedIn job page scraper
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.scrapeLinkedIn = function () {
  const base = window.JobLogger.base;

  // Multiple fallback selectors for each field
  const title =
    base.getTextContent('.job-details-jobs-unified-top-card__job-title h1') ||
    base.getTextContent('.top-card-layout__title') ||
    base.getTextContent('h1.t-24') ||
    base.getTextContent('[data-test-id="job-title"]') ||
    base.getTextContent('h1');

  const company =
    base.getTextContent('.job-details-jobs-unified-top-card__company-name a') ||
    base.getTextContent('.job-details-jobs-unified-top-card__company-name') ||
    base.getTextContent('.top-card-layout__card a.topcard__org-name-link') ||
    base.getTextContent('[data-test-id="top-card-company-name"]') ||
    base.getTextContent('.ember-view .t-16.t-black.t-normal');

  const locationEl =
    document.querySelector('.job-details-jobs-unified-top-card__bullet') ||
    document.querySelector('.topcard__flavor--bullet') ||
    document.querySelector('[data-test-id="job-insight-classification-description"]');
  const locationText = locationEl ? locationEl.textContent.trim() : '';

  const location = locationText.split('·')[0].trim() ||
    base.getTextContent('.job-details-jobs-unified-top-card__workplace-type');

  const jobType = base.extractJobType(locationText) ||
    base.getTextContent('.job-details-jobs-unified-top-card__workplace-type') ||
    base.extractJobType(document.body.innerText);

  const descEl = document.querySelector('.jobs-description__content .jobs-box__html-content') ||
    document.querySelector('.description__text') ||
    document.querySelector('[data-test-id="job-description"]');
  const description = base.truncate(descEl ? descEl.innerText : '', 1000);

  const salary = base.extractSalary(
    base.getTextContent('.job-details-jobs-unified-top-card__job-insight--highlight') ||
    base.getTextContent('.compensation__salary-range') ||
    document.body.innerText
  );

  const skills = base.extractSkills(description || document.body.innerText);

  const recruiter = base.extractEmails(
    base.getTextContent('.hirer-card__hirer-information') ||
    document.body.innerText
  );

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

/**
 * LinkedIn Easy Apply — detect multi-step form navigation
 */
window.JobLogger.linkedInEasyApplyWatcher = function (submissionId, onUpdate) {
  const NEXT_SELECTORS = [
    'button[aria-label="Continue to next step"]',
    'button[aria-label="Review your application"]',
    '.jobs-easy-apply-modal button[data-control-name="continue_unify"]'
  ];

  function captureCurrentStep() {
    const formData = window.JobLogger.formCapture
      ? window.JobLogger.formCapture.captureForm(document.querySelector('.jobs-easy-apply-modal'))
      : null;
    if (formData && onUpdate) onUpdate(submissionId, formData);
  }

  // Watch for Next button clicks
  const observer = new MutationObserver(() => {
    for (const sel of NEXT_SELECTORS) {
      const btn = document.querySelector(sel);
      if (btn && !btn._jlWatched) {
        btn._jlWatched = true;
        btn.addEventListener('click', () => {
          captureCurrentStep();
        });
      }
    }
  });

  const modal = document.querySelector('.jobs-easy-apply-modal');
  if (modal) {
    observer.observe(modal, { childList: true, subtree: true });
    // Watch initial buttons too
    captureCurrentStep();
  }

  return { stop: () => observer.disconnect() };
};
