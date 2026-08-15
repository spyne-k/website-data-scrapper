'use strict';

const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
require('dotenv').config();

const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive',
];

// ── OAuth client ────────────────────────────────────────────────
function oauthClient() {
  const {
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI = 'http://localhost:3000/oauth2callback',
  } = process.env;

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    throw new Error('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing in .env');
  }

  const client = new google.auth.OAuth2(
    GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET,
    GOOGLE_REDIRECT_URI
  );

  if (process.env.GOOGLE_REFRESH_TOKEN) {
    client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
  }
  return client;
}

function authUrl(client) {
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // force refresh_token to be returned
    scope: SCOPES,
  });
}

function clients() {
  const auth = oauthClient();
  return {
    auth,
    sheets: google.sheets({ version: 'v4', auth }),
    drive: google.drive({ version: 'v3', auth }),
  };
}

// ── Column helpers ──────────────────────────────────────────────
// 'A' -> 0, 'L' -> 11, 'AA' -> 26 ...
function colToIndex(letter) {
  let n = 0;
  for (const ch of letter.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// ── Sheets ──────────────────────────────────────────────────────
async function sheetTitleForGid(sheets, spreadsheetId, gid) {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'sheets(properties(sheetId,title))',
  });
  const match = meta.data.sheets.find(
    (s) => String(s.properties.sheetId) === String(gid)
  );
  if (!match) throw new Error(`No tab found with gid=${gid}`);
  return match.properties.title;
}

async function readRows(sheets, spreadsheetId, title) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${title}!A1:Z`,
    valueRenderOption: 'UNFORMATTED_VALUE',
  });
  return res.data.values || [];
}

// Grow the sheet grid so it covers at least colLetter / row1 (no-op if already big enough).
async function ensureGridForCell(sheets, spreadsheetId, title, colLetter, row1) {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields:
      'sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)))',
  });
  const s = (meta.data.sheets || []).find((x) => x.properties.title === title);
  if (!s) return;
  const gp = s.properties.gridProperties || {};
  const newCols = Math.max(gp.columnCount || 0, colToIndex(colLetter) + 1);
  const newRows = Math.max(gp.rowCount || 0, row1);
  if (newCols === gp.columnCount && newRows === gp.rowCount) return;
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId: s.properties.sheetId,
              gridProperties: { rowCount: newRows, columnCount: newCols },
            },
            fields: 'gridProperties.rowCount,gridProperties.columnCount',
          },
        },
      ],
    },
  });
}

function isGridLimitErr(e) {
  return /exceeds grid limits/i.test(e && e.message ? e.message : String(e));
}

async function writeStatus(sheets, spreadsheetId, title, cfg, row1, status, detail, attempts) {
  // row1 is the 1-based sheet row number
  const doWrite = () =>
    sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${title}!${cfg.STATUS_COL}${row1}:${cfg.ATTEMPTS_COL}${row1}`,
      valueInputOption: 'RAW',
      requestBody: { values: [buildStatusRow(cfg, status, detail, attempts)] },
    });
  try {
    await doWrite();
  } catch (e) {
    if (!isGridLimitErr(e)) throw e;
    await ensureGridForCell(sheets, spreadsheetId, title, cfg.ATTEMPTS_COL, row1);
    await doWrite();
  }
}

// Build the N..P cells respecting the configured column order.
function buildStatusRow(cfg, status, detail, attempts) {
  const idx = {};
  idx[cfg.STATUS_COL] = status;
  idx[cfg.DETAIL_COL] = detail;
  idx[cfg.ATTEMPTS_COL] = attempts;

  const cols = [cfg.STATUS_COL, cfg.DETAIL_COL, cfg.ATTEMPTS_COL]
    .map((c) => ({ c, i: colToIndex(c) }))
    .sort((a, b) => a.i - b.i);

  const start = cols[0].i;
  const out = [];
  for (const { c, i } of cols) out[i - start] = idx[c];
  return out;
}

async function writeCell(sheets, spreadsheetId, title, colLetter, row1, value) {
  const doWrite = () =>
    sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${title}!${colLetter}${row1}`,
      valueInputOption: 'RAW',
      requestBody: { values: [[value]] },
    });
  try {
    await doWrite();
  } catch (e) {
    if (!isGridLimitErr(e)) throw e;
    await ensureGridForCell(sheets, spreadsheetId, title, colLetter, row1);
    await doWrite();
  }
}

// ── Drive ───────────────────────────────────────────────────────
function driveFileIdFromUrl(url) {
  if (!url) return null;
  const m =
    String(url).match(/\/d\/([a-zA-Z0-9_-]+)/) ||
    String(url).match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : null;
}

async function fetchScript(drive, fileUrlOrId) {
  const id = driveFileIdFromUrl(fileUrlOrId) || fileUrlOrId;
  const res = await drive.files.get(
    { fileId: id, alt: 'media', supportsAllDrives: true },
    { responseType: 'text' }
  );
  return typeof res.data === 'string' ? res.data : String(res.data);
}

// IST date as YYYY-MM-DD
function istDateStr(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

async function ensureDateFolder(drive, parentId, name) {
  const esc = name.replace(/'/g, "\\'");
  const q = [
    `'${parentId}' in parents`,
    `name = '${esc}'`,
    `mimeType = 'application/vnd.google-apps.folder'`,
    `trashed = false`,
  ].join(' and ');

  const res = await drive.files.list({
    q,
    fields: 'files(id,name)',
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  if (res.data.files && res.data.files.length) return res.data.files[0].id;

  const created = await drive.files.create({
    requestBody: {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    },
    fields: 'id',
    supportsAllDrives: true,
  });
  return created.data.id;
}

async function uploadCsv(drive, folderId, filePath) {
  const created = await drive.files.create({
    requestBody: { name: path.basename(filePath), parents: [folderId] },
    media: { mimeType: 'text/csv', body: fs.createReadStream(filePath) },
    fields: 'id,name,webViewLink',
    supportsAllDrives: true,
  });
  return created.data;
}

module.exports = {
  SCOPES,
  oauthClient,
  authUrl,
  clients,
  colToIndex,
  sheetTitleForGid,
  readRows,
  writeStatus,
  writeCell,
  driveFileIdFromUrl,
  fetchScript,
  istDateStr,
  ensureDateFolder,
  uploadCsv,
};
