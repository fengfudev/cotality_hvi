import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { google } from 'googleapis';
import {
  GOOGLE_SCOPES,
  extractOAuthConfig,
  resolveCredentialPaths,
} from '../lib/google-auth.mjs';

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function main() {
  const { oauthClientPath, oauthTokenPath } = resolveCredentialPaths();

  let raw;
  try {
    raw = await fs.readFile(oauthClientPath, 'utf8');
  } catch {
    console.error(
      `OAuth client file not found at:\n  ${oauthClientPath}\n\n` +
        'Download an OAuth 2.0 Client ID JSON (Desktop app) from Google Cloud Console\n' +
        'with Google Drive API and Google Sheets API enabled, and save it there.'
    );
    process.exit(1);
  }

  const { clientId, clientSecret, redirectUris, isInstalled } = extractOAuthConfig(
    JSON.parse(raw)
  );

  let listenPort = 0;
  let callbackPath = '/oauth2callback';
  let useLocalhostHost = false;

  if (!isInstalled && redirectUris.length > 0) {
    const firstLoopback = redirectUris.find(
      (u) => u.startsWith('http://localhost') || u.startsWith('http://127.0.0.1')
    );
    if (firstLoopback) {
      const parsed = new URL(firstLoopback);
      listenPort = Number(parsed.port || 80);
      callbackPath = parsed.pathname || '/oauth2callback';
      useLocalhostHost = parsed.hostname === 'localhost';
    }
  }

  const server = http.createServer();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, useLocalhostHost ? 'localhost' : '127.0.0.1', resolve);
  });

  const addr = server.address();
  const host = useLocalhostHost ? 'localhost' : '127.0.0.1';
  const redirectUri = `http://${host}:${addr.port}${callbackPath}`;

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: GOOGLE_SCOPES,
  });

  console.log('\nAuthorize Google Drive & Sheets access by opening this URL:\n');
  console.log(authUrl);
  console.log('\nWaiting for Google OAuth callback...\n');
  openBrowser(authUrl);

  const code = await new Promise((resolve, reject) => {
    server.on('request', (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', redirectUri);
        if (reqUrl.pathname !== callbackPath) {
          res.writeHead(404).end('Not found');
          return;
        }
        const errParam = reqUrl.searchParams.get('error');
        const authCode = reqUrl.searchParams.get('code');
        if (errParam) {
          res.writeHead(400, { 'Content-Type': 'text/html' }).end(
            `<h3>Authorization failed</h3><p>${errParam}</p>`
          );
          reject(new Error(`Google OAuth error: ${errParam}`));
          return;
        }
        if (!authCode) {
          res.writeHead(400).end('Missing code');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(
          '<h3>Cotality HVI connected to Google Drive &amp; Sheets.</h3><p>You can close this tab and return to your app.</p>'
        );
        resolve(authCode);
      } catch (err) {
        reject(err);
      }
    });
  });

  server.close();

  const { tokens } = await oauth2Client.getToken(code);
  await fs.mkdir(path.dirname(oauthTokenPath), { recursive: true });
  await fs.writeFile(oauthTokenPath, JSON.stringify(tokens, null, 2), 'utf8');

  console.log(`Saved OAuth token to ${oauthTokenPath}`);
}

main().catch((err) => {
  console.error('Google OAuth setup failed:', err.message);
  process.exit(1);
});
