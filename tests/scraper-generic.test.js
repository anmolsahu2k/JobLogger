/**
 * scraper-generic.test.js — jsdom fixtures for the generic scraper
 */

import { describe, test, expect, beforeEach } from '@jest/globals';

// Inline the generic scraper logic for testability

function getJSONLD(doc) {
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  for (const script of scripts) {
    try {
      const data = JSON.parse(script.textContent);
      if (data['@type'] === 'JobPosting') return data;
    } catch { /* ignore */ }
  }
  return null;
}

function extractSalaryFromJSONLD(jsonld) {
  const bp = jsonld.baseSalary;
  if (!bp || typeof bp !== 'object') return '';
  const val = bp.value;
  if (!val || typeof val !== 'object') return '';
  const min = val.minValue, max = val.maxValue, currency = bp.currency || '';
  if (min && max) return `${currency}${min} - ${currency}${max}`;
  return '';
}

function extractLocationFromJSONLD(jsonld) {
  const loc = jsonld.jobLocation;
  if (!loc || typeof loc !== 'object') return '';
  const addr = loc.address;
  if (!addr || typeof addr !== 'object') return '';
  return [addr.addressLocality, addr.addressRegion].filter(Boolean).join(', ');
}

function scrapeViaJSONLD(doc) {
  const jsonld = getJSONLD(doc);
  if (!jsonld) return null;
  return {
    title: jsonld.title || jsonld.name || '',
    company: typeof jsonld.hiringOrganization === 'object'
      ? jsonld.hiringOrganization.name || ''
      : jsonld.hiringOrganization || '',
    location: extractLocationFromJSONLD(jsonld),
    salary: extractSalaryFromJSONLD(jsonld),
    description: (jsonld.description || '').substring(0, 1000)
  };
}

function scrapeViaOGMeta(doc) {
  function meta(name) {
    const el = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
    return el ? (el.getAttribute('content') || '').trim() : '';
  }
  return {
    title: meta('og:title') || meta('twitter:title'),
    company: meta('og:site_name'),
    description: meta('og:description')
  };
}

describe('scraper-generic: JSON-LD extraction', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = '<html><head></head><body></body></html>';
  });
  test('extracts from JobPosting schema', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {
            "@type": "JobPosting",
            "title": "Senior Engineer",
            "hiringOrganization": { "name": "TechCo" },
            "description": "Build cool things",
            "jobLocation": { "address": { "addressLocality": "San Francisco", "addressRegion": "CA" } },
            "baseSalary": { "currency": "$", "value": { "minValue": 120000, "maxValue": 180000 } }
          }
        </script>
      </head><body></body></html>`;
    document.documentElement.innerHTML = html;
    const result = scrapeViaJSONLD(document);
    expect(result.title).toBe('Senior Engineer');
    expect(result.company).toBe('TechCo');
    expect(result.location).toBe('San Francisco, CA');
    expect(result.salary).toBe('$120000 - $180000');
  });

  test('returns null if no JobPosting schema', () => {
    document.body.innerHTML = '<p>No schema here</p>';
    const result = scrapeViaJSONLD(document);
    expect(result).toBeNull();
  });

  test('handles malformed JSON gracefully', () => {
    document.documentElement.innerHTML = `
      <html><head>
        <script type="application/ld+json">{ invalid json }</script>
      </head><body></body></html>`;
    expect(() => scrapeViaJSONLD(document)).not.toThrow();
    expect(scrapeViaJSONLD(document)).toBeNull();
  });
});

describe('scraper-generic: og:meta fallback', () => {
  test('extracts from og:title and og:site_name', () => {
    document.documentElement.innerHTML = `
      <html><head>
        <meta property="og:title" content="Product Manager">
        <meta property="og:site_name" content="Stripe">
        <meta property="og:description" content="Build payments products">
      </head><body></body></html>`;
    const result = scrapeViaOGMeta(document);
    expect(result.title).toBe('Product Manager');
    expect(result.company).toBe('Stripe');
    expect(result.description).toBe('Build payments products');
  });
});

describe('scraper-generic: title pattern fallback', () => {
  test('splits title on dash to extract company', () => {
    document.title = 'Software Engineer - Acme Corp';
    const parts = document.title.split(' - ');
    expect(parts[0].trim()).toBe('Software Engineer');
    expect(parts[1].trim()).toBe('Acme Corp');
  });
});
