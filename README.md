# Cotality Home Value Index (HVI)

Interactive dashboard and automated daily sync pipeline for the Australian **Cotality Home Value Index** across five capital cities and the 5-city aggregate, backed by a local CSV store (`data/Cotality_HVI.csv`) and optional Google Drive / Google Sheets synchronization via the official Google APIs Node.js client (`googleapis`).

## Tracked Series

| Series | Region | Code |
| --- | --- | --- |
| Sydney | NSW | `SYDD` |
| Melbourne | VIC | `MELD` |
| Brisbane (inc Gold Coast) | QLD | `BRID` |
| Adelaide | SA | `ADED` |
| Perth | WA | `PERD` |
| 5 capital city aggregate | AUS | `AUSD` |

## Features

- **KPI Cards:** Latest index value, 1-day change (`1D`), selected range/year percentage change, and **High / Low** values with dates for the active timeframe or year. Clicking any card toggles that series on the chart.
- **Interactive Trend Chart:** Switch between `Index Value` and rebased cumulative `% Change` modes across `7D`, `30D`, `90D`, `6M`, `1Y`, `All`, or a specific **Year** (starting from 1 January), with interactive series legend filters.
- **Recent Daily Readings Table & CSV Export:** Inspect daily index readings in reverse-chronological order (`Last 30`, `Last 90`, `6M`, `1Y`, `All`, or a specific **Year** starting from 1 January), and click **Download CSV** to export the selected readings sorted oldest to newest.
- **One-Click Reload & Sync:**
  - **Reload** exports the latest CSV from the configured Google Sheet / Drive file into `data/Cotality_HVI.csv`.
  - **Sync** scrapes the latest daily HVI data from [Cotality Indices](https://www.cotality.com/au/our-data/indices) using Playwright (via system Edge or Chrome), updates `data/Cotality_HVI.csv`, and appends/updates rows in Google Sheets / Drive if Google API credentials are configured.

## Project Structure

```text
cotality_hvi/
├── credentials/
│   └── service-account.example.json  # Example shape for Google Service Account JSON
├── data/
│   └── Cotality_HVI.csv       # Local daily HVI dataset (DD/MM/YYYY)
├── lib/
│   ├── google-auth.mjs        # Google API credential & client resolution
│   └── hvi.mjs                # CSV/XLSX parsing, serialization, Drive & Sheets API ops
├── public/
│   └── favicon.svg            # Browser tab icon
├── scripts/
│   ├── google-auth.mjs        # One-time OAuth 2.0 login helper (npm run auth:google)
│   └── sync.mjs               # Playwright scraper & sync runner
├── server/
│   └── index.mjs              # Express API & static frontend server
├── src/
│   ├── App.jsx                # React dashboard UI
│   ├── index.css
│   └── main.jsx
├── .env.example               # Example environment configuration
├── index.html
├── package.json
└── vite.config.js
```

## Prerequisites

- **Node.js** (tested on `v22.14.0`)
- **Microsoft Edge** or **Google Chrome** installed locally (used by `playwright-core` when running `Sync`)

## Getting Started

1. **Install dependencies:**

   ```powershell
   npm install
   ```

2. **Build and start the production server:**

   ```powershell
   npm run build
   npm start
   ```

   Open [http://localhost:3001](http://localhost:3001).

3. **Or run in development mode (Vite + Express):**

   ```powershell
   npm run dev
   ```

   Open [http://localhost:5173](http://localhost:5173) (API requests to `/api/*` are proxied to `http://localhost:3001`).

## Google Drive & Sheets Setup (Optional)

- **`data/Cotality_HVI.csv`:** Kept in the repo so the dashboard works out of the box without Google credentials. If Google credentials are configured and the file is missing, the server/sync script exports it automatically from Google Drive.
- **`credentials/`:** Only required if you want Google Drive / Google Sheets sync (**Reload**, or **Sync** writing back to Google Sheets). Without credentials, **Sync** still scrapes Cotality and updates `data/Cotality_HVI.csv` locally.

Enable **Google Drive API** and **Google Sheets API** in [Google Cloud Console](https://console.cloud.google.com/), then choose one of the following:

### Option A: Service Account (Recommended)

1. Create a Service Account and download its JSON key from Google Cloud Console.
2. Save it as `credentials/service-account.json` (see [`credentials/service-account.example.json`](credentials/service-account.example.json) for the expected file location/shape, or set `GOOGLE_SERVICE_ACCOUNT_KEY` in `.env` — see `.env.example`).
3. Share your target Google Sheet with the JSON file's `client_email` as **Editor**.

### Option B: OAuth 2.0 Desktop App

1. Create an **OAuth 2.0 Client ID** (`Desktop app`) and download the JSON.
2. Save it as `credentials/oauth-client.json` (or set `GOOGLE_OAUTH_CREDENTIALS` in `.env`).
3. Run the one-time browser login flow to store your token at `credentials/oauth-token.json`:

   ```powershell
   npm run auth:google
   ```

### Environment Variables

See [`.env.example`](.env.example):

- `COTALITY_DRIVE_FILE_ID` — Google Sheet or Drive CSV file ID
- `GOOGLE_SERVICE_ACCOUNT_KEY` / `GOOGLE_APPLICATION_CREDENTIALS` — Path to service account JSON
- `GOOGLE_OAUTH_CREDENTIALS` — Path to OAuth 2.0 client JSON
- `GOOGLE_OAUTH_TOKEN` — Path to saved OAuth 2.0 token JSON
- `PORT` — Express server port (default `3001`)

> `credentials/*` (except `*.example.json`) and `.env` are ignored by `.gitignore` — never commit real keys or tokens.

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express backend (`3001`) and Vite dev server (`5173`) concurrently |
| `npm run build` | Build production frontend bundle into `dist/` |
| `npm start` | Start Express server (`3001`) serving API and built `dist/` |
| `npm run sync` | Scrape Cotality HVI, update `data/Cotality_HVI.csv`, and sync to Drive/Sheets |
| `npm run sync:dry` | Check for new/revised Cotality HVI rows without writing files or Drive |
| `node scripts/sync.mjs --skip-drive` | Scrape Cotality HVI and update local `data/Cotality_HVI.csv` only |
| `npm run auth:google` | Run interactive OAuth 2.0 flow to save `credentials/oauth-token.json` |

## API Endpoints

- `GET /api/hvi` — Parse `data/Cotality_HVI.csv` and return series metadata, daily rows, and auth status.
- `GET /api/auth-status` — Report detected Google API credential mode (`service_account`, `oauth2`, `adc`, or `none`).
- `POST /api/refresh-drive` — Re-export the Google Sheet / Drive CSV into `data/Cotality_HVI.csv` and return updated data.
- `POST /api/sync` — Run `syncCotalityHvi` (accepts `{ "dryRun": boolean }`) and return sync summary plus updated data.
