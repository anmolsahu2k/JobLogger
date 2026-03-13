/**
 * sheets-api.js — Google Sheets API v4 helpers
 * All writes use valueInputOption=RAW to prevent formula injection.
 */

import { sanitizeRow } from './sanitize.js';

const BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

const HEADERS = [
  'Timestamp',
  'Company Name',
  'Job Title',
  'URL',
  'Date Applied',
  'Location',
  'Salary',
  'Job Type',
  'Status',
  'Source Platform',
  'Job Description Snippet',
  'Skills Required',
  'Recruiter/Contact Info',
  'Application Questions',
  'Application Answers',
  'Notes'
];

async function sheetsRequest(token, url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw Object.assign(new Error(`Sheets API error ${res.status}: ${err}`), { status: res.status });
  }
  return res.json();
}

/**
 * Append a row to the sheet.
 * @param {string} token - OAuth2 access token
 * @param {string} sheetId - Spreadsheet ID
 * @param {string} tabName - Sheet tab name
 * @param {Array} row - 16-element array matching HEADERS order
 */
export async function appendRow(token, sheetId, tabName, row) {
  const sanitized = sanitizeRow(row);
  const range = encodeURIComponent(`${tabName}!A:P`);
  const url = `${BASE}/${sheetId}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
  return sheetsRequest(token, url, {
    method: 'POST',
    body: JSON.stringify({ values: [sanitized] })
  });
}

/**
 * Get the headers row from the sheet tab.
 */
export async function getTabHeaders(token, sheetId, tabName) {
  const range = encodeURIComponent(`${tabName}!1:1`);
  const url = `${BASE}/${sheetId}/values/${range}`;
  const data = await sheetsRequest(token, url);
  return (data.values && data.values[0]) || [];
}

/**
 * Write the header row if the tab is empty.
 */
export async function initHeaders(token, sheetId, tabName) {
  const existing = await getTabHeaders(token, sheetId, tabName);
  if (existing.length > 0) return false; // already initialized
  const range = encodeURIComponent(`${tabName}!A1`);
  const url = `${BASE}/${sheetId}/values/${range}?valueInputOption=RAW`;
  await sheetsRequest(token, url, {
    method: 'PUT',
    body: JSON.stringify({ values: [HEADERS] })
  });
  return true;
}

/**
 * List all sheet tabs in a spreadsheet.
 */
export async function listTabs(token, sheetId) {
  const url = `${BASE}/${sheetId}?fields=sheets.properties.title`;
  const data = await sheetsRequest(token, url);
  return (data.sheets || []).map(s => s.properties.title);
}

/**
 * Create a new tab in the spreadsheet.
 */
export async function createTab(token, sheetId, tabName) {
  const url = `${BASE}/${sheetId}:batchUpdate`;
  return sheetsRequest(token, url, {
    method: 'POST',
    body: JSON.stringify({
      requests: [{
        addSheet: {
          properties: { title: tabName }
        }
      }]
    })
  });
}

/**
 * Validate that the sheet is accessible and the tab exists (or can be created).
 * Returns { ok: true, tabCreated: bool } or throws.
 */
export async function validateSheet(token, sheetId, tabName) {
  const tabs = await listTabs(token, sheetId);
  if (!tabs.includes(tabName)) {
    await createTab(token, sheetId, tabName);
    await initHeaders(token, sheetId, tabName);
    return { ok: true, tabCreated: true };
  }
  await initHeaders(token, sheetId, tabName);
  return { ok: true, tabCreated: false };
}

/**
 * Fetch last N rows for dedup checking.
 */
export async function getLastRows(token, sheetId, tabName, n = 10) {
  // We'll fetch a fixed large-ish range and trim; simpler than computing exact row count
  const range = encodeURIComponent(`${tabName}!A:D`); // Timestamp, Company, Title, URL
  const url = `${BASE}/${sheetId}/values/${range}`;
  const data = await sheetsRequest(token, url);
  const rows = (data.values || []).slice(1); // skip header
  return rows.slice(-n);
}

export { HEADERS };
