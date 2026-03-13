/**
 * form-capture.test.js
 * Tests form-capture.js logic using jsdom.
 */

import { describe, test, expect, beforeEach } from '@jest/globals';

// Inline the relevant logic for testability (content scripts can't be imported directly)
const PII_PATTERNS = [
  /\bssn\b/i, /social.?security/i, /\bdob\b/i, /date.?of.?birth/i,
  /credit.?card/i, /card.?number/i, /\bcvv\b/i, /\bpassport/i,
  /driver.?licen[cs]e/i, /bank.?account/i
];

function isPIIField(label, name = '') {
  const combined = `${label} ${name}`;
  return PII_PATTERNS.some(re => re.test(combined));
}

function getLabel(input, doc) {
  if (input.getAttribute('aria-label')) return input.getAttribute('aria-label').trim();
  if (input.id) {
    const label = doc.querySelector(`label[for="${input.id}"]`);
    if (label) return label.textContent.trim();
  }
  const parentLabel = input.closest('label');
  if (parentLabel) {
    const text = parentLabel.textContent.trim();
    return text.replace(input.value || '', '').trim();
  }
  return input.placeholder || input.name || '';
}

function captureForm(root, doc) {
  const pairs = [];
  const seen = new Set();
  const inputs = root.querySelectorAll('input:not([type="hidden"]):not([type="submit"]), select, textarea');

  for (const input of inputs) {
    if (pairs.length >= 50) break;
    const label = getLabel(input, doc).trim();
    if (!label) continue;
    if (isPIIField(label, input.name || '')) continue;
    const key = `${label}::${input.name || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let value;
    if (input.type === 'file') {
      value = input.files && input.files.length > 0 ? `files_attached: ${input.files.length}` : '';
    } else if (input.tagName === 'SELECT') {
      value = Array.from(input.selectedOptions).map(o => o.text).join(', ');
    } else {
      value = input.value || '';
    }
    pairs.push({ question: label, answer: value });
  }

  return {
    questions: pairs.map(p => p.question),
    answers: pairs.map(p => p.answer)
  };
}

describe('form-capture: label extraction', () => {
  test('extracts label via for attribute', () => {
    document.body.innerHTML = `
      <label for="name">Your Name</label>
      <input id="name" type="text" value="Alice">
    `;
    const input = document.querySelector('#name');
    expect(getLabel(input, document)).toBe('Your Name');
  });

  test('extracts aria-label', () => {
    document.body.innerHTML = `<input aria-label="Job Title" type="text" value="Engineer">`;
    const input = document.querySelector('input');
    expect(getLabel(input, document)).toBe('Job Title');
  });

  test('falls back to placeholder', () => {
    document.body.innerHTML = `<input type="text" placeholder="Enter city">`;
    const input = document.querySelector('input');
    expect(getLabel(input, document)).toBe('Enter city');
  });
});

describe('form-capture: PII filtering', () => {
  test('filters SSN field', () => {
    document.body.innerHTML = `
      <label for="ssn">SSN</label>
      <input id="ssn" type="text" value="123-45-6789">
      <label for="name">Full Name</label>
      <input id="name" type="text" value="Bob">
    `;
    const { questions, answers } = captureForm(document.body, document);
    expect(questions).not.toContain('SSN');
    expect(questions).toContain('Full Name');
  });

  test('filters credit card field', () => {
    document.body.innerHTML = `
      <label for="cc">Credit Card Number</label>
      <input id="cc" type="text" value="4111111111111111">
    `;
    const { questions } = captureForm(document.body, document);
    expect(questions.length).toBe(0);
  });
});

describe('form-capture: file upload', () => {
  test('captures file count not filename', () => {
    document.body.innerHTML = `
      <label for="resume">Resume</label>
      <input id="resume" type="file">
    `;
    // jsdom doesn't support actual file selection; value stays empty
    const { questions, answers } = captureForm(document.body, document);
    expect(questions).toContain('Resume');
    // answer is empty string since no files in jsdom
    expect(answers[0]).toBe('');
  });
});

describe('form-capture: select elements', () => {
  test('captures selected option text', () => {
    document.body.innerHTML = `
      <label for="exp">Years of Experience</label>
      <select id="exp">
        <option value="1">0-1 years</option>
        <option value="2" selected>2-5 years</option>
        <option value="3">5+ years</option>
      </select>
    `;
    const { questions, answers } = captureForm(document.body, document);
    expect(questions).toContain('Years of Experience');
    expect(answers[0]).toBe('2-5 years');
  });
});

describe('form-capture: JSON output', () => {
  test('returns parallel arrays', () => {
    document.body.innerHTML = `
      <label for="q1">Why do you want this role?</label>
      <textarea id="q1">I love the mission</textarea>
      <label for="q2">Salary expectation?</label>
      <input id="q2" type="text" value="$120k">
    `;
    const { questions, answers } = captureForm(document.body, document);
    expect(questions.length).toBe(answers.length);
    expect(questions[0]).toBe('Why do you want this role?');
    expect(answers[0]).toBe('I love the mission');
    expect(questions[1]).toBe('Salary expectation?');
    expect(answers[1]).toBe('$120k');
  });
});
