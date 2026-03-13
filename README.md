# JobLoggerOpus

A Chrome extension that automatically logs job applications to Google Sheets. Supports LinkedIn, Indeed, Glassdoor, Wellfound, and generic ATS pages (Greenhouse, Lever, Workday, etc.).

---

## Setup

### Step 1 — Load the extension in Chrome

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode** (toggle in the top-right)
3. Click **Load unpacked** and select the `JobLoggerOpus/` folder
4. Note the **extension ID** shown under the extension name (32 lowercase letters, e.g. `hddimecnlfihakgekancnhgfbioabjdm`) — you'll need this next

---

### Step 2 — Set up Google Cloud OAuth2

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (or use an existing one)
3. Enable the **Google Sheets API**:
   - Left sidebar → **APIs & Services** → **Library**
   - Search "Google Sheets API" → Click it → **Enable**
4. Create OAuth credentials:
   - Left sidebar → **APIs & Services** → **Credentials**
   - Click **+ Create Credentials** → **OAuth client ID**
   - Application type: **Chrome Extension**
   - Item ID: paste your extension ID from Step 1
   - Click **Create**
5. Copy the **Client ID** — it looks like `123456789012-abcdefg.apps.googleusercontent.com`

---

### Step 3 — Add the client ID to the manifest

Open `manifest.json` and replace the `client_id` value:

```json
"oauth2": {
  "client_id": "YOUR_CLIENT_ID_HERE.apps.googleusercontent.com",
  "scopes": ["https://www.googleapis.com/auth/spreadsheets"]
}
```

Then go back to `chrome://extensions` and click the **reload** button (↺) on the extension.

---

### Step 4 — Create a Google Sheet

1. Go to [Google Sheets](https://sheets.google.com) and create a new spreadsheet
2. Copy the **Sheet ID** from the URL:
   ```
   https://docs.google.com/spreadsheets/d/SHEET_ID_IS_HERE/edit
   ```

---

### Step 5 — Sign in and configure

1. Click the JobLoggerOpus icon in Chrome's toolbar
2. Click **Sign in with Google** and grant access
3. Paste your Sheet ID and choose a tab name (default: `JobLog`)
4. Click **Save & Verify** — the extension will create the tab and write headers automatically

---

## Usage

### Logging a job manually

1. Navigate to any job posting (LinkedIn, Indeed, Glassdoor, Wellfound, or any ATS)
2. Click the JobLoggerOpus toolbar icon
3. Click **Log This Page**
4. A row is appended to your sheet instantly

### Auto-detect on submit (known platforms)

On LinkedIn, Indeed, Glassdoor, and Wellfound, the extension watches for submit clicks automatically. When you apply, it waits for a success confirmation (page change, success message, or network response) before logging — so failed submissions are never recorded.

### Unknown ATS pages (Greenhouse, Lever, Workday, etc.)

**First visit (manual):**
1. Navigate to the job page
2. Open the extension popup → click **Log This Page**
3. Chrome will ask for permission to access that site — allow it
4. The job is logged immediately

**Enable auto-detect for future visits:**
1. On the same domain, open the popup
2. Click **Enable Auto-detect**
3. From now on, submitting applications on that domain is logged automatically

---

## Sheet columns

| # | Column | Description |
|---|--------|-------------|
| 1 | Timestamp | ISO 8601 date/time of logging |
| 2 | Company Name | |
| 3 | Job Title | |
| 4 | URL | Canonicalized (tracking params stripped) |
| 5 | Date Applied | |
| 6 | Location | |
| 7 | Salary | |
| 8 | Job Type | Remote / Hybrid / Onsite |
| 9 | Status | Applied, Interviewing, etc. |
| 10 | Source Platform | LinkedIn, Indeed, etc. |
| 11 | Job Description Snippet | First ~1000 chars |
| 12 | Skills Required | |
| 13 | Recruiter/Contact Info | Emails found on page |
| 14 | Application Questions | JSON array (opt-in) |
| 15 | Application Answers | JSON array (opt-in) |
| 16 | Notes | Auto-notes (e.g. external ATS redirect) |

---

## Settings

Open the extension popup → expand **Settings**:

| Setting | Description |
|---------|-------------|
| Sheet ID | Your Google Spreadsheet ID |
| Tab name | Sheet tab to write to (created if it doesn't exist) |
| Default status | Pre-filled value for the Status column |
| Capture application Q&A | Opt-in: records questions and your answers from application forms. PII fields (SSN, DOB, credit card, etc.) are always filtered out. |

---

## Offline support

If you're offline when a job is logged, the entry is saved locally and automatically synced when you reconnect. The extension retries every 5 minutes with exponential backoff (1 min → 2 min → 4 min → up to 60 min).

---

## Duplicate detection

The extension flags (but still logs) potential duplicates — same URL + company + title within a 24-hour window. Duplicates appear with an orange indicator in the recent logs list.

---

## Running tests

```bash
npm install
npm test
```

10 test suites, 71 tests covering: sanitization, dedup, form capture, scrapers, pending submissions, offline queue, permission flow, and interceptor token security.

---

## Stable extension ID (optional)

By default, loading unpacked gives you a consistent ID on your machine. If you need the same ID across machines or after reinstalling:

```bash
# Generate a keypair
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -outform der | \
  openssl rsa -pubin -inform der -outform der 2>/dev/null | base64 | tr -d '\n'
```

Add the output to `manifest.json`:
```json
"key": "PASTE_BASE64_PUBLIC_KEY_HERE",
```

Then reload the extension — the ID will now be derived from this key and stay stable.
