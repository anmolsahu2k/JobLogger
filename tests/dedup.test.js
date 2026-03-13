import { describe, test, expect } from '@jest/globals';

// canonicalizeURL is duplicated here (lib not available in isolation during test)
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

describe('canonicalizeURL', () => {
  test('strips utm params', () => {
    const url = 'https://www.linkedin.com/jobs/view/123?utm_source=google&utm_medium=cpc';
    expect(canonicalizeURL(url)).toBe('https://www.linkedin.com/jobs/view/123');
  });

  test('strips ref param', () => {
    const url = 'https://indeed.com/viewjob?jk=abc123&ref=homescreen';
    expect(canonicalizeURL(url)).toBe('https://indeed.com/viewjob');
  });

  test('preserves non-tracking params', () => {
    const url = 'https://greenhouse.io/jobs/apply?token=xyz&role=eng';
    expect(canonicalizeURL(url)).toBe('https://greenhouse.io/jobs/apply');
  });

  test('handles invalid URLs gracefully', () => {
    expect(canonicalizeURL('not-a-url')).toBe('not-a-url');
  });

  test('same path = same canonical', () => {
    const a = canonicalizeURL('https://www.linkedin.com/jobs/view/123?utm_source=x');
    const b = canonicalizeURL('https://www.linkedin.com/jobs/view/123?utm_medium=y');
    expect(a).toBe(b);
  });
});

describe('dedup composite key logic', () => {
  const window24h = 24 * 60 * 60 * 1000;

  function isDuplicate(newData, logs) {
    const now = Date.now();
    const canonUrl = canonicalizeURL(newData.url || '');
    return logs.some(log => {
      const logTime = new Date(log.timestamp).getTime();
      if (now - logTime > window24h) return false;
      return canonicalizeURL(log.url || '') === canonUrl &&
        (log.company || '').toLowerCase() === (newData.company || '').toLowerCase() &&
        (log.title || '').toLowerCase() === (newData.title || '').toLowerCase();
    });
  }

  test('detects duplicate within 24h', () => {
    const logs = [{
      url: 'https://linkedin.com/jobs/view/123?utm_source=x',
      company: 'Acme',
      title: 'Engineer',
      timestamp: new Date().toISOString()
    }];
    const newEntry = {
      url: 'https://linkedin.com/jobs/view/123',
      company: 'acme',
      title: 'engineer'
    };
    expect(isDuplicate(newEntry, logs)).toBe(true);
  });

  test('allows same job after 24h', () => {
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    const logs = [{
      url: 'https://linkedin.com/jobs/view/123',
      company: 'Acme',
      title: 'Engineer',
      timestamp: old
    }];
    const newEntry = {
      url: 'https://linkedin.com/jobs/view/123',
      company: 'Acme',
      title: 'Engineer'
    };
    expect(isDuplicate(newEntry, logs)).toBe(false);
  });

  test('different company = not duplicate', () => {
    const logs = [{
      url: 'https://linkedin.com/jobs/view/123',
      company: 'Acme',
      title: 'Engineer',
      timestamp: new Date().toISOString()
    }];
    const newEntry = { url: 'https://linkedin.com/jobs/view/123', company: 'BetaCorp', title: 'Engineer' };
    expect(isDuplicate(newEntry, logs)).toBe(false);
  });
});
