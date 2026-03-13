/**
 * scraper-glassdoor.js — Glassdoor job page scraper
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.scrapeGlassdoor = function () {
  const base = window.JobLogger.base;

  const title =
    base.getTextContent('[data-test="job-title"]') ||
    base.getTextContent('.JobDetailsHeader_jobTitle__Rw_gn') ||
    base.getTextContent('[class*="JobTitle"]') ||
    base.getTextContent('h1');

  const company =
    base.getTextContent('[data-test="employer-name"]') ||
    base.getTextContent('.EmployerProfile_employerName__Xemli') ||
    base.getTextContent('[class*="EmployerName"]') ||
    base.getTextContent('[class*="employer-name"]');

  const location =
    base.getTextContent('[data-test="location"]') ||
    base.getTextContent('.JobDetailsHeader_location__mSg5h') ||
    base.getTextContent('[class*="location"]');

  const salary =
    base.getTextContent('[data-test="detailSalary"]') ||
    base.getTextContent('[class*="salary"]') ||
    base.extractSalary(document.body.innerText);

  const jobType = base.extractJobType(
    base.getTextContent('[data-test="job-type"]') ||
    document.body.innerText
  );

  const descEl =
    document.querySelector('[class*="JobDetails_jobDescription"]') ||
    document.querySelector('[data-test="jobDescription"]') ||
    document.querySelector('[class*="desc"]');

  const description = base.truncate(descEl ? descEl.innerText : '', 1000);
  const skills = base.extractSkills(description || document.body.innerText);
  const recruiter = base.extractEmails(document.body.innerText);

  // Detect login wall
  const loginWall = document.querySelector('[data-test="LoginModal"]') ||
    document.querySelector('[class*="HamburgerMenu"]');
  const notes = loginWall ? 'Login wall detected — data may be partial' : '';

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
