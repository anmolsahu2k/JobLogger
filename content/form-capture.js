/**
 * form-capture.js — Opt-in Q&A capture with PII filtering
 * Runs in ISOLATED world. Only active when qaCaptureEnabled = true.
 */

'use strict';

window.JobLogger = window.JobLogger || {};

window.JobLogger.formCapture = (() => {

  // PII patterns (duplicated here to avoid lib/ import in content script)
  const PII_PATTERNS = [
    /\bssn\b/i,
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

  function isPIIField(label, name) {
    const combined = `${label} ${name}`;
    return PII_PATTERNS.some(re => re.test(combined));
  }

  function getLabel(input) {
    // 1. aria-label
    if (input.getAttribute('aria-label')) return input.getAttribute('aria-label').trim();

    // 2. associated <label>
    if (input.id) {
      const label = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (label) return label.textContent.trim();
    }

    // 3. wrapping <label>
    const parentLabel = input.closest('label');
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true);
      clone.querySelectorAll('input, select, textarea').forEach(el => el.remove());
      return clone.textContent.trim();
    }

    // 4. aria-labelledby
    const labelledby = input.getAttribute('aria-labelledby');
    if (labelledby) {
      const labelEl = document.getElementById(labelledby);
      if (labelEl) return labelEl.textContent.trim();
    }

    // 5. previous sibling text
    const prev = input.previousElementSibling;
    if (prev && ['LABEL', 'SPAN', 'P', 'DIV'].includes(prev.tagName)) {
      return prev.textContent.trim();
    }

    return input.placeholder || input.name || '';
  }

  function getValue(input) {
    const tag = input.tagName.toLowerCase();

    // File inputs — return count only (never filenames)
    if (input.type === 'file') {
      const count = input.files ? input.files.length : 0;
      return count > 0 ? `files_attached: ${count}` : '';
    }

    if (tag === 'select') {
      const selected = Array.from(input.selectedOptions).map(o => o.text).join(', ');
      return selected;
    }

    if (input.type === 'checkbox') {
      return input.checked ? 'Yes' : 'No';
    }

    if (input.type === 'radio') {
      // Find the checked radio in same group
      const group = document.querySelectorAll(`input[type="radio"][name="${CSS.escape(input.name)}"]`);
      const checked = Array.from(group).find(r => r.checked);
      return checked ? (checked.value || getLabel(checked)) : '';
    }

    // Rich text editors
    if (tag === 'div' || tag === 'p') {
      return input.innerText || input.textContent || '';
    }

    return input.value || '';
  }

  /**
   * Capture all Q&A from a form or the entire document.
   * @param {Element} [root] - Container element (default: document.body)
   * @returns {{ questions: string[], answers: string[] }}
   */
  function captureForm(root = document.body) {
    if (!root) return { questions: [], answers: [] };

    const pairs = [];
    const seen = new Set();

    // Standard inputs
    const inputs = root.querySelectorAll(
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"])' +
      ', select, textarea, [role="textbox"], [contenteditable="true"]' +
      ', .ql-editor, .mce-content-body, [data-slate-editor]'
    );

    for (const input of inputs) {
      if (pairs.length >= 50) break; // cap at 50 pairs

      const label = getLabel(input).trim();
      const name = input.name || input.id || '';

      if (!label) continue;
      if (isPIIField(label, name)) continue;

      const dedupeKey = `${label}::${name}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      // Skip radio buttons we've already captured via group
      if (input.type === 'radio' && input !== getFirstRadioInGroup(input)) continue;

      const value = getValue(input);

      pairs.push({ question: label, answer: value });
    }

    return {
      questions: pairs.map(p => p.question),
      answers: pairs.map(p => p.answer)
    };
  }

  function getFirstRadioInGroup(radio) {
    if (!radio.name) return radio;
    const group = document.querySelectorAll(`input[type="radio"][name="${CSS.escape(radio.name)}"]`);
    return group[0] || radio;
  }

  return { captureForm, isPIIField };
})();
