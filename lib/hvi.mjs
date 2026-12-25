import ExcelJS from 'exceljs';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  GoogleAuthNotConfiguredError,
  getGoogleClients,
  loadLocalEnv,
} from './google-auth.mjs';

loadLocalEnv();

export const DRIVE_FILE_ID =
  process.env.COTALITY_DRIVE_FILE_ID || '1EQvVwsb_ier0CTvEf6f0KlLeGWuBN2x4t5EzeiJtXhE';

export const DEFAULT_CSV_PATH = path.resolve(
  process.cwd(),
  'data',
  'Cotality_HVI.csv'
);

export const SERIES_META = [
  {
    key: 'sydney',
    label: 'Sydney',
    region: 'NSW',
    code: 'SYDD',
    headerText: 'Sydney (SYDD)',
    color: '#2563eb',
    aliases: ['sydney (sydd)', 'sydney', 'sydd'],
  },
  {
    key: 'melbourne',
    label: 'Melbourne',
    region: 'VIC',
    code: 'MELD',
    headerText: 'Melbourne (MELD)',
    color: '#7c3aed',
    aliases: ['melbourne (meld)', 'melbourne', 'meld'],
  },
  {
    key: 'brisbane',
    label: 'Brisbane',
    region: 'QLD',
    code: 'BRID',
    headerText: 'Brisbane (inc Gold Coast) (BRID)',
    color: '#059669',
    aliases: [
      'brisbane (inc gold coast) (brid)',
      'brisbane (inc gold coast)',
      'brisbane',
      'brid',
    ],
  },
  {
    key: 'adelaide',
    label: 'Adelaide',
    region: 'SA',
    code: 'ADED',
    headerText: 'Adelaide (ADED)',
    color: '#d97706',
    aliases: ['adelaide (aded)', 'adelaide', 'aded'],
  },
  {
    key: 'perth',
    label: 'Perth',
    region: 'WA',
    code: 'PERD',
    headerText: 'Perth (PERD)',
    color: '#e11d48',
    aliases: ['perth (perd)', 'perth', 'perd'],
  },
  {
    key: 'aus',
    label: '5-City Aggregate',
    region: 'AUS',
    code: 'AUSD',
    headerText: '5 capital city aggregate (AUSD)',
    color: '#0f172a',
    aliases: [
      '5 capital city aggregate (ausd)',
      '5 capital city aggregate',
      '5-city aggregate',
      'combined capitals',
      'ausd',
    ],
  },
];

const MONTHS = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function formatDateParts(year, month, day) {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    iso: `${yyyy}-${mm}-${dd}`,
    dmy: `${dd}/${mm}/${yyyy}`,
  };
}

export function parseDateValue(value) {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDateParts(
      value.getUTCFullYear(),
      value.getUTCMonth() + 1,
      value.getUTCDate()
    );
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    const excelEpoch = Date.UTC(1899, 11, 30);
    const dt = new Date(excelEpoch + Math.round(value) * 86400000);
    return formatDateParts(
      dt.getUTCFullYear(),
      dt.getUTCMonth() + 1,
      dt.getUTCDate()
    );
  }

  const raw = String(value).trim();
  if (!raw) return null;

  let match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) {
    return formatDateParts(Number(match[3]), Number(match[2]), Number(match[1]));
  }

  match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/);
  if (match) {
    return formatDateParts(Number(match[1]), Number(match[2]), Number(match[3]));
  }

  match = raw.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (match) {
    const month = MONTHS[match[2].toLowerCase()];
    if (month) {
      return formatDateParts(Number(match[3]), month, Number(match[1]));
    }
  }

  return null;
}

export function normalizeCellValue(val) {
  if (val && typeof val === 'object') {
    if ('result' in val) return val.result;
    if ('text' in val) return val.text;
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('');
    }
  }
  return val;
}

export function toNumericValue(val) {
  const normalized = normalizeCellValue(val);
  if (typeof normalized === 'number') {
    return Number.isFinite(normalized) ? Number(normalized.toFixed(4)) : null;
  }
  if (typeof normalized === 'string') {
    const cleaned = normalized.replace(/,/g, '').trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? Number(parsed.toFixed(4)) : null;
  }
  return null;
}

function matchSeriesColumn(headerText) {
  const norm = String(headerText || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!norm) return null;
  for (const s of SERIES_META) {
    if (s.aliases.some((alias) => norm === alias || norm.includes(alias))) {
      return s.key;
    }
  }
  return null;
}

export function findIndexWorksheet(workbook) {
  return (
    workbook.getWorksheet('Index Values') ||
    workbook.worksheets.find((ws) =>
      String(ws.name || '')
        .toLowerCase()
        .includes('index')
    ) ||
    workbook.worksheets[0]
  );
}

export function extractRowsFromWorkbook(workbook) {
  const ws = findIndexWorksheet(workbook);
  if (!ws) {
    throw new Error('No worksheet found in workbook');
  }

  let headerRowNum = null;
  let dateCol = 1;
  const colToKey = new Map();

  const maxScan = Math.min(ws.rowCount || 25, 25);
  for (let r = 1; r <= maxScan; r++) {
    const row = ws.getRow(r);
    const candidateMap = new Map();
    let foundDateCol = null;

    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const text = String(normalizeCellValue(cell.value) ?? '').trim();
      const lower = text.toLowerCase();
      if (lower === 'date' || lower.startsWith('date ')) {
        foundDateCol = colNumber;
      } else {
        const key = matchSeriesColumn(text);
        if (key && !candidateMap.has(colNumber)) {
          candidateMap.set(colNumber, key);
        }
      }
    });

    if (candidateMap.size >= 3) {
      headerRowNum = r;
      dateCol = foundDateCol || 1;
      for (const [col, key] of candidateMap.entries()) {
        colToKey.set(col, key);
      }
      break;
    }
  }

  if (!headerRowNum) {
    throw new Error('Could not locate Index Values header row');
  }

  const byDate = new Map();
  let lastDataRowNumber = headerRowNum;

  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRowNum) return;
    const rawDate = normalizeCellValue(row.getCell(dateCol).value);
    const parsedDate = parseDateValue(rawDate);
    if (!parsedDate) return;

    const record = {
      date: parsedDate.iso,
      dmy: parsedDate.dmy,
    };
    let validCount = 0;

    for (const [col, key] of colToKey.entries()) {
      const num = toNumericValue(row.getCell(col).value);
      if (num !== null) {
        record[key] = num;
        validCount++;
      }
    }

    if (validCount > 0) {
      byDate.set(parsedDate.iso, record);
      if (rowNumber > lastDataRowNumber) {
        lastDataRowNumber = rowNumber;
      }
    }
  });

  const rows = Array.from(byDate.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  return {
    rows,
    headerRowNum,
    dateCol,
    colToKey,
    lastDataRowNumber,
    worksheetName: ws.name,
  };
}

export function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

export function formatCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeHviCsv(rows) {
  const headers = ['Date', ...SERIES_META.map((s) => s.headerText)];
  const lines = [headers.map(formatCsvCell).join(',')];

  for (const row of rows) {
    const line = [
      formatCsvCell(row.dmy),
      ...SERIES_META.map((s) =>
        typeof row[s.key] === 'number' && Number.isFinite(row[s.key])
          ? String(row[s.key])
          : ''
      ),
    ];
    lines.push(line.join(','));
  }

  return `${lines.join('\n')}\n`;
}

export function extractRowsFromCsv(csvText) {
  const cleaned = String(csvText || '').replace(/^\uFEFF/, '');
  const rawLines = cleaned.split(/\r?\n/);

  let headerRowNum = null;
  let dateCol = 0;
  const colToKey = new Map();

  const maxScan = Math.min(rawLines.length, 25);
  for (let i = 0; i < maxScan; i++) {
    if (!rawLines[i].trim()) continue;
    const cells = parseCsvLine(rawLines[i]);
    const candidateMap = new Map();
    let foundDateCol = null;

    cells.forEach((rawCell, colIdx) => {
      const text = String(rawCell ?? '').trim();
      const lower = text.toLowerCase();
      if (lower === 'date' || lower.startsWith('date ')) {
        foundDateCol = colIdx;
      } else {
        const key = matchSeriesColumn(text);
        if (key && !candidateMap.has(colIdx)) {
          candidateMap.set(colIdx, key);
        }
      }
    });

    if (candidateMap.size >= 3) {
      headerRowNum = i + 1;
      dateCol = foundDateCol ?? 0;
      for (const [col, key] of candidateMap.entries()) {
        colToKey.set(col, key);
      }
      break;
    }
  }

  if (!headerRowNum) {
    throw new Error('Could not locate Index Values header row in CSV');
  }

  const byDate = new Map();
  const rowNumberByDate = new Map();

  for (let i = headerRowNum; i < rawLines.length; i++) {
    if (!rawLines[i].trim()) continue;
    const cells = parseCsvLine(rawLines[i]);
    const parsedDate = parseDateValue(cells[dateCol]);
    if (!parsedDate) continue;

    const record = {
      date: parsedDate.iso,
      dmy: parsedDate.dmy,
    };
    let validCount = 0;

    for (const [col, key] of colToKey.entries()) {
      const num = toNumericValue(cells[col]);
      if (num !== null) {
        record[key] = num;
        validCount++;
      }
    }

    if (validCount > 0) {
      byDate.set(parsedDate.iso, record);
      rowNumberByDate.set(parsedDate.iso, i + 1);
    }
  }

  const rows = Array.from(byDate.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );

  return {
    rows,
    headerRowNum,
    dateCol,
    colToKey,
    rowNumberByDate,
  };
}

function buildHviResponse(rows, stat) {
  return {
    driveFileId: DRIVE_FILE_ID,
    rowCount: rows.length,
    earliestDate: rows[0]?.date ?? null,
    latestDate: rows[rows.length - 1]?.date ?? null,
    lastModified: stat.mtime.toISOString(),
    series: SERIES_META.map(({ key, label, region, code, headerText, color }) => ({
      key,
      label,
      region,
      code,
      headerText,
      color,
    })),
    rows,
  };
}

export async function parseHviCsv(filePath = DEFAULT_CSV_PATH) {
  const csvText = await fs.readFile(filePath, 'utf8');
  const { rows } = extractRowsFromCsv(csvText);
  const stat = await fs.stat(filePath);
  return buildHviResponse(rows, stat);
}

export async function parseHviWorkbook(filePath = DEFAULT_CSV_PATH) {
  if (String(filePath).toLowerCase().endsWith('.csv')) {
    return parseHviCsv(filePath);
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const { rows } = extractRowsFromWorkbook(workbook);
  const stat = await fs.stat(filePath);
  return buildHviResponse(rows, stat);
}

export async function parseHviBuffer(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return extractRowsFromWorkbook(workbook);
}

export async function downloadFromDrive(
  destPath = DEFAULT_CSV_PATH,
  fileId = DRIVE_FILE_ID
) {
  const { drive } = await getGoogleClients();
  await fs.mkdir(path.dirname(destPath), { recursive: true });

  const meta = await drive.files.get({
    fileId,
    fields: 'id,name,mimeType',
    supportsAllDrives: true,
  });

  const mimeType = meta.data?.mimeType || '';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    const resp = await drive.files.export(
      { fileId, mimeType: 'text/csv' },
      { responseType: 'text' }
    );
    await fs.writeFile(destPath, String(resp.data ?? ''), 'utf8');
  } else {
    const resp = await drive.files.get(
      { fileId, alt: 'media', supportsAllDrives: true },
      { responseType: 'text' }
    );
    await fs.writeFile(destPath, String(resp.data ?? ''), 'utf8');
  }

  return destPath;
}

function rowToSheetValues(row) {
  return [
    row.dmy,
    ...SERIES_META.map((s) =>
      typeof row[s.key] === 'number' && Number.isFinite(row[s.key])
        ? row[s.key]
        : ''
    ),
  ];
}

function quoteSheetName(title) {
  return `'${String(title).replace(/'/g, "''")}'`;
}

async function resolveTargetSheetTitle(sheets, spreadsheetId) {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'sheets.properties.title',
  });
  const titles = (meta.data?.sheets || [])
    .map((s) => s.properties?.title)
    .filter(Boolean);
  return (
    titles.find((t) => t === 'Index Values') ||
    titles.find((t) => t.toLowerCase().includes('index')) ||
    titles[0] ||
    'Index Values'
  );
}

export async function uploadToDrive(
  srcPath = DEFAULT_CSV_PATH,
  fileId = DRIVE_FILE_ID,
  { newRows = [], updatedRows = [] } = {}
) {
  const { drive, sheets } = await getGoogleClients();

  const meta = await drive.files.get({
    fileId,
    fields: 'id,name,mimeType',
    supportsAllDrives: true,
  });

  const mimeType = meta.data?.mimeType || '';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    const allChanges = [...updatedRows, ...newRows];
    if (allChanges.length === 0) return;

    const sheetTitle = await resolveTargetSheetTitle(sheets, fileId);
    const quotedTitle = quoteSheetName(sheetTitle);

    const colAResp = await sheets.spreadsheets.values.get({
      spreadsheetId: fileId,
      range: `${quotedTitle}!A:A`,
    });
    const colAValues = colAResp.data?.values || [];
    const rowNumberByIso = new Map();
    colAValues.forEach((cells, idx) => {
      const parsed = parseDateValue(cells?.[0]);
      if (parsed) {
        rowNumberByIso.set(parsed.iso, idx + 1);
      }
    });

    const updates = [];
    const appends = [];
    for (const row of allChanges) {
      const existingRowNum = rowNumberByIso.get(row.date);
      const values = rowToSheetValues(row);
      if (existingRowNum) {
        updates.push({
          range: `${quotedTitle}!A${existingRowNum}:G${existingRowNum}`,
          values: [values],
        });
      } else {
        appends.push(values);
      }
    }

    if (updates.length > 0) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: fileId,
        requestBody: {
          valueInputOption: 'USER_ENTERED',
          data: updates,
        },
      });
    }

    if (appends.length > 0) {
      await sheets.spreadsheets.values.append({
        spreadsheetId: fileId,
        range: `${quotedTitle}!A1`,
        valueInputOption: 'USER_ENTERED',
        insertDataOption: 'INSERT_ROWS',
        requestBody: {
          values: appends,
        },
      });
    }
    return;
  }

  await drive.files.update({
    fileId,
    supportsAllDrives: true,
    media: {
      mimeType: 'text/csv',
      body: createReadStream(srcPath),
    },
  });
}

export { GoogleAuthNotConfiguredError };
