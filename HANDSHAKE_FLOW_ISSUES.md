# Handshake Flow Issues

Test date: March 13, 2026

Environment:
- Existing unpacked `JobLoggerOpus` extension loaded in the user's default Chrome profile
- Google auth and sheet settings were already configured in the profile
- No source files were changed during testing

Scope:
- Tested the live Handshake manual scrape/log flow on real job pages
- Verified what the extension scraped and what it appended to recent logs
- Did not submit a real application, so auto-detect-on-submit was not exercised

Tested pages:
- `https://app.joinhandshake.com/job-search/10815875?page=1&per_page=25`
- `https://app.joinhandshake.com/job-search/10340832?page=1&per_page=25`
- `https://app.joinhandshake.com/jobs/10340832`

## Finding 1: Handshake logs the wrong job title and company

Severity: High

Repro:
1. Open a Handshake job page.
2. Trigger the extension scrape/log flow.
3. Compare the visible header on the page with the scraped/logged row.

Observed:

| Route | Visible page header | Scraped/logged output |
| --- | --- | --- |
| `/job-search/10815875` | Company: `Zero Degree Enterprises`  Title: `Full-Stack Developer` | Company: `Role Description: Full-Stack Developer (The Coder)`  Title: `Required Skills` |
| `/job-search/10340832` | Company: `Ahold Delhaize USA`  Title: `Cyber Security Analyst Co-op` | Company: `Cyber Security Analyst Co-op – Fall 2026`  Title: `Locations: Salisbury` |
| `/jobs/10340832` | Same job as above | Company: `Cyber Security Analyst Co-op – Fall 2026`  Title: `Locations: Salisbury` |

Expected:
- Company and title should come from the job header, not from body text inside the description.

Impact:
- Bad data is written into the sheet and recent logs.
- Duplicate detection becomes less reliable because the identifying fields are wrong.

Likely cause (inferred from observed behavior and current selectors):
- The Handshake scraper is anchoring to a description sub-tree instead of the full detail panel on current Handshake layouts.
- The company selector does not appear to recognize the current employer link format used on the tested page (`/e/...`).

## Finding 2: Salary, location, and job type are missed even when visibly present

Severity: High

Observed:
- On `/job-search/10815875`, the page visibly shows:
  - Salary: `$40-50/hr`
  - Location: `Remote, based in United States`
  - Job type/work pattern: `Internship`, `Part-time`
- On `/job-search/10340832`, the page visibly shows:
  - Salary: `$20-37/hr`
  - Location: `Hybrid, based in Salisbury, NC`
  - Job type/work pattern: `Co-op`, `Full-time`
- In all tested scrapes, `salary`, `location`, and `jobType` were empty strings.

Expected:
- These fields should be captured from Handshake's visible "At a glance" metadata.

Impact:
- Core columns that users rely on for sorting and filtering are missing from logged entries.

Likely cause (inferred):
- Metadata extraction is not scoped to the actual active detail panel in the current Handshake DOM.

## Finding 3: The flow reports success and stores obviously bad Handshake rows

Severity: Medium

Observed:
- The log flow completed successfully and appended malformed Handshake rows to recent logs.
- The newest recent-log entry created during this test stored:
  - URL: `https://app.joinhandshake.com/job-search/10815875`
  - Company: `Role Description: Full-Stack Developer (The Coder)`
  - Title: `Required Skills`
  - Empty `salary`, `location`, and `jobType`
- Recent logs already contained older Handshake entries on March 12-13, 2026 with the same mis-scraped pattern.

Expected:
- For a supported platform, the extension should fail fast or warn before saving a row when the primary identifying fields are clearly inconsistent with the page header.

Impact:
- The user gets a success outcome while the sheet history is being corrupted and requires manual cleanup.
