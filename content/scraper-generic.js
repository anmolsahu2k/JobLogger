/**
 * scraper-generic.js — Generic job page scraper
 * Falls through: JSON-LD → og:meta → title patterns → h1 → body text
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.scrapeGeneric = function () {
  const base = window.JobLogger.base;

  let result = {
    company: '',
    title: '',
    url: base.canonicalizeURL(location.href),
    location: '',
    salary: '',
    jobType: '',
    description: '',
    skills: '',
    recruiter: ''
  };

  // Strategy 1: JSON-LD JobPosting
  const jsonld = base.getJSONLD();
  if (jsonld) {
    result.title = jsonld.title || jsonld.name || '';
    result.company = (typeof jsonld.hiringOrganization === 'object')
      ? jsonld.hiringOrganization.name || ''
      : jsonld.hiringOrganization || '';
    result.description = base.truncate(jsonld.description || '', 1000);
    result.salary = extractSalaryFromJSONLD(jsonld) || base.extractSalary(jsonld.description || '');
    result.location = extractLocationFromJSONLD(jsonld);
    result.jobType = extractJobTypeFromJSONLD(jsonld) || base.extractJobType(jsonld.description || '');
    result.skills = base.extractSkills(jsonld.description || '');
    result.recruiter = base.extractEmails(jsonld.description || '');
  }

  // Strategy 2: og:meta fallback
  if (!result.title) {
    result.title = base.getMetaContent('og:title') ||
                   base.getMetaContent('twitter:title') ||
                   document.title.split(' - ')[0].trim() ||
                   document.title.split(' | ')[0].trim();
  }
  if (!result.company) {
    result.company = base.getMetaContent('og:site_name') ||
                     base.getMetaContent('twitter:site') ||
                     extractCompanyFromTitle(document.title);
  }
  if (!result.description) {
    const desc = base.getMetaContent('og:description') || base.getMetaContent('description');
    result.description = base.truncate(desc, 1000);
  }

  // Strategy 3: h1 + body fallback
  if (!result.title) {
    result.title = base.getTextContent('h1') ||
                   base.getTextContent('[class*="job-title"]') ||
                   base.getTextContent('[class*="jobtitle"]') ||
                   base.getTextContent('[data-testid*="title"]');
  }

  if (!result.salary) {
    const bodyText = document.body.innerText || '';
    result.salary = base.extractSalary(bodyText);
  }
  if (!result.jobType) {
    const bodyText = document.body.innerText || '';
    result.jobType = base.extractJobType(bodyText);
  }
  if (!result.skills) {
    const bodyText = document.body.innerText || '';
    result.skills = base.extractSkills(bodyText);
  }
  if (!result.recruiter) {
    const bodyText = document.body.innerText || '';
    result.recruiter = base.extractEmails(bodyText);
  }

  return result;
};

function extractSalaryFromJSONLD(jsonld) {
  const bp = jsonld.baseSalary;
  if (!bp) return '';
  if (typeof bp === 'string') return bp;
  if (typeof bp === 'object') {
    const val = bp.value;
    if (!val) return '';
    if (typeof val === 'object') {
      const min = val.minValue;
      const max = val.maxValue;
      const currency = bp.currency || '';
      if (min && max) return `${currency}${min} - ${currency}${max}`;
      if (val.value) return `${currency}${val.value}`;
    }
    return String(val);
  }
  return '';
}

function extractLocationFromJSONLD(jsonld) {
  const loc = jsonld.jobLocation;
  if (!loc) return '';
  if (typeof loc === 'string') return loc;
  if (typeof loc === 'object') {
    const addr = loc.address;
    if (!addr) return '';
    if (typeof addr === 'string') return addr;
    const parts = [addr.addressLocality, addr.addressRegion, addr.addressCountry].filter(Boolean);
    return parts.join(', ');
  }
  return '';
}

function extractJobTypeFromJSONLD(jsonld) {
  const type = jsonld.employmentType;
  if (!type) return '';
  const t = String(type).toUpperCase();
  if (t.includes('REMOTE') || t.includes('TELECOMMUTE')) return 'Remote';
  if (t.includes('HYBRID')) return 'Hybrid';
  if (t.includes('ONSITE') || t.includes('ON_SITE')) return 'Onsite';
  return type;
}

function extractCompanyFromTitle(title) {
  // "Job Title - Company Name | Site" or "Job Title | Company Name"
  const parts = title.split(/[-–|]/);
  if (parts.length >= 2) {
    return parts[parts.length > 2 ? parts.length - 2 : 1].trim();
  }
  return '';
}
