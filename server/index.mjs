import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GoogleAuthNotConfiguredError,
  getGoogleAuthStatus,
  loadLocalEnv,
} from '../lib/google-auth.mjs';
import {
  DEFAULT_CSV_PATH,
  DRIVE_FILE_ID,
  downloadFromDrive,
  parseHviCsv,
} from '../lib/hvi.mjs';
import { syncCotalityHvi } from '../scripts/sync.mjs';

loadLocalEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || 3001);

const app = express();
app.use(express.json());

async function ensureLocalCsv() {
  try {
    await fs.access(DEFAULT_CSV_PATH);
  } catch {
    await downloadFromDrive(DEFAULT_CSV_PATH, DRIVE_FILE_ID);
  }
}

app.get('/api/auth-status', async (_req, res) => {
  const googleAuth = await getGoogleAuthStatus();
  res.json({ ok: true, googleAuth });
});

app.get('/api/hvi', async (_req, res) => {
  try {
    await ensureLocalCsv();
    const [data, googleAuth] = await Promise.all([
      parseHviCsv(DEFAULT_CSV_PATH),
      getGoogleAuthStatus(),
    ]);
    res.json({ ok: true, googleAuth, ...data });
  } catch (err) {
    const status = err instanceof GoogleAuthNotConfiguredError ? 400 : 500;
    res.status(status).json({ ok: false, code: err.code, error: err.message });
  }
});

app.post('/api/refresh-drive', async (_req, res) => {
  try {
    await downloadFromDrive(DEFAULT_CSV_PATH, DRIVE_FILE_ID);
    const [data, googleAuth] = await Promise.all([
      parseHviCsv(DEFAULT_CSV_PATH),
      getGoogleAuthStatus(),
    ]);
    res.json({
      ok: true,
      refreshedAt: new Date().toISOString(),
      message: `Reloaded ${data.rowCount} daily readings from Google Drive (latest: ${data.latestDate}).`,
      googleAuth,
      ...data,
    });
  } catch (err) {
    const status = err instanceof GoogleAuthNotConfiguredError ? 400 : 500;
    res.status(status).json({ ok: false, code: err.code, error: err.message });
  }
});

app.post('/api/sync', async (req, res) => {
  try {
    const dryRun = Boolean(req.body?.dryRun);
    const sync = await syncCotalityHvi({
      dryRun,
      csvPath: DEFAULT_CSV_PATH,
      driveFileId: DRIVE_FILE_ID,
    });
    const [data, googleAuth] = await Promise.all([
      parseHviCsv(DEFAULT_CSV_PATH),
      getGoogleAuthStatus(),
    ]);
    res.json({
      ok: true,
      sync,
      googleAuth,
      ...data,
    });
  } catch (err) {
    const status = err instanceof GoogleAuthNotConfiguredError ? 400 : 500;
    res.status(status).json({ ok: false, code: err.code, error: err.message });
  }
});

app.use(express.static(DIST_DIR));

app.get('*', async (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  const indexHtml = path.join(DIST_DIR, 'index.html');
  try {
    await fs.access(indexHtml);
    res.sendFile(indexHtml);
  } catch {
    res
      .status(404)
      .send('Frontend build not found. Run "npm run build" first.');
  }
});

app.listen(PORT, () => {
  console.log(`Cotality HVI server listening on http://localhost:${PORT}`);
});
