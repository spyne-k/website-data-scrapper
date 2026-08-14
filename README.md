# Inventory Scraper Automation

Har unprocessed sheet-row ke liye: `url` kholta hai → us row ka `Script` (Drive file) page ke context me inject karta hai → jo CSV download hoti hai use aaj ki date-folder (IST) me Drive pe upload karta hai → phir sheet me **Done / Failed** mark karta hai. Intervals pe naye/Failed rows dobara uthata hai.

## Sheet me ek baar ka setup
Data columns already: `L = url`, `M = Script`. Ye 3 status columns headers add kar do (script inko likhega):

| N | O | P |
|---|---|---|
| Status | Detail | Attempts |

Rule: `Status` khaali = process karo, `Done` = skip, `Failed` = `MAX_ATTEMPTS` tak retry, uske baad `Failed (max retries)` pe park.

## Google Cloud (OAuth) — ek baar
1. Google Cloud Console → **APIs & Services** → enable **Google Sheets API** aur **Google Drive API**.
2. **Credentials** → Create → **OAuth client ID** → type **Desktop app**.
3. Client ID + Secret ko `.env` me daalo.
4. OAuth consent screen me apni email ko **Test user** add karo (agar app "Testing" me hai).

> OAuth isliye (service account nahi) — sheet, target Drive folder, aur saare Script files sab tumhare hi account me hain, toh koi sharing nahi karni padti.

## Install
```bash
cp .env.example .env      # phir .env fill karo
npm install
```
Server/headless pe Chromium ki system libs chahiye (Ubuntu):
```bash
npx puppeteer browsers install chrome
sudo apt-get install -y libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 \
  libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 \
  libgbm1 libpango-1.0-0 libcairo2 libasound2
```

## Auth (refresh token lene ke liye, ek baar)
```bash
npm run auth
```
Terminal me link aayega → browser me authorize → wapas terminal me `GOOGLE_REFRESH_TOKEN=...` print hoga → `.env` me paste kar do.

## Run
```bash
npm start        # loop mode — POLL_INTERVAL_MS ke gap se chalta rehta hai
npm run once     # ek hi pass (cron ke liye behtar)
```

### Cron (recommended for server)
Loop khud handle karne ke bajaye har 10 min pe `--once`:
```cron
*/10 * * * * cd /path/inventory-automation && /usr/bin/node index.js --once >> run.log 2>&1
```

## Kaise kaam karta hai (per row)
1. `Script` cell ka Drive file-id nikaal ke uska JS content fetch (Drive API `alt=media`).
2. Headless Chrome (+ stealth) me `url` khulta hai; CDP se download folder set hota hai.
3. `page.evaluate(scriptText)` — tumhara scraper page-origin me chalta hai (isliye `fetch('/wp-json/...')` jaise relative calls kaam karte hain).
4. Temp folder me nayi CSV aane ka wait; complete hone pe uठाता hai.
5. Parent folder me `YYYY-MM-DD` (IST) folder — nahi hai toh bana ke — usme upload.
6. `N/O/P` cells update: `Done` + Drive link + timestamp, ya `Failed` + reason + attempt count.

## Config (.env)
- `HEADLESS=true` — server ke liye. WAF-heavy sites block karein toh `false` + `xvfb-run node index.js` try karo.
- `ROW_DELAY_MS` — dealer sites pe gentle rehne ke liye rows ke beech gap.
- `MAX_ATTEMPTS` — Failed rows itni baar retry, phir park.
- `URL_COL/SCRIPT_COL/...` — layout badle toh yahin se adjust.

## Troubleshooting
- **"Download timed out"** → script ne download hi trigger nahi kiya. `HEADLESS=false` karke dekho console kya bolta hai; ya `NAV_TIMEOUT_MS`/`DOWNLOAD_TIMEOUT_MS` badhao. Kuch scripts inventory page pe hi chalte hain — us case me sheet ke `url` column ko VLP link se replace kar do.
- **Drive `File not found`** → Script file-id galat, ya wo file tumhare authorized account me nahi.
- **WAF/Cloudflare block** → stealth on hai; fir bhi block ho toh us site ke liye headful + real profile chahiye.
- **`invalid_grant`** → refresh token expire/revoke; `npm run auth` dobara.
