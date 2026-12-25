import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import {
  DEFAULT_CSV_PATH,
  DRIVE_FILE_ID,
  GoogleAuthNotConfiguredError,
  SERIES_META,
  downloadFromDrive,
  extractRowsFromCsv,
  parseDateValue,
  parseHviBuffer,
  serializeHviCsv,
  toNumericValue,
  uploadToDrive,
} from '../lib/hvi.mjs';

const COTALITY_INDICES_URL = 'https://www.cotality.com/au/our-data/indices';

async function launchSystemBrowser() {
  const attempts = [
    { channel: 'msedge', headless: true },
    { channel: 'chrome', headless: true },
  ];

  if (process.platform === 'win32') {
    const candidates = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    for (const executablePath of candidates) {
      attempts.push({ executablePath, headless: true });
    }
  }

  let lastError;
  for (const options of attempts) {
    try {
      const browser = await chromium.launch({
        ...options,
        args: ['--disable-blink-features=AutomationControlled', '--no-sandbox'],
      });
      return {
        browser,
        browserName: options.channel || path.basename(options.executablePath),
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Unable to launch system Edge or Chrome: ${lastError?.message || 'unknown error'}`
  );
}

function normalizeTextKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function matchSeriesKey(text) {
  const norm = normalizeTextKey(text);
  if (!norm) return null;
  for (const s of SERIES_META) {
    if (s.aliases.some((alias) => norm === alias || norm.includes(alias))) {
      return s.key;
    }
  }
  return null;
}

function rowsFromCotalityAsx(data) {
  if (!data || !Array.isArray(data.worm) || data.worm.length === 0) return [];

  const codeByLocation = new Map();
  if (Array.isArray(data.daily)) {
    for (const item of data.daily) {
      if (item?.location && item?.tradingCode) {
        codeByLocation.set(normalizeTextKey(item.location), item.tradingCode);
      }
    }
  }

  const byDate = new Map();
  for (const series of data.worm) {
    const tradingCode = codeByLocation.get(normalizeTextKey(series.label));
    const key = matchSeriesKey(tradingCode || series.label);
    if (!key || !Array.isArray(series.data)) continue;

    for (const entry of series.data) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const rawDate = String(entry[0]).trim();
      const compactMatch = rawDate.match(/^(\d{4})(\d{2})(\d{2})$/);
      const parsed = compactMatch
        ? parseDateValue(`${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`)
        : parseDateValue(rawDate);
      const num = toNumericValue(entry[1]);
      if (!parsed || num === null) continue;

      const rec = byDate.get(parsed.iso) || { date: parsed.iso, dmy: parsed.dmy };
      rec[key] = num;
      byDate.set(parsed.iso, rec);
    }
  }

  if (data.generatedDate && Array.isArray(data.daily)) {
    const genStr = String(data.generatedDate).trim();
    const compactMatch = genStr.match(/^(\d{4})(\d{2})(\d{2})$/);
    const parsed = compactMatch
      ? parseDateValue(`${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}`)
      : parseDateValue(genStr);
    if (parsed && !byDate.has(parsed.iso)) {
      const rec = { date: parsed.iso, dmy: parsed.dmy };
      let count = 0;
      for (const item of data.daily) {
        const key = matchSeriesKey(item.tradingCode || item.location);
        const num = toNumericValue(item.value);
        if (key && num !== null) {
          rec[key] = num;
          count++;
        }
      }
      if (count >= 3) byDate.set(parsed.iso, rec);
    }
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function rowsFromJsonPayload(payload) {
  const asxRows = rowsFromCotalityAsx(payload);
  if (asxRows.length > 0) return asxRows;

  const results = new Map();

  function addRow(dateInput, valuesObj) {
    const parsed = parseDateValue(dateInput);
    if (!parsed) return;
    const record = results.get(parsed.iso) || { date: parsed.iso, dmy: parsed.dmy };
    let count = 0;
    for (const s of SERIES_META) {
      const v = valuesObj[s.key];
      if (typeof v === 'number' && Number.isFinite(v)) {
        record[s.key] = v;
        count++;
      }
    }
    if (count >= 3) {
      results.set(parsed.iso, record);
    }
  }

  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }

    const keys = Object.keys(node);
    const dateKey = keys.find((k) =>
      ['date', 'indexdate', 'asat', 'as_at', 'period'].includes(k.toLowerCase())
    );
    if (dateKey) {
      const mapped = {};
      for (const k of keys) {
        const sKey = matchSeriesKey(k);
        if (sKey) {
          const num = toNumericValue(node[k]);
          if (num !== null) mapped[sKey] = num;
        }
      }
      if (Object.keys(mapped).length >= 3) {
        addRow(node[dateKey], mapped);
      }
    }

    for (const k of keys) {
      visit(node[k]);
    }
  }

  visit(payload);
  return Array.from(results.values()).sort((a, b) => a.date.localeCompare(b.date));
}

async function scrapeCotalityDailyHvi() {
  const { browser, browserName } = await launchSystemBrowser();
  const capturedXlsxBuffers = [];
  const capturedJsonRows = [];

  try {
    const context = await browser.newContext({
      acceptDownloads: true,
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    page.on('response', async (response) => {
      try {
        const url = response.url();
        const ct = (response.headers()['content-type'] || '').toLowerCase();
        if (
          url.toLowerCase().includes('.xlsx') ||
          ct.includes('spreadsheetml') ||
          ct.includes('application/vnd.ms-excel')
        ) {
          if (response.status() === 200) {
            const buf = await response.body();
            if (buf?.length > 1000) {
              capturedXlsxBuffers.push({ source: url, buffer: buf });
            }
          }
        } else if (ct.includes('application/json') && response.status() === 200) {
          const json = await response.json().catch(() => null);
          if (json) {
            const parsed = rowsFromJsonPayload(json);
            if (parsed.length > 0) {
              capturedJsonRows.push(...parsed);
            }
          }
        }
      } catch {
        // Ignore transient network interception read errors
      }
    });

    await page.goto(COTALITY_INDICES_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(2000);

    // 0. Check for Cotality's in-page BackSeriesExcelData (populated from au-indices.cotality.com/asx.json)
    const inPageAsx = await page
      .evaluate(() => window.BackSeriesExcelData || null)
      .catch(() => null);
    if (inPageAsx) {
      const parsed = rowsFromCotalityAsx(inPageAsx);
      if (parsed.length > 0) {
        return {
          browserName,
          source: 'https://au-indices.cotality.com/asx.json',
          rows: parsed,
        };
      }
    }

    if (capturedJsonRows.length > 0) {
      const dedup = new Map(capturedJsonRows.map((r) => [r.date, r]));
      return {
        browserName,
        source: 'https://au-indices.cotality.com/asx.json',
        rows: Array.from(dedup.values()).sort((a, b) => a.date.localeCompare(b.date)),
      };
    }

    // 1. Check for direct .xlsx links or download buttons on the page
    const xlsxCandidates = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('a[href], button'));
      const matches = [];
      for (const el of anchors) {
        const href = el.getAttribute('href') || '';
        const text = (el.innerText || el.textContent || '').trim();
        const lowerHref = href.toLowerCase();
        const lowerText = text.toLowerCase();
        if (
          lowerHref.includes('.xlsx') ||
          lowerHref.includes('daily') ||
          (lowerText.includes('download') &&
            (lowerText.includes('daily') ||
              lowerText.includes('index') ||
              lowerText.includes('excel') ||
              lowerText.includes('backseries')))
        ) {
          matches.push({
            tag: el.tagName.toLowerCase(),
            href: href ? new URL(href, window.location.href).href : '',
            text,
          });
        }
      }
      return matches;
    });

    for (const candidate of xlsxCandidates) {
      if (candidate.href && candidate.href.toLowerCase().includes('.xlsx')) {
        try {
          const resp = await context.request.get(candidate.href, { timeout: 30000 });
          if (resp.ok()) {
            const buf = await resp.body();
            if (buf?.length > 1000) {
              capturedXlsxBuffers.push({ source: candidate.href, buffer: buf });
            }
          }
        } catch {
          // Try click-based download fallback below
        }
      }
    }

    if (capturedXlsxBuffers.length === 0) {
      const clickableLocators = page.locator(
        'a[href*=".xlsx"], a:has-text("Daily"), button:has-text("Download"), a:has-text("Download")'
      );
      const count = Math.min(await clickableLocators.count(), 5);
      for (let i = 0; i < count; i++) {
        const loc = clickableLocators.nth(i);
        const text = ((await loc.innerText().catch(() => '')) || '').toLowerCase();
        const href = ((await loc.getAttribute('href').catch(() => '')) || '').toLowerCase();
        if (
          href.includes('.xlsx') ||
          text.includes('daily') ||
          text.includes('excel') ||
          text.includes('backseries') ||
          text.includes('hvi')
        ) {
          try {
            const [download] = await Promise.all([
              page.waitForEvent('download', { timeout: 10000 }),
              loc.click({ timeout: 5000 }),
            ]);
            const dlPath = await download.path();
            if (dlPath) {
              const buf = await fs.readFile(dlPath);
              capturedXlsxBuffers.push({
                source: download.suggestedFilename() || 'playwright-download.xlsx',
                buffer: buf,
              });
              break;
            }
          } catch {
            // Not a download trigger or timed out
          }
        }
      }
    }

    // 2. Try parsing any captured .xlsx workbook
    for (const item of capturedXlsxBuffers) {
      try {
        const parsed = await parseHviBuffer(item.buffer);
        if (parsed.rows.length > 0) {
          return {
            browserName,
            source: item.source,
            rows: parsed.rows,
          };
        }
      } catch {
        // Not a matching HVI workbook
      }
    }

    // 3. Fallback: inspect embedded JSON scripts & rendered DOM tables
    const domExtract = await page.evaluate(() => {
      const scripts = Array.from(
        document.querySelectorAll('script[type="application/json"], script#__NEXT_DATA__')
      )
        .map((s) => s.textContent)
        .filter(Boolean);

      const tables = Array.from(document.querySelectorAll('table')).map((table) =>
        Array.from(table.querySelectorAll('tr')).map((tr) =>
          Array.from(tr.querySelectorAll('th, td')).map((cell) =>
            (cell.innerText || cell.textContent || '').trim()
          )
        )
      );

      const bodyText = document.body?.innerText || '';
      return { scripts, tables, bodyText };
    });

    for (const scriptText of domExtract.scripts) {
      try {
        const json = JSON.parse(scriptText);
        const parsed = rowsFromJsonPayload(json);
        if (parsed.length > 0) {
          capturedJsonRows.push(...parsed);
        }
      } catch {
        // Ignore invalid JSON scripts
      }
    }

    if (capturedJsonRows.length > 0) {
      const dedup = new Map(capturedJsonRows.map((r) => [r.date, r]));
      return {
        browserName,
        source: `${COTALITY_INDICES_URL} (JSON)`,
        rows: Array.from(dedup.values()).sort((a, b) => a.date.localeCompare(b.date)),
      };
    }

    // Parse HTML tables for daily snapshot or multi-day table
    const tableRows = parseHtmlTables(domExtract.tables, domExtract.bodyText);
    if (tableRows.length > 0) {
      return {
        browserName,
        source: `${COTALITY_INDICES_URL} (DOM table)`,
        rows: tableRows,
      };
    }

    return {
      browserName,
      source: COTALITY_INDICES_URL,
      rows: [],
      warning: 'No downloadable HVI workbook or daily HVI table detected on Cotality indices page.',
    };
  } finally {
    await browser.close();
  }
}

function parseHtmlTables(tables, bodyText) {
  const out = new Map();
  const pageDateMatch = bodyText.match(
    /(?:as at|updated|date)[:\s]+(\d{1,2}\s+[A-Za-z]+\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/i
  );
  const fallbackDate = pageDateMatch ? parseDateValue(pageDateMatch[1]) : null;

  for (const table of tables) {
    if (!table || table.length < 2) continue;

    // Case A: rows are dates, columns are cities
    const header = table[0];
    const colMap = new Map();
    let dateColIdx = -1;
    header.forEach((h, idx) => {
      const lower = normalizeTextKey(h);
      if (lower === 'date' || lower.startsWith('date ')) dateColIdx = idx;
      const key = matchSeriesKey(h);
      if (key) colMap.set(idx, key);
    });

    if (colMap.size >= 3 && dateColIdx !== -1) {
      for (let r = 1; r < table.length; r++) {
        const parsedDate = parseDateValue(table[r][dateColIdx]);
        if (!parsedDate) continue;
        const rec = { date: parsedDate.iso, dmy: parsedDate.dmy };
        let count = 0;
        for (const [idx, key] of colMap.entries()) {
          const num = toNumericValue(table[r][idx]);
          if (num !== null) {
            rec[key] = num;
            count++;
          }
        }
        if (count >= 3) out.set(parsedDate.iso, rec);
      }
      continue;
    }

    // Case B: rows are cities, one column is Index Value
    const indexColIdx = header.findIndex((h) => {
      const l = normalizeTextKey(h);
      return l.includes('index') && !l.includes('change') && !l.includes('%');
    });
    if (indexColIdx !== -1 && fallbackDate) {
      const rec = { date: fallbackDate.iso, dmy: fallbackDate.dmy };
      let count = 0;
      for (let r = 1; r < table.length; r++) {
        const cityKey = matchSeriesKey(table[r][0]);
        if (!cityKey) continue;
        const num = toNumericValue(table[r][indexColIdx]);
        if (num !== null) {
          rec[cityKey] = num;
          count++;
        }
      }
      if (count >= 3) out.set(fallbackDate.iso, rec);
    }
  }

  return Array.from(out.values()).sort((a, b) => a.date.localeCompare(b.date));
}

async function applyUpdatesToCsv(filePath, newRows, updatedRows) {
  const csvText = await fs.readFile(filePath, 'utf8');
  const { rows: existingRows } = extractRowsFromCsv(csvText);

  const mergedMap = new Map(existingRows.map((r) => [r.date, { ...r }]));
  for (const r of [...updatedRows, ...newRows]) {
    mergedMap.set(r.date, { ...(mergedMap.get(r.date) || {}), ...r });
  }
  const sortedRows = Array.from(mergedMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  await fs.writeFile(filePath, serializeHviCsv(sortedRows), 'utf8');
}

export async function syncCotalityHvi({
  dryRun = false,
  skipDrive = false,
  csvPath = DEFAULT_CSV_PATH,
  driveFileId = DRIVE_FILE_ID,
} = {}) {
  let exists = true;
  try {
    await fs.access(csvPath);
  } catch {
    exists = false;
  }

  let driveAuthWarning = null;
  if (!skipDrive && (!exists || !dryRun)) {
    try {
      await downloadFromDrive(csvPath, driveFileId);
    } catch (err) {
      if (exists && err instanceof GoogleAuthNotConfiguredError) {
        driveAuthWarning = err.message;
      } else {
        throw err;
      }
    }
  }

  const existingCsv = await fs.readFile(csvPath, 'utf8');
  const existingParsed = extractRowsFromCsv(existingCsv);
  const existingMap = new Map(existingParsed.rows.map((r) => [r.date, r]));

  const scraped = await scrapeCotalityDailyHvi();
  const newRows = [];
  const updatedRows = [];

  for (const row of scraped.rows) {
    const existing = existingMap.get(row.date);
    if (!existing) {
      newRows.push(row);
    } else {
      const changed = SERIES_META.some((s) => {
        const nextVal = row[s.key];
        const prevVal = existing[s.key];
        return (
          typeof nextVal === 'number' &&
          typeof prevVal === 'number' &&
          Math.abs(nextVal - prevVal) > 0.001
        );
      });
      if (changed) {
        updatedRows.push(row);
      }
    }
  }

  newRows.sort((a, b) => a.date.localeCompare(b.date));

  let uploadedToDrive = false;
  if (!dryRun && (newRows.length > 0 || updatedRows.length > 0)) {
    await applyUpdatesToCsv(csvPath, newRows, updatedRows);
    if (!skipDrive && !driveAuthWarning) {
      try {
        await uploadToDrive(csvPath, driveFileId, {
          newRows,
          updatedRows,
        });
        uploadedToDrive = true;
      } catch (err) {
        if (err instanceof GoogleAuthNotConfiguredError) {
          driveAuthWarning = err.message;
        } else {
          throw err;
        }
      }
    }
  }

  const latestExisting =
    existingParsed.rows[existingParsed.rows.length - 1]?.date ?? null;
  const latestScraped =
    scraped.rows[scraped.rows.length - 1]?.date ?? latestExisting;

  const warning = scraped.warning || driveAuthWarning || null;
  let message;
  if (newRows.length === 0 && updatedRows.length === 0) {
    message = driveAuthWarning
      ? `No new Cotality HVI rows found (local CSV only; ${driveAuthWarning})`
      : scraped.warning || 'No new or revised Cotality HVI rows found.';
  } else if (dryRun) {
    message = `Dry run: ${newRows.length} new and ${updatedRows.length} revised row(s) detected.`;
  } else if (uploadedToDrive) {
    message = `Synced ${newRows.length} new and ${updatedRows.length} revised row(s) to CSV and Google Drive.`;
  } else if (driveAuthWarning) {
    message = `Updated local CSV with ${newRows.length} new and ${updatedRows.length} revised row(s). Google Drive skipped: ${driveAuthWarning}`;
  } else {
    message = `Updated local CSV with ${newRows.length} new and ${updatedRows.length} revised row(s).`;
  }

  return {
    ok: true,
    dryRun,
    skipDrive,
    browserName: scraped.browserName,
    source: scraped.source,
    warning,
    existingCount: existingParsed.rows.length,
    fetchedCount: scraped.rows.length,
    newRowsCount: newRows.length,
    updatedRowsCount: updatedRows.length,
    newDates: newRows.map((r) => r.date),
    latestDate:
      !dryRun && newRows.length > 0
        ? newRows[newRows.length - 1].date
        : latestExisting,
    latestScrapedDate: latestScraped,
    uploadedToDrive,
    message,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const dryRun = process.argv.includes('--dry-run');
  const skipDrive = process.argv.includes('--skip-drive') || process.argv.includes('--local-only');
  syncCotalityHvi({ dryRun, skipDrive })
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error('Sync failed:', err.message);
      process.exitCode = 1;
    });
}
