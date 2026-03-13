/**
 * detector.test.js
 * Tests detector submit-time scraping behavior.
 */

import { describe, test, expect, beforeEach, jest } from '@jest/globals';

function createChromeMock() {
  return {
    runtime: {
      sendMessage: jest.fn(async (message) => {
        if (message.type === 'SAVE_PENDING_SUBMISSION') {
          return { submissionId: 'submission-1' };
        }
        return {};
      })
    }
  };
}

async function importFreshDetector() {
  const url = new URL(`../content/detector.js?test=${Date.now()}-${Math.random()}`, import.meta.url);
  await import(url.href);
}

beforeEach(() => {
  jest.clearAllMocks();
  global.chrome = createChromeMock();
  window.JobLogger = {
    collectCurrentPageData: jest.fn(async () => ({
      title: 'Data Scientist',
      company: 'Yangtze River Consulting Service LLC',
      description: 'Full expanded description'
    }))
  };
});

describe('detector: submit scraping', () => {
  test('uses the shared async collection helper when available', async () => {
    await importFreshDetector();

    const detector = new window.JobLogger.Detector();
    detector._startWatch = jest.fn();

    await detector._onSubmitAttempt(document.body);

    expect(window.JobLogger.collectCurrentPageData).toHaveBeenCalledTimes(1);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'SAVE_PENDING_SUBMISSION',
      data: expect.objectContaining({
        title: 'Data Scientist',
        company: 'Yangtze River Consulting Service LLC',
        description: 'Full expanded description'
      })
    }));
    expect(detector._startWatch).toHaveBeenCalledTimes(1);
  });
});
