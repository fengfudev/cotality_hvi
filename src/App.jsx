import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CloudDownload,
  Database,
  Download,
  Minus,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';

const TIMEFRAMES = [
  { id: '7D', label: '7D', days: 7 },
  { id: '30D', label: '30D', days: 30 },
  { id: '90D', label: '90D', days: 90 },
  { id: '6M', label: '6M', months: 6 },
  { id: '1Y', label: '1Y', years: 1 },
  { id: 'All', label: 'All' },
];

const TABLE_RANGES = [
  { id: 30, label: 'Last 30', count: 30 },
  { id: 90, label: 'Last 90', count: 90 },
  { id: '6M', label: '6M', months: 6 },
  { id: '1Y', label: '1Y', years: 1 },
  { id: 'All', label: 'All' },
];

const DEFAULT_SERIES = [
  { key: 'sydney', label: 'Sydney', region: 'NSW', code: 'SYDD', color: '#2563eb' },
  { key: 'melbourne', label: 'Melbourne', region: 'VIC', code: 'MELD', color: '#7c3aed' },
  { key: 'brisbane', label: 'Brisbane', region: 'QLD', code: 'BRID', color: '#059669' },
  { key: 'adelaide', label: 'Adelaide', region: 'SA', code: 'ADED', color: '#d97706' },
  { key: 'perth', label: 'Perth', region: 'WA', code: 'PERD', color: '#e11d48' },
  { key: 'aus', label: '5-City Aggregate', region: 'AUS', code: 'AUSD', color: '#0f172a' },
];

function subtractTimeframe(latestIso, tf) {
  if (!latestIso || tf.id === 'All') return null;
  const [y, m, d] = latestIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (tf.days) dt.setUTCDate(dt.getUTCDate() - tf.days);
  if (tf.months) dt.setUTCMonth(dt.getUTCMonth() - tf.months);
  if (tf.years) dt.setUTCFullYear(dt.getUTCFullYear() - tf.years);
  return dt.toISOString().slice(0, 10);
}

function formatShortDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-AU', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  });
}

function formatFullDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-AU', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatSigned(val, decimals = 2, suffix = '') {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}${suffix}`;
}

function escapeCsvField(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function App() {
  const [hviData, setHviData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [statusBanner, setStatusBanner] = useState(null);

  const [timeframe, setTimeframe] = useState('90D');
  const [chartYear, setChartYear] = useState('');
  const [mode, setMode] = useState('index'); // 'index' | 'pct'
  const [visibleSeries, setVisibleSeries] = useState({
    sydney: true,
    melbourne: true,
    brisbane: true,
    adelaide: true,
    perth: true,
    aus: true,
  });
  const [tableLimit, setTableLimit] = useState(30);
  const [tableYear, setTableYear] = useState('');

  const fetchHvi = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/hvi');
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to load Cotality HVI data');
      }
      setHviData(json);
    } catch (err) {
      setStatusBanner({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHvi();
  }, [fetchHvi]);

  const handleReloadDrive = async () => {
    setReloading(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/refresh-drive', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to reload from Google Drive');
      }
      setHviData(json);
      setStatusBanner({
        type: 'success',
        text: json.message || 'Reloaded latest CSV from Google Drive.',
      });
    } catch (err) {
      setStatusBanner({ type: 'error', text: err.message });
    } finally {
      setReloading(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setStatusBanner(null);
    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'Failed to sync Cotality HVI data');
      }
      setHviData(json);
      setStatusBanner({
        type: json.sync?.warning ? 'info' : 'success',
        text: json.sync?.message || 'Sync complete.',
      });
    } catch (err) {
      setStatusBanner({ type: 'error', text: err.message });
    } finally {
      setSyncing(false);
    }
  };

  const toggleSeries = (key) => {
    setVisibleSeries((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      const anyVisible = Object.values(next).some(Boolean);
      return anyVisible ? next : prev;
    });
  };

  const showAllSeries = () => {
    setVisibleSeries({
      sydney: true,
      melbourne: true,
      brisbane: true,
      adelaide: true,
      perth: true,
      aus: true,
    });
  };

  const seriesList = hviData?.series || DEFAULT_SERIES;
  const rows = hviData?.rows || [];

  const availableYears = useMemo(() => {
    const years = new Set();
    for (const r of rows) {
      if (r.date && r.date.length >= 4) {
        years.add(r.date.slice(0, 4));
      }
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (!rows.length) return [];
    if (chartYear) {
      const start = `${chartYear}-01-01`;
      const end = `${chartYear}-12-31`;
      return rows.filter((r) => r.date >= start && r.date <= end);
    }
    const tf = TIMEFRAMES.find((t) => t.id === timeframe) || TIMEFRAMES[2];
    const cutoff = subtractTimeframe(rows[rows.length - 1].date, tf);
    if (!cutoff) return rows;
    const subset = rows.filter((r) => r.date >= cutoff);
    return subset.length >= 2 ? subset : rows.slice(-Math.min(rows.length, 7));
  }, [rows, timeframe, chartYear]);

  const chartRangeLabel = chartYear || timeframe;

  const kpis = useMemo(() => {
    if (!rows.length) return [];
    const latest = rows[rows.length - 1];
    const prev = rows.length >= 2 ? rows[rows.length - 2] : null;
    const rangeStart = filteredRows[0] || latest;
    const rangeEnd = filteredRows[filteredRows.length - 1] || latest;

    return seriesList.map((s) => {
      const latestVal = latest[s.key] ?? null;
      const prevVal = prev ? prev[s.key] ?? null : null;
      const startVal = rangeStart[s.key] ?? null;
      const endVal = rangeEnd[s.key] ?? null;

      const dayDiff =
        latestVal !== null && prevVal !== null ? latestVal - prevVal : null;
      const dayPct =
        dayDiff !== null && prevVal ? (dayDiff / prevVal) * 100 : null;
      const rangePct =
        endVal !== null && startVal ? ((endVal - startVal) / startVal) * 100 : null;

      let highVal = null;
      let highDate = null;
      let lowVal = null;
      let lowDate = null;

      for (const row of filteredRows) {
        const val = row[s.key];
        if (typeof val !== 'number' || !Number.isFinite(val)) continue;
        if (highVal === null || val >= highVal) {
          highVal = val;
          highDate = row.date;
        }
        if (lowVal === null || val <= lowVal) {
          lowVal = val;
          lowDate = row.date;
        }
      }

      return {
        ...s,
        latestVal,
        dayDiff,
        dayPct,
        rangePct,
        highVal,
        highDate,
        lowVal,
        lowDate,
      };
    });
  }, [rows, filteredRows, seriesList]);

  const { chartData, yDomain } = useMemo(() => {
    if (!filteredRows.length) {
      return { chartData: [], yDomain: [0, 1] };
    }

    const baseRow = filteredRows[0];
    const data = filteredRows.map((row) => {
      const point = {
        date: row.date,
        dmy: row.dmy,
        shortDate: formatShortDate(row.date),
      };
      for (const s of seriesList) {
        const val = row[s.key];
        if (typeof val !== 'number') {
          point[s.key] = null;
        } else if (mode === 'pct') {
          const base = baseRow[s.key];
          point[s.key] =
            typeof base === 'number' && base !== 0
              ? Number((((val - base) / base) * 100).toFixed(3))
              : null;
        } else {
          point[s.key] = val;
        }
      }
      return point;
    });

    const activeKeys = seriesList
      .filter((s) => visibleSeries[s.key])
      .map((s) => s.key);

    let minVal = Infinity;
    let maxVal = -Infinity;

    for (const point of data) {
      for (const key of activeKeys) {
        const v = point[key];
        if (typeof v === 'number' && Number.isFinite(v)) {
          if (v < minVal) minVal = v;
          if (v > maxVal) maxVal = v;
        }
      }
    }

    if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
      return { chartData: data, yDomain: mode === 'pct' ? [-1, 1] : [0, 100] };
    }

    if (mode === 'pct') {
      minVal = Math.min(0, minVal);
      maxVal = Math.max(0, maxVal);
    }

    const span = maxVal - minVal || (mode === 'pct' ? 1 : 5);
    const pad = span * 0.08;
    const domainMin = Number((minVal - pad).toFixed(2));
    const domainMax = Number((maxVal + pad).toFixed(2));

    return {
      chartData: data,
      yDomain: [domainMin, domainMax],
    };
  }, [filteredRows, seriesList, mode, visibleSeries]);

  const recentRows = useMemo(() => {
    if (!rows.length) return [];
    if (tableYear) {
      const start = `${tableYear}-01-01`;
      const end = `${tableYear}-12-31`;
      return rows.filter((r) => r.date >= start && r.date <= end).reverse();
    }
    const range = TABLE_RANGES.find((r) => r.id === tableLimit) || TABLE_RANGES[0];
    if (range.id === 'All') {
      return [...rows].reverse();
    }
    if (typeof range.count === 'number') {
      return [...rows].reverse().slice(0, range.count);
    }
    const cutoff = subtractTimeframe(rows[rows.length - 1].date, range);
    const subset = cutoff ? rows.filter((r) => r.date >= cutoff) : rows;
    return [...subset].reverse();
  }, [rows, tableLimit, tableYear]);

  const handleDownloadCsv = () => {
    if (!recentRows.length) return;
    const headers = [
      'Date',
      ...seriesList.map((s) => s.headerText || `${s.label} (${s.region})`),
      'AUS 1D',
    ];
    const lines = [headers.map(escapeCsvField).join(',')];

    const orderedRows = [...recentRows].reverse();

    orderedRows.forEach((row, idx) => {
      const prevRow = orderedRows[idx - 1];
      const ausDiff =
        prevRow &&
        typeof row.aus === 'number' &&
        typeof prevRow.aus === 'number'
          ? (row.aus - prevRow.aus).toFixed(2)
          : '';
      const cols = [
        row.dmy,
        ...seriesList.map((s) =>
          typeof row[s.key] === 'number' ? row[s.key].toFixed(2) : ''
        ),
        ausDiff,
      ];
      lines.push(cols.map(escapeCsvField).join(','));
    });

    const csvContent = `${lines.join('\n')}\n`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const rangeTag = tableYear
      ? tableYear
      : typeof tableLimit === 'number'
        ? `last-${tableLimit}`
        : String(tableLimit).toLowerCase();
    const dateTag = recentRows[0]?.date || 'latest';

    const link = document.createElement('a');
    link.href = url;
    link.download = `cotality_hvi_${rangeTag}_${dateTag}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const someHidden = Object.values(visibleSeries).some((v) => !v);

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        {/* Header */}
        <header style={styles.header}>
          <div>
            <div style={styles.titleRow}>
              <div style={styles.logoBadge}>
                <TrendingUp size={20} color="#ffffff" />
              </div>
              <h1 style={styles.title}>Cotality Home Value Index</h1>
            </div>
            <p style={styles.subtitle}>
              Daily Australian Capital Cities &amp; 5-City Aggregate · Synced via Google Drive
            </p>
          </div>

          <div style={styles.headerActions}>
            {hviData?.latestDate && (
              <div style={styles.metaPill}>
                <Calendar size={14} color="#475569" />
                <span>Latest: {formatFullDate(hviData.latestDate)}</span>
              </div>
            )}
            {hviData?.rowCount ? (
              <div style={styles.metaPill}>
                <Database size={14} color="#475569" />
                <span className="tabular-nums">{hviData.rowCount.toLocaleString()} days</span>
              </div>
            ) : null}

            <button
              type="button"
              onClick={handleReloadDrive}
              disabled={reloading || syncing}
              style={{
                ...styles.btnSecondary,
                opacity: reloading || syncing ? 0.65 : 1,
              }}
              title="Export latest Cotality_HVI Google Sheet from Google Drive"
            >
              <RefreshCw
                size={15}
                style={reloading ? styles.spin : undefined}
              />
              <span>{reloading ? 'Reloading...' : 'Reload'}</span>
            </button>

            <button
              type="button"
              onClick={handleSync}
              disabled={syncing || reloading}
              style={{
                ...styles.btnPrimary,
                opacity: syncing || reloading ? 0.65 : 1,
              }}
              title="Scrape latest daily Cotality HVI data and update Google Drive"
            >
              <CloudDownload
                size={15}
                style={syncing ? styles.pulse : undefined}
              />
              <span>{syncing ? 'Syncing...' : 'Sync'}</span>
            </button>
          </div>
        </header>

        {/* Status Banner */}
        {statusBanner && (
          <div
            style={{
              ...styles.banner,
              ...(statusBanner.type === 'error'
                ? styles.bannerError
                : statusBanner.type === 'info'
                  ? styles.bannerInfo
                  : styles.bannerSuccess),
            }}
          >
            <span>{statusBanner.text}</span>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              style={styles.bannerClose}
              aria-label="Dismiss notice"
            >
              ×
            </button>
          </div>
        )}

        {/* Loading State */}
        {loading && !hviData ? (
          <div style={styles.loadingCard}>
            Loading Cotality Home Value Index data...
          </div>
        ) : (
          <>
            {/* 6 KPI Cards */}
            <section style={styles.kpiGrid} aria-label="City KPIs">
              {kpis.map((kpi) => {
                const isActive = visibleSeries[kpi.key];
                const dayPositive = kpi.dayDiff > 0;
                const dayNegative = kpi.dayDiff < 0;
                const rangePositive = kpi.rangePct > 0;
                const rangeNegative = kpi.rangePct < 0;

                return (
                  <button
                    key={kpi.key}
                    type="button"
                    onClick={() => toggleSeries(kpi.key)}
                    style={{
                      ...styles.kpiCard,
                      opacity: isActive ? 1 : 0.48,
                      borderColor: isActive ? '#e2e8f0' : '#cbd5e1',
                      boxShadow: isActive
                        ? '0 1px 3px rgba(15, 23, 42, 0.06)'
                        : 'none',
                    }}
                    title={`Click to ${isActive ? 'hide' : 'show'} ${kpi.label} on chart`}
                  >
                    <div style={styles.kpiTop}>
                      <div style={styles.kpiTitleGroup}>
                        <span
                          style={{
                            ...styles.colorDot,
                            backgroundColor: kpi.color,
                          }}
                        />
                        <span style={styles.kpiCity}>{kpi.label}</span>
                      </div>
                      <span style={styles.regionBadge}>{kpi.region}</span>
                    </div>

                    <div style={styles.kpiValue} className="tabular-nums">
                      {kpi.latestVal !== null ? kpi.latestVal.toFixed(2) : '—'}
                    </div>

                    <div style={styles.kpiMetrics}>
                      <div style={styles.metricRow}>
                        <span style={styles.metricLabel}>1D</span>
                        <span
                          className="tabular-nums"
                          style={{
                            ...styles.metricValue,
                            color: dayPositive
                              ? '#059669'
                              : dayNegative
                                ? '#e11d48'
                                : '#64748b',
                          }}
                        >
                          {dayPositive ? (
                            <ArrowUpRight size={13} />
                          ) : dayNegative ? (
                            <ArrowDownRight size={13} />
                          ) : (
                            <Minus size={13} />
                          )}
                          {formatSigned(kpi.dayDiff, 2)} ({formatSigned(kpi.dayPct, 2, '%')})
                        </span>
                      </div>

                      <div style={styles.metricRow}>
                        <span style={styles.metricLabel}>{chartRangeLabel}</span>
                        <span
                          className="tabular-nums"
                          style={{
                            ...styles.metricValue,
                            color: rangePositive
                              ? '#059669'
                              : rangeNegative
                                ? '#e11d48'
                                : '#64748b',
                          }}
                        >
                          {formatSigned(kpi.rangePct, 2, '%')}
                        </span>
                      </div>

                      <div
                        style={styles.extremaGroup}
                        title={`Highest and lowest in ${chartRangeLabel} range`}
                      >
                        <div style={styles.metricRow}>
                          <span style={styles.metricLabel}>High</span>
                          <span className="tabular-nums" style={styles.extremaValue}>
                            {kpi.highVal !== null ? (
                              <>
                                <span style={styles.extremaNum}>{kpi.highVal.toFixed(2)}</span>
                                <span style={styles.extremaDate}>
                                  {formatShortDate(kpi.highDate)}
                                </span>
                              </>
                            ) : (
                              '—'
                            )}
                          </span>
                        </div>

                        <div style={styles.metricRow}>
                          <span style={styles.metricLabel}>Low</span>
                          <span className="tabular-nums" style={styles.extremaValue}>
                            {kpi.lowVal !== null ? (
                              <>
                                <span style={styles.extremaNum}>{kpi.lowVal.toFixed(2)}</span>
                                <span style={styles.extremaDate}>
                                  {formatShortDate(kpi.lowDate)}
                                </span>
                              </>
                            ) : (
                              '—'
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </section>

            {/* Main Trend Chart */}
            <section style={styles.chartCard}>
              <div style={styles.chartHeader}>
                <div>
                  <h2 style={styles.sectionTitle}>
                    {mode === 'pct'
                      ? `Cumulative % Change (${chartRangeLabel} Rebased)`
                      : `Daily Index Value (${chartRangeLabel})`}
                  </h2>
                  <p style={styles.sectionSub}>
                    {filteredRows[0] && filteredRows[filteredRows.length - 1]
                      ? `${formatFullDate(filteredRows[0].date)} — ${formatFullDate(
                          filteredRows[filteredRows.length - 1].date
                        )}`
                      : 'No data'}
                  </p>
                </div>

                <div style={styles.chartControls}>
                  {/* Mode Toggle */}
                  <div style={styles.segmented} role="group" aria-label="Chart value mode">
                    <button
                      type="button"
                      onClick={() => setMode('index')}
                      style={{
                        ...styles.segmentBtn,
                        ...(mode === 'index' ? styles.segmentBtnActive : {}),
                      }}
                    >
                      Index Value
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('pct')}
                      style={{
                        ...styles.segmentBtn,
                        ...(mode === 'pct' ? styles.segmentBtnActive : {}),
                      }}
                    >
                      % Change
                    </button>
                  </div>

                  {/* Timeframes */}
                  <div style={styles.segmented} role="group" aria-label="Timeframe">
                    {TIMEFRAMES.map((tf) => (
                      <button
                        key={tf.id}
                        type="button"
                        onClick={() => {
                          setChartYear('');
                          setTimeframe(tf.id);
                        }}
                        style={{
                          ...styles.segmentBtn,
                          ...(!chartYear && timeframe === tf.id
                            ? styles.segmentBtnActive
                            : {}),
                        }}
                      >
                        {tf.label}
                      </button>
                    ))}
                  </div>

                  {/* Year Selector */}
                  <select
                    aria-label="Select year for Daily Index Value"
                    value={chartYear}
                    onChange={(e) => setChartYear(e.target.value)}
                    style={{
                      ...styles.yearSelect,
                      ...(chartYear ? styles.yearSelectActive : {}),
                    }}
                  >
                    <option value="">Select Year</option>
                    {availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr} (from 01 Jan)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Clickable Series Toggles */}
              <div style={styles.legendRow}>
                {seriesList.map((s) => {
                  const active = visibleSeries[s.key];
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => toggleSeries(s.key)}
                      style={{
                        ...styles.legendPill,
                        borderColor: active ? s.color : '#e2e8f0',
                        backgroundColor: active ? '#ffffff' : '#f8fafc',
                        color: active ? '#0f172a' : '#94a3b8',
                      }}
                    >
                      <span
                        style={{
                          ...styles.colorDot,
                          backgroundColor: active ? s.color : '#cbd5e1',
                        }}
                      />
                      <span>{s.label}</span>
                      <span style={styles.legendRegion}>{s.region}</span>
                    </button>
                  );
                })}
                {someHidden && (
                  <button
                    type="button"
                    onClick={showAllSeries}
                    style={styles.resetPill}
                  >
                    Show all
                  </button>
                )}
              </div>

              <div style={styles.chartWrapper}>
                <ResponsiveContainer width="100%" height={400}>
                  <LineChart
                    data={chartData}
                    margin={{ top: 12, right: 20, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis
                      dataKey="shortDate"
                      tick={{ fontSize: 12, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={{ stroke: '#cbd5e1' }}
                      minTickGap={28}
                    />
                    <YAxis
                      domain={yDomain}
                      tick={{ fontSize: 12, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      width={64}
                      tickFormatter={(val) =>
                        mode === 'pct'
                          ? `${val > 0 ? '+' : ''}${Number(val).toFixed(1)}%`
                          : Number(val).toFixed(1)
                      }
                    />
                    {mode === 'pct' && (
                      <ReferenceLine
                        y={0}
                        stroke="#64748b"
                        strokeDasharray="4 4"
                        strokeWidth={1.5}
                      />
                    )}
                    <Tooltip
                      content={
                        <CustomTooltip mode={mode} seriesList={seriesList} />
                      }
                    />
                    {seriesList.map((s) =>
                      visibleSeries[s.key] ? (
                        <Line
                          key={s.key}
                          type="monotone"
                          dataKey={s.key}
                          name={`${s.label} (${s.region})`}
                          stroke={s.color}
                          strokeWidth={s.key === 'aus' ? 2.6 : 2}
                          dot={false}
                          activeDot={{ r: 4, strokeWidth: 0 }}
                          isAnimationActive={false}
                          connectNulls
                        />
                      ) : null
                    )}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Recent Daily Readings Table */}
            <section style={styles.tableCard}>
              <div style={styles.tableHeader}>
                <div>
                  <h2 style={styles.sectionTitle}>Recent Daily Readings</h2>
                  <p style={styles.sectionSub}>
                    {tableYear
                      ? `Daily index levels for ${tableYear} from Cotality_HVI.csv (${recentRows.length} days, newest first)`
                      : 'Daily index levels from Cotality_HVI.csv (newest first)'}
                  </p>
                </div>
                <div style={styles.tableControls}>
                  <div style={styles.segmented} role="group" aria-label="Daily readings range">
                    {TABLE_RANGES.map((range) => (
                      <button
                        key={String(range.id)}
                        type="button"
                        onClick={() => {
                          setTableYear('');
                          setTableLimit(range.id);
                        }}
                        style={{
                          ...styles.segmentBtn,
                          ...(!tableYear && tableLimit === range.id
                            ? styles.segmentBtnActive
                            : {}),
                        }}
                      >
                        {range.id === 'All' ? `All (${rows.length})` : range.label}
                      </button>
                    ))}
                  </div>
                  <select
                    aria-label="Select year for Recent Daily Readings"
                    value={tableYear}
                    onChange={(e) => setTableYear(e.target.value)}
                    style={{
                      ...styles.yearSelect,
                      ...(tableYear ? styles.yearSelectActive : {}),
                    }}
                  >
                    <option value="">Select Year</option>
                    {availableYears.map((yr) => (
                      <option key={yr} value={yr}>
                        {yr} (from 01 Jan)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    disabled={!recentRows.length}
                    style={{
                      ...styles.btnSecondary,
                      padding: '6px 11px',
                      fontSize: 12.5,
                      opacity: recentRows.length ? 1 : 0.6,
                    }}
                    title="Download the currently displayed readings as CSV"
                  >
                    <Download size={14} />
                    <span>Download CSV</span>
                  </button>
                </div>
              </div>

              <div style={styles.tableScroll}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <th style={{ ...styles.th, textAlign: 'left' }}>Date</th>
                      {seriesList.map((s) => (
                        <th key={s.key} style={styles.th}>
                          <span style={styles.thLabel}>
                            <span
                              style={{
                                ...styles.colorDot,
                                backgroundColor: s.color,
                              }}
                            />
                            {s.label} ({s.region})
                          </span>
                        </th>
                      ))}
                      <th style={styles.th}>AUS 1D</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentRows.map((row, idx) => {
                      const prevRow = recentRows[idx + 1];
                      const ausDiff =
                        prevRow &&
                        typeof row.aus === 'number' &&
                        typeof prevRow.aus === 'number'
                          ? row.aus - prevRow.aus
                          : null;

                      return (
                        <tr key={row.date} style={styles.tr}>
                          <td style={{ ...styles.td, textAlign: 'left', fontWeight: 500 }}>
                            {row.dmy}
                          </td>
                          {seriesList.map((s) => (
                            <td key={s.key} style={styles.td} className="tabular-nums">
                              {typeof row[s.key] === 'number'
                                ? row[s.key].toFixed(2)
                                : '—'}
                            </td>
                          ))}
                          <td
                            style={{
                              ...styles.td,
                              color:
                                ausDiff > 0
                                  ? '#059669'
                                  : ausDiff < 0
                                    ? '#e11d48'
                                    : '#64748b',
                              fontWeight: 500,
                            }}
                            className="tabular-nums"
                          >
                            {ausDiff !== null ? formatSigned(ausDiff, 2) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function CustomTooltip({ active, payload, mode, seriesList }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  const byKey = new Map(payload.map((p) => [p.dataKey, p]));
  const ordered = seriesList
    .filter((s) => byKey.has(s.key))
    .map((s) => ({ ...s, value: byKey.get(s.key).value }))
    .sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));

  return (
    <div style={styles.tooltip}>
      <div style={styles.tooltipDate}>{formatFullDate(row?.date)}</div>
      <div style={styles.tooltipList}>
        {ordered.map((item) => (
          <div key={item.key} style={styles.tooltipRow}>
            <span style={styles.tooltipLabel}>
              <span
                style={{
                  ...styles.colorDot,
                  backgroundColor: item.color,
                }}
              />
              {item.label} ({item.region})
            </span>
            <span style={styles.tooltipVal} className="tabular-nums">
              {typeof item.value === 'number'
                ? mode === 'pct'
                  ? formatSigned(item.value, 2, '%')
                  : item.value.toFixed(2)
                : '—'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    backgroundColor: '#f8fafc',
    padding: '24px 20px 48px',
  },
  container: {
    maxWidth: 1360,
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 20,
  },
  header: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 16,
  },
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  logoBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    background: 'linear-gradient(135deg, #0f172a 0%, #2563eb 100%)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxShadow: '0 2px 6px rgba(37, 99, 235, 0.25)',
  },
  title: {
    margin: 0,
    fontSize: 24,
    fontWeight: 700,
    letterSpacing: '-0.02em',
    color: '#0f172a',
  },
  subtitle: {
    margin: '4px 0 0 50px',
    fontSize: 13,
    color: '#64748b',
  },
  headerActions: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  metaPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 12px',
    borderRadius: 999,
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    fontSize: 12.5,
    color: '#334155',
    fontWeight: 500,
  },
  btnSecondary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    padding: '8px 14px',
    borderRadius: 9,
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    color: '#0f172a',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  btnPrimary: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    padding: '8px 15px',
    borderRadius: 9,
    border: '1px solid #1d4ed8',
    backgroundColor: '#2563eb',
    color: '#ffffff',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  banner: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '10px 14px',
    borderRadius: 10,
    fontSize: 13.5,
    fontWeight: 500,
  },
  bannerSuccess: {
    backgroundColor: '#ecfdf5',
    border: '1px solid #a7f3d0',
    color: '#065f46',
  },
  bannerInfo: {
    backgroundColor: '#eff6ff',
    border: '1px solid #bfdbfe',
    color: '#1e40af',
  },
  bannerError: {
    backgroundColor: '#fff1f2',
    border: '1px solid #fecdd3',
    color: '#9f1239',
  },
  bannerClose: {
    border: 'none',
    background: 'transparent',
    fontSize: 18,
    lineHeight: 1,
    cursor: 'pointer',
    color: 'inherit',
  },
  loadingCard: {
    padding: 48,
    textAlign: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 14,
    border: '1px solid #e2e8f0',
    color: '#64748b',
    fontSize: 14,
  },
  kpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))',
    gap: 14,
  },
  kpiCard: {
    textAlign: 'left',
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: 12,
    padding: '14px 16px',
    cursor: 'pointer',
    transition: 'opacity 150ms ease, border-color 150ms ease',
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  kpiTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  kpiTitleGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  colorDot: {
    width: 9,
    height: 9,
    borderRadius: '50%',
    display: 'inline-block',
    flexShrink: 0,
  },
  kpiCity: {
    fontSize: 13.5,
    fontWeight: 600,
    color: '#0f172a',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  regionBadge: {
    fontSize: 11,
    fontWeight: 700,
    color: '#475569',
    backgroundColor: '#f1f5f9',
    padding: '2px 7px',
    borderRadius: 6,
    letterSpacing: '0.03em',
  },
  kpiValue: {
    fontSize: 26,
    fontWeight: 700,
    letterSpacing: '-0.02em',
    color: '#0f172a',
  },
  kpiMetrics: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    borderTop: '1px solid #f1f5f9',
    paddingTop: 8,
  },
  metricRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    fontSize: 12,
  },
  metricLabel: {
    color: '#64748b',
    fontWeight: 500,
  },
  metricValue: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 2,
    fontWeight: 600,
  },
  extremaGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    marginTop: 4,
    paddingTop: 6,
    borderTop: '1px dashed #e2e8f0',
  },
  extremaValue: {
    display: 'inline-flex',
    alignItems: 'baseline',
    gap: 5,
  },
  extremaNum: {
    fontWeight: 600,
    color: '#0f172a',
  },
  extremaDate: {
    fontSize: 11,
    color: '#64748b',
    fontWeight: 500,
  },
  chartCard: {
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: 14,
    padding: 20,
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
  },
  chartHeader: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 14,
    marginBottom: 14,
  },
  sectionTitle: {
    margin: 0,
    fontSize: 16.5,
    fontWeight: 700,
    color: '#0f172a',
  },
  sectionSub: {
    margin: '3px 0 0',
    fontSize: 12.5,
    color: '#64748b',
  },
  chartControls: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 10,
  },
  segmented: {
    display: 'inline-flex',
    backgroundColor: '#f1f5f9',
    padding: 3,
    borderRadius: 9,
    gap: 2,
  },
  segmentBtn: {
    border: 'none',
    background: 'transparent',
    padding: '5px 10px',
    borderRadius: 7,
    fontSize: 12.5,
    fontWeight: 600,
    color: '#475569',
    cursor: 'pointer',
  },
  segmentBtnActive: {
    backgroundColor: '#ffffff',
    color: '#0f172a',
    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.08)',
  },
  yearSelect: {
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    color: '#334155',
    padding: '5px 10px',
    borderRadius: 9,
    fontSize: 12.5,
    fontWeight: 600,
    cursor: 'pointer',
    outline: 'none',
  },
  yearSelectActive: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
    color: '#1d4ed8',
  },
  legendRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  legendPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    padding: '5px 11px',
    borderRadius: 999,
    border: '1px solid #e2e8f0',
    fontSize: 12.5,
    fontWeight: 600,
    cursor: 'pointer',
  },
  legendRegion: {
    fontSize: 11,
    color: '#64748b',
    fontWeight: 500,
  },
  resetPill: {
    border: '1px dashed #94a3b8',
    background: 'transparent',
    padding: '5px 10px',
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 600,
    color: '#475569',
    cursor: 'pointer',
  },
  chartWrapper: {
    width: '100%',
    height: 400,
  },
  tooltip: {
    backgroundColor: 'rgba(255, 255, 255, 0.97)',
    border: '1px solid #cbd5e1',
    borderRadius: 10,
    padding: '10px 12px',
    boxShadow: '0 10px 25px rgba(15, 23, 42, 0.12)',
    minWidth: 220,
  },
  tooltipDate: {
    fontSize: 12,
    fontWeight: 700,
    color: '#0f172a',
    marginBottom: 8,
    paddingBottom: 6,
    borderBottom: '1px solid #f1f5f9',
  },
  tooltipList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
  },
  tooltipRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 16,
    fontSize: 12.5,
  },
  tooltipLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    color: '#334155',
  },
  tooltipVal: {
    fontWeight: 700,
    color: '#0f172a',
  },
  tableCard: {
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: 14,
    padding: 20,
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.05)',
  },
  tableHeader: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  tableControls: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  tableScroll: {
    overflowX: 'auto',
    maxHeight: 420,
    overflowY: 'auto',
    border: '1px solid #e2e8f0',
    borderRadius: 10,
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 13,
  },
  th: {
    position: 'sticky',
    top: 0,
    backgroundColor: '#f8fafc',
    borderBottom: '1px solid #e2e8f0',
    padding: '10px 12px',
    textAlign: 'right',
    fontWeight: 600,
    color: '#475569',
    whiteSpace: 'nowrap',
  },
  thLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
  },
  tr: {
    borderBottom: '1px solid #f1f5f9',
  },
  td: {
    padding: '9px 12px',
    textAlign: 'right',
    color: '#0f172a',
    whiteSpace: 'nowrap',
  },
  spin: {
    animation: 'spin 1s linear infinite',
  },
  pulse: {
    opacity: 0.8,
  },
};
