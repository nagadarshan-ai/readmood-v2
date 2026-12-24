/**
 * Small, dependency-free chart pieces for the admin dashboard: stat card, line
 * chart, bar list, and a table view for each chart. Suppressed numbers
 * (groups under the server's MIN_GROUP_SIZE, 10 in production) arrive as null
 * and render as a muted "<10" pill. Formatting only: no number is computed here.
 */
import React, { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Info } from 'lucide-react';
import type { Cell } from '../../shared/analytics/events.ts';
import type { Metric } from '../../shared/analytics/dashboard.ts';
import { formatCount } from '../../shared/format.ts';

/** Sentinel for a suppressed cell; rendered as "<n" with n from MinGroupContext. */
export const SMALL = '<10';
export const DASH = '—';
export const ACCENT = '#B8472C';
export const NOT_ENOUGH = 'Not enough data yet';

/** The server's small-group threshold (DashboardData.minGroupSize). */
export const MinGroupContext = createContext(10);

/** True while the rollup has produced nothing yet: every number shows "—". */
export const NoDataContext = createContext(false);

export function fmtCell(c: Cell | null | undefined | 'pending', kind: 'count' | 'rate' = 'count'): string {
  if (c === 'pending') return 'Not yet';
  if (!c) return DASH;
  if (c.suppressed) return SMALL;
  if (c.value === null) return DASH;
  return kind === 'rate' ? `${(c.value * 100).toFixed(c.value < 0.1 ? 1 : 0)}%` : formatCount(c.value);
}

/** null when there is nothing to compare with: the card then shows no comparison line at all. */
export function fmtChange(m: Metric): { text: string; tone: 'up' | 'down' | 'flat' } | null {
  if (m.change === null) return null;
  const v = m.change;
  const tone = Math.abs(v) < 0.0005 ? 'flat' : v > 0 ? 'up' : 'down';
  const abs = Math.abs(v);
  const sign = tone === 'flat' ? '±' : '';
  return { text: m.kind === 'rate' ? `${sign}${(abs * 100).toFixed(1)} pts` : `${sign}${(abs * 100).toFixed(abs < 0.1 ? 1 : 0)}%`, tone };
}

/** "<10" as a muted pill with the privacy explanation; "—" muted; anything else as-is. */
export const Num: React.FC<{ v: React.ReactNode }> = ({ v }) => {
  const noData = useContext(NoDataContext);
  if (noData && (typeof v === 'string' || typeof v === 'number')) return <span className="rm-dash">{DASH}</span>;
  if (v === SMALL) return <Hidden />;
  if (v === DASH) return <span className="rm-dash">{DASH}</span>;
  return <>{v}</>;
};

const Hidden: React.FC = () => {
  const id = useId();
  const min = useContext(MinGroupContext);
  return (
    <span className="rm-tip">
      <button type="button" className="rm-pill-hidden" aria-describedby={id}>
        &lt;{min}
      </button>
      <span role="tooltip" id={id} className="rm-tip-body">
        Hidden to protect privacy (fewer than {min} readers)
      </span>
    </span>
  );
};

// ---------------------------------------------------------------------------

export const InfoTip: React.FC<{ text: string; label?: string }> = ({ text, label = 'What this means' }) => {
  const id = useId();
  return (
    <span className="rm-tip">
      <button type="button" className="rm-tip-btn" aria-describedby={id} aria-label={label}>
        <Info size={15} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <span role="tooltip" id={id} className="rm-tip-body">
        {text}
      </span>
    </span>
  );
};

export const StatTile: React.FC<{ label: string; help: string; metric: Metric; periodLabel: string; big?: boolean; children?: React.ReactNode }> = ({
  label,
  help,
  metric,
  periodLabel,
  big,
  children,
}) => {
  const noData = useContext(NoDataContext);
  const change = fmtChange(metric);
  const Arrow = change?.tone === 'up' ? ArrowUp : change?.tone === 'down' ? ArrowDown : null;
  return (
    <div className={`rm-stat${big ? ' rm-stat-big' : ''}`}>
      <div className="rm-stat-main">
        <div className="rm-stat-label">
          <span>{label}</span>
          <InfoTip text={help} />
        </div>
        <div className="rm-stat-value">
          <Num v={fmtCell(metric.value, metric.kind)} />
        </div>
        {!noData && change && (
          <div className={`rm-stat-change rm-${change.tone}`}>
            {Arrow && <Arrow size={14} strokeWidth={2.25} aria-hidden="true" />}
            <span className="rm-sr">{change.tone === 'up' ? 'Up ' : change.tone === 'down' ? 'Down ' : ''}</span>
            <span>{change.text}</span>
            <span className="rm-muted"> vs previous {periodLabel}</span>
          </div>
        )}
      </div>
      {children && <div className="rm-stat-extra">{children}</div>}
    </div>
  );
};

/** Wraps a chart with a Chart / Table toggle, so every chart has a text equivalent. */
export const ChartFrame: React.FC<{
  title: string;
  help: string;
  table: { head: string[]; rows: (string | number)[][] };
  children: React.ReactNode;
  plain?: boolean;
  /** Nothing to draw: a short message replaces the chart and its Chart / Table toggle. */
  empty?: boolean;
}> = ({ title, help, table, children, plain, empty }) => {
  const noData = useContext(NoDataContext) || Boolean(empty);
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className={plain ? 'rm-chart rm-chart-plain' : 'rm-chart'}>
      <figcaption className="rm-chart-head">
        <span className="rm-chart-title">
          {title} <InfoTip text={help} />
        </span>
        {!noData && (
          <div className="rm-toggle" role="group" aria-label={`${title}: view as`}>
            <button type="button" aria-pressed={!asTable} onClick={() => setAsTable(false)}>
              Chart
            </button>
            <button type="button" aria-pressed={asTable} onClick={() => setAsTable(true)}>
              Table
            </button>
          </div>
        )}
      </figcaption>
      {noData ? <p className="rm-empty-line">{NOT_ENOUGH}</p> : asTable ? <DataTable head={table.head} rows={table.rows} caption={title} /> : children}
    </figure>
  );
};

export const DataTable: React.FC<{
  head: string[];
  rows: React.ReactNode[][];
  caption?: string;
  zebra?: boolean;
  pageSize?: number;
  /** Narrow columns and wrapping headings, for a table in half a row. */
  compact?: boolean;
  /** Keeps each cell on one line; scrolls sideways where it doesn't fit. */
  wide?: boolean;
  /** Shown instead of the table when there are no rows. */
  empty?: string;
}> = ({ head, rows, caption, zebra, pageSize, compact, wide, empty = NOT_ENOUGH }) => {
  const noData = useContext(NoDataContext);
  const [page, setPage] = useState(0);
  const pages = pageSize ? Math.max(1, Math.ceil(rows.length / pageSize)) : 1;
  const current = Math.min(page, pages - 1);
  const shown = pageSize ? rows.slice(current * pageSize, (current + 1) * pageSize) : rows;
  const isEmpty = rows.length === 0 || noData;
  const { ref, scrolls, atEnd } = useSideScroll<HTMLDivElement>(isEmpty);
  if (isEmpty) return <p className="rm-empty-line">{empty}</p>;
  return (
    <>
      <div className={`rm-table-box${scrolls && !atEnd ? ' is-cut' : ''}`}>
      <div
        className="rm-table-wrap"
        ref={ref}
        {...(scrolls ? { tabIndex: 0, role: 'region', 'aria-label': `${caption || head[0]} table, scrolls sideways` } : {})}
      >
        <table className={`rm-table${zebra ? ' rm-zebra' : ''}${compact ? ' rm-table-compact' : ''}${wide ? ' rm-table-wide' : ''}`}>
          {caption && <caption className="rm-sr">{caption}</caption>}
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => (
                  <td key={j}>
                    <Num v={v} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </div>
      {scrolls && (
        <p className="rm-scroll-hint" aria-hidden="true">
          ← Scroll sideways to see more →
        </p>
      )}
      {pageSize && pages > 1 && (
        <nav className="rm-pager" aria-label={`${caption || 'Table'} pages`}>
          <button type="button" className="rm-btn rm-btn-quiet" disabled={current === 0} onClick={() => setPage(current - 1)}>
            Previous
          </button>
          <span className="rm-muted" aria-live="polite">
            Page {current + 1} of {pages}
          </span>
          <button type="button" className="rm-btn rm-btn-quiet" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            Next
          </button>
        </nav>
      )}
    </>
  );
};

/** Whether an element scrolls sideways, and whether it has reached the right end. */
function useSideScroll<T extends HTMLElement>(remount: unknown) {
  const ref = useRef<T>(null);
  const [state, setState] = useState({ scrolls: false, atEnd: true });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const scrolls = el.scrollWidth - el.clientWidth > 1;
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      setState((s) => (s.scrolls === scrolls && s.atEnd === atEnd ? s : { scrolls, atEnd }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [remount]);
  return { ref, ...state };
}

// ---------------------------------------------------------------------------

/** Nothing above zero to draw (no data, or every group hidden). */
export const nothingToDraw = (rows: { value: number | null }[]) => !rows.some((r) => (r.value ?? 0) > 0);

export interface LinePoint {
  label: string;
  value: number | null;
  display: string;
}

const H = 200;
const PAD = { top: 26, right: 16, bottom: 26, left: 44 };

function niceMax(v: number): number {
  if (v <= 0) return 10;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v)!;
}

/** Single-series line. Gaps for suppressed points; labels on the last and highest points; hover crosshair. */
export const LineChart: React.FC<{ points: LinePoint[]; ariaLabel: string; yLabel: string; color?: string; rate?: boolean }> = ({
  points,
  ariaLabel,
  yLabel,
  color = ACCENT,
  rate,
}) => {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  // Draw at the real width so text stays readable on phones (no scaling of a fixed canvas).
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(260, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { max, x, y, segments, labelled } = useMemo(() => {
    const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
    const max = rate ? 1 : niceMax(Math.max(0, ...vals));
    const iw = W - PAD.left - PAD.right;
    const ih = H - PAD.top - PAD.bottom;
    const x = (i: number) => PAD.left + (points.length <= 1 ? iw / 2 : (i / (points.length - 1)) * iw);
    const y = (v: number) => PAD.top + ih - (v / max) * ih;
    const segments: string[] = [];
    let cur = '';
    points.forEach((p, i) => {
      if (p.value === null) {
        if (cur) segments.push(cur);
        cur = '';
      } else cur += `${cur ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
    });
    if (cur) segments.push(cur);
    let lastIdx = -1;
    let maxIdx = -1;
    points.forEach((p, i) => {
      if (p.value === null) return;
      lastIdx = i;
      if (maxIdx === -1 || p.value > (points[maxIdx].value as number)) maxIdx = i;
    });
    const labelled = new Set([lastIdx, maxIdx].filter((i) => i >= 0));
    return { max, x, y, segments, labelled };
  }, [points, rate, W]);

  const pick = (clientX: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || points.length === 0) return;
    const px = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    points.forEach((_, i) => {
      if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    });
    setHover(best);
  };

  // Counts are whole numbers: no "0.5" tick on a chart that only reaches 1.
  const ticks = rate || Number.isInteger(max / 2) ? [0, max / 2, max] : [0, max];
  const tickText = (v: number) => (rate ? `${Math.round(v * 100)}%` : v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : String(Math.round(v)));
  const step = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(W / 90))));
  const shortDate = (s: string) => {
    const d = new Date(`${s}T00:00:00`);
    return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  };

  return (
    <div className="rm-line" ref={boxRef}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={ariaLabel}
        onPointerMove={(e) => pick(e.clientX)}
        onPointerDown={(e) => pick(e.clientX)}
        onPointerLeave={() => setHover(null)}
      >
        <text x={PAD.left - 8} y={11} textAnchor="start" className="rm-axis rm-axis-title">
          {yLabel}
        </text>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="rm-grid" />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" className="rm-axis">
              {tickText(t)}
            </text>
          </g>
        ))}
        {points.map((p, i) =>
          (i % step === 0 && points.length - 1 - i >= step) || i === points.length - 1 ? (
            <text key={p.label} x={x(i)} y={H - 6} textAnchor={i === points.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'} className="rm-axis">
              {shortDate(p.label)}
            </text>
          ) : null
        )}
        {segments.map((d) => (
          <path key={d} d={d} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} className="rm-crosshair" />}
        {points.map((p, i) =>
          p.value !== null && (labelled.has(i) || hover === i) ? (
            <g key={`m${i}`}>
              <circle cx={x(i)} cy={y(p.value)} r={4.5} fill={color} stroke="var(--rm-card)" strokeWidth={2} />
              {labelled.has(i) && hover === null && (
                <text x={x(i)} y={y(p.value) - 10} textAnchor={i === points.length - 1 ? 'end' : 'middle'} className="rm-datalabel">
                  {p.display}
                </text>
              )}
            </g>
          ) : null
        )}
      </svg>
      {hover !== null && points[hover] && (
        <div className="rm-hovertip" style={{ left: `${Math.min(88, Math.max(12, (x(hover) / W) * 100))}%` }} role="status">
          <strong>{points[hover].display}</strong> <span>{yLabel.toLowerCase()}</span>
          <span className="rm-hovertip-sub">{shortDate(points[hover].label)}</span>
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------

export interface BarRow {
  label: string;
  value: number | null;
  display: string;
}

/**
 * Horizontal bars with the exact value beside each bar. Suppressed rows show
 * the "<10" pill and no bar. `sort` orders largest first (hidden rows last).
 */
export const BarList: React.FC<{ rows: BarRow[]; max?: number; ariaLabel: string; unit: string; sort?: boolean; color?: string }> = ({
  rows,
  max,
  ariaLabel,
  unit,
  sort,
  color = ACCENT,
}) => {
  const ordered = sort ? [...rows].sort((a, b) => (b.value ?? -1) - (a.value ?? -1)) : rows;
  const top = max ?? Math.max(1, ...rows.map((r) => r.value ?? 0));
  return (
    <div className="rm-bars-wrap">
      <div className="rm-bars-unit" aria-hidden="true">
        <span />
        <span>{unit}</span>
      </div>
      <ul className="rm-bars" aria-label={`${ariaLabel} (${unit})`}>
        {ordered.length === 0 && <li className="rm-dash">{DASH}</li>}
        {ordered.map((r) => (
          <li key={r.label} className="rm-bar-row" title={`${r.label}: ${r.display}`}>
            <span className="rm-bar-label">{r.label}</span>
            <span className="rm-bar-track" aria-hidden="true">
              {r.value !== null && <span className="rm-bar-fill" style={{ width: `${Math.max(2, (r.value / top) * 100)}%`, background: color }} />}
            </span>
            <span className="rm-bar-value">
              <Num v={r.display} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** Grey shimmering card shapes shown while numbers load. */
export const Skeleton: React.FC<{ h?: number; w?: string }> = ({ h = 16, w = '100%' }) => <span className="rm-skel" style={{ height: h, width: w }} aria-hidden="true" />;
