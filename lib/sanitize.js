/**
 * sanitize.js — Cell sanitization and PII filtering
 */

const FORMULA_START = /^[=+\-@]/;

/** Prefix dangerous formula starters with a single quote */
export function sanitizeCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (FORMULA_START.test(str)) return `'${str}`;
  return str;
}

/** Sanitize an entire row array */
export function sanitizeRow(arr) {
  return arr.map(sanitizeCell);
}

// PII denylist patterns (label/name matching)
const PII_PATTERNS = [
  /\bssn\b|\bssn_/i,
  /social.?security/i,
  /\bdob\b/i,
  /date.?of.?birth/i,
  /birth.?date/i,
  /\bein\b/i,
  /employer.?id/i,
  /tax.?id/i,
  /credit.?card/i,
  /card.?number/i,
  /\bcvv\b/i,
  /\bpassport/i,
  /driver.?licen[cs]e/i,
  /national.?id/i,
  /bank.?account/i,
  /routing.?number/i
];

/**
 * Returns true if the field label/name looks like PII that should be excluded.
 * @param {string} label - The visible label text
 * @param {string} [name] - The input name/id attribute
 */
export function isPIIField(label = '', name = '') {
  const combined = `${label} ${name}`;
  return PII_PATTERNS.some(re => re.test(combined));
}
