'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const puppeteer = require('puppeteer-extra');
const Stealth = require('puppeteer-extra-plugin-stealth');
puppeteer.use(Stealth());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launchBrowser(cfg) {
  return puppeteer.launch({
    headless: cfg.HEADLESS ? 'new' : false,
    executablePath: process.env.CHROME_PATH || undefined,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-dev-shm-usage',
      '--window-size=1440,900',
    ],
    defaultViewport: { width: 1440, height: 900 },
  });
}

// Watch a directory for a completed (non-.crdownload) file newer than `since`.
async function waitForDownload(dir, since, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const files = fs
      .readdirSync(dir)
      .filter((f) => !f.endsWith('.crdownload'));
    for (const f of files) {
      const full = path.join(dir, f);
      const st = fs.statSync(full);
      if (st.isFile() && st.mtimeMs >= since - 1000 && st.size > 0) {
        // ensure it stopped growing
        await sleep(800);
        const st2 = fs.statSync(full);
        if (st2.size === st.size) return full;
      }
    }
    await sleep(1000);
  }
  throw new Error('Download timed out (no CSV appeared)');
}

/**
 * Open `url`, inject `scriptText` into the page console context,
 * capture the file it downloads. Returns the local file path.
 */
async function runScraper(browser, { url, scriptText, cfg }) {
  const dlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-'));
  const page = await browser.newPage();
  const logs = [];

  try {
    await page.setUserAgent(cfg.USER_AGENT);
    page.on('console', (m) => logs.push(`[page] ${m.text()}`));
    page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

    // Route downloads into our temp dir
    const client = await page.target().createCDPSession();
    await client.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: dlDir,
    });

    const since = Date.now();

    await page.goto(url, {
      waitUntil: 'networkidle2',
      timeout: cfg.NAV_TIMEOUT_MS,
    });

    // Inject the scraper. It is a self-contained (async () => {...})() IIFE
    // that fetches the inventory API and triggers a client-side CSV download.
    // If it returns a promise, this awaits it; the FS poll below is the real
    // completion signal either way.
    try {
      await page.evaluate(scriptText);
    } catch (e) {
      logs.push(`[evaluate] ${e.message}`);
    }

    const filePath = await waitForDownload(
      dlDir,
      since,
      cfg.DOWNLOAD_TIMEOUT_MS
    );

    return { filePath, logs };
  } catch (err) {
    err.pageLogs = logs;
    throw err;
  } finally {
    await page.close().catch(() => {});
  }
}

module.exports = { launchBrowser, runScraper, sleep };
