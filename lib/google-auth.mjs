import fs from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/spreadsheets',
];

let envLoaded = false;

/**
 * Load key=value pairs from a local .env file without overriding existing env vars.
 */
export function loadLocalEnv(envPath = path.resolve(process.cwd(), '.env')) {
  if (envLoaded) return;
  envLoaded = true;
  if (!existsSync(envPath)) return;

  const raw = readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export class GoogleAuthNotConfiguredError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GoogleAuthNotConfiguredError';
    this.code = 'GOOGLE_AUTH_NOT_CONFIGURED';
  }
}

export function resolveCredentialPaths() {
  loadLocalEnv();
  const root = process.cwd();
  const credentialsDir = path.resolve(root, 'credentials');

  return {
    credentialsDir,
    serviceAccountPath: path.resolve(
      root,
      process.env.GOOGLE_SERVICE_ACCOUNT_KEY ||
        process.env.GOOGLE_APPLICATION_CREDENTIALS ||
        path.join(credentialsDir, 'service-account.json')
    ),
    oauthClientPath: path.resolve(
      root,
      process.env.GOOGLE_OAUTH_CREDENTIALS ||
        path.join(credentialsDir, 'oauth-client.json')
    ),
    oauthTokenPath: path.resolve(
      root,
      process.env.GOOGLE_OAUTH_TOKEN ||
        path.join(credentialsDir, 'oauth-token.json')
    ),
  };
}

function defaultAdcPath() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(
      process.env.APPDATA,
      'gcloud',
      'application_default_credentials.json'
    );
  }
  const home = process.env.HOME || process.env.USERPROFILE || '';
  return path.join(home, '.config', 'gcloud', 'application_default_credentials.json');
}

export function extractOAuthConfig(rawJson) {
  const cfg = rawJson?.installed || rawJson?.web;
  if (!cfg?.client_id || !cfg?.client_secret) {
    throw new Error(
      'Invalid OAuth client JSON: expected "installed" or "web" credentials with client_id and client_secret.'
    );
  }
  return {
    clientId: cfg.client_id,
    clientSecret: cfg.client_secret,
    redirectUris: Array.isArray(cfg.redirect_uris) ? cfg.redirect_uris : [],
    isInstalled: Boolean(rawJson?.installed),
  };
}

export async function getGoogleAuthStatus() {
  const paths = resolveCredentialPaths();

  if (existsSync(paths.serviceAccountPath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(paths.serviceAccountPath, 'utf8'));
      return {
        configured: true,
        mode: 'service_account',
        detail: parsed.client_email
          ? `Service account (${parsed.client_email})`
          : `Service account (${path.basename(paths.serviceAccountPath)})`,
      };
    } catch {
      return {
        configured: false,
        mode: 'invalid_service_account',
        detail: `Invalid JSON in ${paths.serviceAccountPath}`,
      };
    }
  }

  if (existsSync(paths.oauthClientPath) && existsSync(paths.oauthTokenPath)) {
    return {
      configured: true,
      mode: 'oauth2',
      detail: 'OAuth 2.0 user credentials',
    };
  }

  if (existsSync(paths.oauthClientPath)) {
    return {
      configured: false,
      mode: 'oauth2_needs_login',
      detail: 'OAuth client JSON found, but oauth-token.json is missing. Run "npm run auth:google".',
    };
  }

  const adcPath = defaultAdcPath();
  if (existsSync(adcPath)) {
    return {
      configured: true,
      mode: 'adc',
      detail: 'Application Default Credentials (gcloud)',
    };
  }

  return {
    configured: false,
    mode: 'none',
    detail:
      'No Google API credentials found. Place credentials/service-account.json (and share the Google Sheet with its client_email), or place credentials/oauth-client.json and run "npm run auth:google".',
  };
}

/**
 * Resolve an authenticated Google API auth client from service account, OAuth2 token, or ADC.
 */
export async function getGoogleAuthClient() {
  const paths = resolveCredentialPaths();

  if (existsSync(paths.serviceAccountPath)) {
    const credentials = JSON.parse(
      await fs.readFile(paths.serviceAccountPath, 'utf8')
    );
    const auth = new google.auth.GoogleAuth({
      credentials,
      scopes: GOOGLE_SCOPES,
    });
    return auth;
  }

  if (existsSync(paths.oauthClientPath) && existsSync(paths.oauthTokenPath)) {
    const clientJson = JSON.parse(await fs.readFile(paths.oauthClientPath, 'utf8'));
    const { clientId, clientSecret, redirectUris } = extractOAuthConfig(clientJson);
    const tokens = JSON.parse(await fs.readFile(paths.oauthTokenPath, 'utf8'));

    const oauth2Client = new google.auth.OAuth2(
      clientId,
      clientSecret,
      redirectUris[0] || 'http://127.0.0.1'
    );
    oauth2Client.setCredentials(tokens);

    oauth2Client.on('tokens', async (nextTokens) => {
      try {
        const merged = { ...tokens, ...nextTokens };
        await fs.mkdir(path.dirname(paths.oauthTokenPath), { recursive: true });
        await fs.writeFile(
          paths.oauthTokenPath,
          JSON.stringify(merged, null, 2),
          'utf8'
        );
      } catch {
        // Ignore non-fatal token persistence errors
      }
    });

    return oauth2Client;
  }

  if (existsSync(defaultAdcPath())) {
    return new google.auth.GoogleAuth({
      scopes: GOOGLE_SCOPES,
    });
  }

  const status = await getGoogleAuthStatus();
  throw new GoogleAuthNotConfiguredError(status.detail);
}

export async function getGoogleClients() {
  const auth = await getGoogleAuthClient();
  return {
    auth,
    drive: google.drive({ version: 'v3', auth }),
    sheets: google.sheets({ version: 'v4', auth }),
  };
}
