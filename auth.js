'use strict';

// One-time script: get a Google refresh token and print it.
// Run:  npm run auth   (opens a local server on :3000)

const http = require('http');
const { URL } = require('url');
const { oauthClient, authUrl } = require('./src/google');
require('dotenv').config();

const client = oauthClient();
const url = authUrl(client);

const port = Number(
  new URL(process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3000/oauth2callback').port ||
    3000
);

const server = http.createServer(async (req, res) => {
  if (!req.url.startsWith('/oauth2callback')) {
    res.writeHead(404).end('not found');
    return;
  }
  const code = new URL(req.url, `http://localhost:${port}`).searchParams.get('code');
  if (!code) {
    res.writeHead(400).end('No code');
    return;
  }
  try {
    const { tokens } = await client.getToken(code);
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('Done. You can close this tab and return to the terminal.');
    console.log('\n✅ Auth success.\n');
    if (tokens.refresh_token) {
      console.log('Add this line to your .env file:\n');
      console.log(`GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);
    } else {
      console.log(
        'No refresh_token returned. Revoke access at ' +
          'https://myaccount.google.com/permissions and run again.\n'
      );
    }
  } catch (e) {
    res.writeHead(500).end('Token exchange failed: ' + e.message);
    console.error(e);
  } finally {
    setTimeout(() => server.close(() => process.exit(0)), 500);
  }
});

server.listen(port, () => {
  console.log(`\nOpen this URL in your browser to authorize:\n\n${url}\n`);
  console.log(`Waiting for redirect on http://localhost:${port} ...`);
});
