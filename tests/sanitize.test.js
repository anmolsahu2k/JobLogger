import { describe, test, expect } from '@jest/globals';
import { sanitizeCell, sanitizeRow, isPIIField } from '../lib/sanitize.js';

describe('sanitizeCell', () => {
  test('prefixes = with quote', () => {
    expect(sanitizeCell('=SUM(A1)')).toBe("'=SUM(A1)");
  });
  test('prefixes + with quote', () => {
    expect(sanitizeCell('+1234')).toBe("'+1234");
  });
  test('prefixes - with quote', () => {
    expect(sanitizeCell('-1234')).toBe("'-1234");
  });
  test('prefixes @ with quote', () => {
    expect(sanitizeCell('@SUM')).toBe("'@SUM");
  });
  test('leaves normal strings unchanged', () => {
    expect(sanitizeCell('Acme Corp')).toBe('Acme Corp');
  });
  test('leaves numbers unchanged', () => {
    expect(sanitizeCell('12345')).toBe('12345');
  });
  test('handles null/undefined', () => {
    expect(sanitizeCell(null)).toBe('');
    expect(sanitizeCell(undefined)).toBe('');
  });
  test('trims whitespace', () => {
    expect(sanitizeCell('  hello  ')).toBe('hello');
  });
});

describe('sanitizeRow', () => {
  test('sanitizes each cell', () => {
    const row = ['=BAD', 'Good', '+also-bad', null];
    expect(sanitizeRow(row)).toEqual(["'=BAD", 'Good', "'+also-bad", '']);
  });
});

describe('isPIIField', () => {
  test('detects SSN', () => {
    expect(isPIIField('SSN', '')).toBe(true);
    expect(isPIIField('Social Security Number', '')).toBe(true);
  });
  test('detects date of birth', () => {
    expect(isPIIField('Date of Birth', '')).toBe(true);
    expect(isPIIField('DOB', '')).toBe(true);
  });
  test('detects credit card', () => {
    expect(isPIIField('Credit Card Number', '')).toBe(true);
    expect(isPIIField('Card Number', '')).toBe(true);
  });
  test('detects passport', () => {
    expect(isPIIField('Passport Number', '')).toBe(true);
  });
  test('allows normal fields', () => {
    expect(isPIIField('Years of Experience', 'years_exp')).toBe(false);
    expect(isPIIField('Cover Letter', 'cover_letter')).toBe(false);
    expect(isPIIField('Salary Expectation', 'salary')).toBe(false);
  });
  test('matches on name attribute too', () => {
    expect(isPIIField('', 'ssn_input')).toBe(true);
  });
});
