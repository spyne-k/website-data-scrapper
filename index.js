'use strict';

require('dotenv').config();
const fs = require('fs');
const {
  clients,
  colToIndex,
  sheetTitleForGid,
  readRows,
  writeStatus,
  writeCell,
  fetchScript,
  istDateStr,
  ensureDateFolder,
  uploadCsv,
} = require('./src/google');
const { launchBrowser, runScraper, sleep } = require('./src/browser');

// ── Config from env ─────────────────────────────────────────────
const cfg = {
  SPREADSHEET_ID: process.env.SPREADSHEET_ID,
  SHEET_GID: process.env.SHEET_GID,
  URL_COL: process.env.URL_COL || 'L',
  SCRIPT_COL: process.env.SCRIPT_COL || 'M',
  STATUS_COL: process.env.STATUS_COL || 'P',
  DETAIL_COL: process.env.DETAIL_COL || 'Q',
  ATTEMPTS_COL: process.env.ATTEMPTS_COL || 'R',
  DONE_TS_COL: (process.env.DONE_TS_COL || 'S').trim(),
  VIN_COUNT_COL: (process.env.VIN_COUNT_COL || '').trim(),
  FIRST_DATA_ROW: Number(process.env.FIRST_DATA_ROW || 2),
  DRIVE_PARENT_FOLDER_ID: process.env.DRIVE_PARENT_FOLDER_ID,
  HEADLESS: String(process.env.HEADLESS || 'true') === 'true',
  POLL_INTERVAL_MS: Number(process.env.POLL_INTERVAL_MS || 600000),
  ROW_DELAY_MS: Number(process.env.ROW_DELAY_MS || 8000),
  MAX_ATTEMPTS: Number(process.env.MAX_ATTEMPTS || 5),
  NAV_TIMEOUT_MS: Number(process.env.NAV_TIMEOUT_MS || 60000),
  DOWNLOAD_TIMEOUT_MS: Number(process.env.DOWNLOAD_TIMEOUT_MS || 120000),
  USER_AGENT:
    process.env.USER_AGENT ||
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
};

const ONCE = process.argv.includes('--once');

function istStamp() {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(new Date());
}

function cell(row, col) {
  const v = row[colToIndex(col)];
  return v === undefined || v === null ? '' : String(v).trim();
}

async function processPass({ sheets, drive }, title) {
  const rows = await readRows(sheets, cfg.SPREADSHEET_ID, title);

  // Ensure the date folder once per pass
  const dateName = istDateStr();
  let dateFolderId = null;

  let browser = null;
  let processed = 0;

  for (let r = cfg.FIRST_DATA_ROW - 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const row1 = r + 1; // 1-based sheet row

    let url = cell(row, cfg.URL_COL);
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url; // fix bare domains
    const scriptRef = cell(row, cfg.SCRIPT_COL);
    const status = cell(row, cfg.STATUS_COL);
    const attempts = Number(cell(row, cfg.ATTEMPTS_COL)) || 0;

    // Condition: sirf wahi row chale jiske Script column (M) me data ho.
    if (!scriptRef) continue; // no script → skip entirely
    if (status.toLowerCase() === 'done') continue; // already ok
    if (
      status.toLowerCase().startsWith('failed') &&
      attempts >= cfg.MAX_ATTEMPTS
    ) {
      continue; // parked after too many tries
    }

    // Script hai par URL nahi → clearly Failed (taaki dikh jaye)
    if (!url) {
      await writeStatus(
        sheets, cfg.SPREADSHEET_ID, title, cfg, row1,
        'Failed', `${istStamp()} | URL missing (col ${cfg.URL_COL})`, attempts + 1
      );
      console.log(`  ⚠ Row ${row1}: Script hai par URL nahi — skipped`);
      continue;
    }

    // Lazily create the browser + date folder only when we actually work
    if (!browser) browser = await launchBrowser(cfg);
    if (!dateFolderId) {
      dateFolderId = await ensureDateFolder(
        drive,
        cfg.DRIVE_PARENT_FOLDER_ID,
        dateName
      );
    }

    console.log(`\n▶ Row ${row1}  ${url}  (attempt ${attempts + 1})`);
    try {
      const scriptText = await fetchScript(drive, scriptRef);
      const { filePath } = await runScraper(browser, { url, scriptText, cfg });
      const uploaded = await uploadCsv(drive, dateFolderId, filePath);

      // Optional: write the vehicle count (CSV data rows) into VIN_COUNT_COL
      if (cfg.VIN_COUNT_COL) {
        try {
          const lines = fs
            .readFileSync(filePath, 'utf8')
            .split(/\r?\n/)
            .filter((l) => l.trim().length);
          const count = Math.max(0, lines.length - 1); // minus header
          await writeCell(
            sheets,
            cfg.SPREADSHEET_ID,
            title,
            cfg.VIN_COUNT_COL,
            row1,
            count
          );
        } catch (_) {
          /* non-fatal */
        }
      }

      const detail = `${dateName}/${uploaded.name} | ${uploaded.webViewLink || uploaded.id} | ${istStamp()}`;
      await writeStatus(
        sheets,
        cfg.SPREADSHEET_ID,
        title,
        cfg,
        row1,
        'Done',
        detail,
        attempts + 1
      );
      console.log(`  ✅ Done → ${uploaded.name}`);

      // Dedicated "Done Time" column (sirf Done rows pe IST timestamp)
      if (cfg.DONE_TS_COL) {
        try {
          await writeCell(
            sheets, cfg.SPREADSHEET_ID, title, cfg.DONE_TS_COL, row1, istStamp()
          );
        } catch (_) { /* non-fatal */ }
      }
      processed++;
    } catch (err) {
      const reason = (err && err.message ? err.message : String(err)).slice(0, 480);
      const detail = `${istStamp()} | ${reason}`;
      await writeStatus(
        sheets,
        cfg.SPREADSHEET_ID,
        title,
        cfg,
        row1,
        attempts + 1 >= cfg.MAX_ATTEMPTS ? 'Failed (max retries)' : 'Failed',
        detail,
        attempts + 1
      );
      console.log(`  ❌ Failed: ${reason}`);
    }

    await sleep(cfg.ROW_DELAY_MS);
  }

  if (browser) await browser.close().catch(() => {});
  return processed;
}

async function main() {
  if (!cfg.SPREADSHEET_ID || !cfg.DRIVE_PARENT_FOLDER_ID) {
    throw new Error('SPREADSHEET_ID / DRIVE_PARENT_FOLDER_ID missing in .env');
  }

  const { sheets, drive } = clients();
  const title = await sheetTitleForGid(
    sheets,
    cfg.SPREADSHEET_ID,
    cfg.SHEET_GID
  );
  console.log(`Sheet tab: "${title}"  |  headless=${cfg.HEADLESS}  |  once=${ONCE}`);

  do {
    const started = istStamp();
    console.log(`\n===== Pass @ ${started} =====`);
    try {
      const n = await processPass({ sheets, drive }, title);
      console.log(`Pass complete. Rows processed this pass: ${n}`);
    } catch (e) {
      console.error('Pass error:', e.message);
    }
    if (!ONCE) {
      console.log(`Sleeping ${cfg.POLL_INTERVAL_MS / 1000}s ...`);
      await sleep(cfg.POLL_INTERVAL_MS);
    }
  } while (!ONCE);
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
