/**
 * content-main.test.js
 * Regression tests for shared description expansion and scrape collection.
 */

import { describe, test, expect, beforeEach, jest } from '@jest/globals';

let onMessageListener = null;
let currentViewKey = 'job-1';
let clickCounts = {};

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

function setHandshakeView({ viewKey, collapsedText, fullText }) {
  currentViewKey = viewKey;
  document.body.innerHTML = `
    <button
      type="button"
      class="view-more-button"
      aria-label="Show more (${viewKey})"
      aria-expanded="false"
    >More</button>
    <div id="desc" class="job-description">${collapsedText}</div>
  `;

  const button = document.querySelector('.view-more-button');
  const desc = document.getElementById('desc');
  clickCounts[viewKey] = 0;
  button.click = jest.fn(() => {
    clickCounts[viewKey] += 1;
    desc.textContent = fullText;
    button.textContent = 'Less';
    button.setAttribute('aria-label', `Show less (${viewKey})`);
    button.setAttribute('aria-expanded', 'true');
  });
}

function createChromeMock() {
  return {
    runtime: {
      sendMessage: jest.fn((message, callback) => {
        let response = {};
        if (message.type === 'CHECK_PENDING_FOR_CURRENT_TAB') response = null;
        if (message.type === 'REQUEST_INTERCEPTOR') response = { token: null };
        if (message.type === 'GET_SETTINGS') response = { settings: {} };
        if (message.type === 'CONTENT_READY') response = { ok: true };
        if (message.type === 'LOG_APPLICATION') response = { ok: true };
        if (typeof callback === 'function') callback(response);
        return Promise.resolve(response);
      }),
      onMessage: {
        addListener: jest.fn((listener) => {
          onMessageListener = listener;
        })
      }
    }
  };
}

async function importFreshContentMain() {
  const url = new URL(`../content/content-main.js?test=${Date.now()}-${Math.random()}`, import.meta.url);
  await import(url.href);
  await new Promise(resolve => setTimeout(resolve, 0));
}

async function requestJobData() {
  return new Promise((resolve) => {
    const keepChannelOpen = onMessageListener({ type: 'GET_JOB_DATA' }, {}, resolve);
    expect(keepChannelOpen).toBe(true);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  onMessageListener = null;
  currentViewKey = 'job-1';
  clickCounts = {};
  installInnerTextPolyfill();

  global.chrome = createChromeMock();
  window.JobLogger = {
    base: {
      detectPlatform: () => 'Handshake',
      canonicalizeURL: () => currentViewKey
    },
    Detector: class Detector {},
    scrapeHandshake: jest.fn(() => ({
      title: 'Data Scientist',
      company: 'Yangtze River Consulting Service LLC',
      description: document.getElementById('desc').innerText.trim()
    }))
  };
});

describe('content-main: shared scrape pipeline', () => {
  test('expands a newly opened Handshake side panel before scraping', async () => {
    setHandshakeView({
      viewKey: 'job-1',
      collapsedText: 'Short preview...',
      fullText: 'Short preview... Full description for the first job.'
    });

    await importFreshContentMain();

    const first = await requestJobData();
    expect(first.ok).toBe(true);
    expect(first.data.description).toBe('Short preview... Full description for the first job.');
    expect(clickCounts['job-1']).toBe(1);

    setHandshakeView({
      viewKey: 'job-2',
      collapsedText: 'Another short preview...',
      fullText: 'Another short preview... Full description for the second job.'
    });

    const second = await requestJobData();
    expect(second.ok).toBe(true);
    expect(second.data.description).toBe('Another short preview... Full description for the second job.');
    expect(clickCounts['job-2']).toBe(1);
  });
});
