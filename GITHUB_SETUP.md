# GitHub Actions Setup

Workflow: `.github/workflows/scrape.yml` — har 30 min pe `node index.js --once`, aur manual "Run workflow" button bhi.

## 1. Repo banao aur push karo
```bash
cd inventory-automation
git init && git add . && git commit -m "inventory scrape automation"
gh repo create nandmodi/inventory-scrape --private --source=. --push
# ya normal: git remote add origin <url> && git push -u origin main
```
`.gitignore` already `.env` aur `node_modules` ko chhodta hai — secrets kabhi commit nahi honge.

## 2. Refresh token local me ek baar banao
Actions me interactive login nahi ho sakta, isliye token pehle local machine pe:
```bash
cp .env.example .env   # CLIENT_ID/SECRET bharo
npm install
npm run auth           # browser me authorize → GOOGLE_REFRESH_TOKEN print hoga
```

## 3. GitHub repo Secrets add karo
Repo → **Settings → Secrets and variables → Actions → New repository secret**. Ye 6 daalo:

| Secret | Value |
|---|---|
| `GOOGLE_CLIENT_ID` | OAuth client id |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret |
| `GOOGLE_REFRESH_TOKEN` | Step 2 wala token |
| `SPREADSHEET_ID` | `1GGUZPI3-i7aMscZaWqkBrTIh0mPJcRiMZO9favMxOnM` |
| `SHEET_GID` | `1496218118` |
| `DRIVE_PARENT_FOLDER_ID` | `1p81FZBP7Pw4_m02nF0PUx9SreHRCRPth` |

Baaki config (columns, headless, intervals) workflow ke `env:` block me hai — wahin se tweak.

## 4. Chalao
- **Actions** tab → `inventory-scrape` → **Run workflow** (manual test).
- Uske baad cron khud har ~30 min pe chalega. Logs har run me dikhenge.

## ⚠️ WAF wali baat (zaroori)
Actions runners **datacenter IP** pe hote hain. WordPress/Vehica type sites (jaise MEI) chal jaate hain. Lekin **DealerOn / Dealer.com / DealerInspire / Team Velocity / DealerSync / Overfuel** jaise WAF-protected dealers datacenter IP ko block/CAPTCHA karenge — ye rows `Failed` ho ke retry hote rahenge.

Un rows ke liye **self-hosted runner** (tumhari machine ya ek VM, real IP) use karo:
1. Repo → Settings → Actions → Runners → **New self-hosted runner** → instructions follow karke runner install + start.
2. `scrape.yml` me `runs-on: ubuntu-latest` ko `runs-on: [self-hosted, linux]` kar do.

Baaki sab same — Drive upload aur sheet marking kisi bhi IP se chalte hain (wo Google API hai, IP-sensitive nahi).

## Retry behaviour (jaisa tay hua)
Failed row har pass me dobara try hoti hai, reason `Detail` (Q) me capture hota hai, attempt count `Attempts` (R) me. `MAX_ATTEMPTS` (default 5) ke baad `Failed (max retries)` pe park — infinite loop se bachne ke liye. Retry karni ho to us row ka Status cell khaali kar do.
