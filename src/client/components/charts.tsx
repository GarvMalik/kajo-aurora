import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import type { HourAssessment, HourCategory, KpPoint } from '../../engine/types.ts';
import { formatDay, formatHM } from '../../engine/time.ts';
import { categoryLabel, categoryRankOf, pct } from '../lib/format.ts';

/** Map a category to its CSS colour variable. */
export function categoryColor(c: HourCategory): string {
  if (c === 'too-bright') return 'var(--cat-bright)';
  const r = categoryRankOf(c);
  return r < 0 ? 'var(--c-line-2)' : `var(--cat-${r})`;
}

/** Background for an hour column from the Sun's altitude (day to twilight to night). */
export function skyShade(sunAlt: number): string {
  if (sunAlt > -0.8) return 'var(--viz-day)';
  if (sunAlt > -6) return 'color-mix(in srgb, var(--viz-day) 60%, var(--viz-twilight))';
  if (sunAlt > -12) return 'var(--viz-twilight)';
  if (sunAlt > -18) return 'color-mix(in srgb, var(--viz-twilight) 45%, var(--viz-dark))';
  return 'var(--viz-dark)';
}

function skyKind(sunAlt: number): 'day' | 'civil' | 'nautical' | 'dark' {
  if (sunAlt > -0.8) return 'day';
  if (sunAlt > -6) return 'civil';
  if (sunAlt > -12) return 'nautical';
  return 'dark';
}

/* ------------------------------------------------------------------ Compact night strip */

export function NightStrip({
  hours,
  tz,
  onSelect,
  selected,
  currentTime,
  peakTime,
}: {
  hours: HourAssessment[];
  tz: string;
  onSelect?: (i: number) => void;
  selected?: number;
  currentTime?: string | null;
  peakTime?: string | null;
}) {
  if (hours.length === 0) return null;
  const step = hours.length > 16 ? 2 : 1;
  return (
    <div className="strip-scroll" tabIndex={0} role="group" aria-label="Hourly outlook (scroll sideways on small screens)">
      <ul className="strip" style={{ '--n': hours.length } as CSSProperties} aria-label="Outlook by hour">
        {hours.map((h, i) => {
          const f = h.favourability ?? 0;
          const isStub = h.category === 'too-bright' || h.category === 'unknown';
          const height = isStub ? 6 : Math.max(5, Math.round(Math.sqrt(f) * 56));
          const isPromising = h.category === 'promising' || h.category === 'highly-promising';
          const isNow = !!currentTime && h.time === currentTime;
          const isPeak = !!peakTime && h.time === peakTime;
          const sky = skyKind(h.darkness.sunAltitude);
          const cloudFrac = (h.sky.effectiveCloud ?? 0) / 100;
          const label = `${formatHM(h.time, tz)}${isNow ? ' (now)' : ''}${isPeak ? ' (peak)' : ''}: ${categoryLabel(h.category)}, cloud ${pct(h.sky.effectiveCloud)}, aurora activity ${h.activity.level}`;
          const inner = (
            <>
              <span className="strip__cloud" style={{ opacity: cloudFrac }} aria-hidden="true" />
              {isPeak ? <span className="strip__peak" aria-hidden="true">★</span> : null}
              <span
                className={`strip__bar ${isStub ? 'strip__bar--stub' : ''} ${isPromising ? 'strip__bar--high' : ''}`}
                style={{ height, background: isStub ? undefined : categoryColor(h.category) }}
              />
              <span className={`strip__hour tabular ${isNow ? 'is-now' : ''}`} aria-hidden="true">
                {i % step === 0 || isNow ? formatHM(h.time, tz).slice(0, 2) : ''}
              </span>
            </>
          );
          return (
            <li key={h.time} className="strip__item">
              {onSelect ? (
                <button
                  type="button"
                  className={`strip__col ${selected === i ? 'is-selected' : ''} ${isNow ? 'is-now' : ''}`}
                  data-sky={sky}
                  style={{ background: skyShade(h.darkness.sunAltitude) }}
                  aria-label={label}
                  title={label}
                  aria-pressed={selected === i}
                  onClick={() => onSelect(i)}
                >
                  {inner}
                </button>
              ) : (
                <div
                  className={`strip__col ${isNow ? 'is-now' : ''}`}
                  data-sky={sky}
                  style={{ background: skyShade(h.darkness.sunAltitude) }}
                  aria-label={label}
                  role="img"
                  title={label}
                >
                  {inner}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ Detailed timeline */

interface Row {
  key: string;
  label: string;
  sub?: string;
  height: number;
  topAxis?: string;
  midAxis?: string;
  bottomAxis?: string;
  render: (W: number, H: number, colW: number) => ReactNode;
}

/** Multi-row interactive night timeline sharing one hourly x-axis. */
export function NightTimeline({
  hours,
  tz,
  selected,
  onSelect,
  idBase = 'hour',
  panelId,
}: {
  hours: HourAssessment[];
  tz: string;
  selected: number;
  onSelect: (i: number) => void;
  /** Prefix for tab ids (tabs are `${idBase}-tab-${i}`). */
  idBase?: string;
  /** id of the tabpanel showing the selected hour. */
  panelId?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const [hovered, setHovered] = useState<number | null>(null);
  const n = hours.length;
  if (n === 0) return null;

  // Proportional viewBox keeps SVG <pattern> hatching & dots crisp at 45° with zero stretching.
  const W = Math.max(480, n * 38);
  const colW = W / n;
  const cx = (i: number) => (i + 0.5) * colW;
  const modelIds = [...new Set(hours.flatMap((h) => h.sky.perModel.map((m) => m.id)))];

  const pidCloud = `${uid}-cloud-hatch`;
  const pidDay = `${uid}-sky-day`;
  const pidCivil = `${uid}-sky-civil`;
  const pidNaut = `${uid}-sky-naut`;

  const rows: Row[] = [
    {
      key: 'outlook',
      label: 'Outlook',
      sub: 'Taller bars show better chances',
      height: 68,
      topAxis: 'High',
      bottomAxis: 'Low',
      render: (_W, H) =>
        hours.map((h, i) => {
          const f = h.favourability ?? 0;
          const isStub = h.category === 'too-bright' || h.category === 'unknown';
          const hgt = isStub ? 6 : Math.max(5, Math.sqrt(f) * (H - 8));
          const x = i * colW + colW * 0.16;
          const w = colW * 0.68;
          const y = H - hgt;
          if (isStub) {
            return (
              <rect
                key={i}
                x={x}
                width={w}
                y={y}
                height={hgt}
                rx={2}
                fill="none"
                stroke="var(--cat-bright)"
                strokeWidth={1.4}
                strokeDasharray="3 2"
              />
            );
          }
          const isHigh = h.category === 'promising' || h.category === 'highly-promising';
          return (
            <g key={i}>
              <rect x={x} width={w} y={y} height={hgt} rx={3} fill={categoryColor(h.category)} />
              {isHigh ? <line x1={x + 1} x2={x + w - 1} y1={y + 1} y2={y + 1} stroke="var(--c-text)" strokeWidth={2} /> : null}
            </g>
          );
        }),
    },
    {
      key: 'activity',
      label: 'Aurora activity',
      sub: 'Solid: nowcast, dashed: 3h Kp',
      height: 58,
      topAxis: 'High',
      bottomAxis: 'Quiet',
      render: (w, H) => {
        const pts = hours.map((h, i) => ({ i, v: h.activity.index, kp: h.activity.basis === 'kp-forecast' }));
        const py = (v: number) => H - 5 - (H - 12) * v;
        const seg = (filter: (p: (typeof pts)[number]) => boolean, dashed: boolean) => {
          const d = pts
            .filter((p) => p.v !== null && filter(p))
            .map((p, k) => `${k === 0 ? 'M' : 'L'}${cx(p.i)},${py(p.v as number)}`)
            .join(' ');
          return d ? (
            <path d={d} fill="none" stroke="var(--viz-activity)" strokeWidth={2.2} strokeDasharray={dashed ? '5 4' : undefined} strokeLinecap="round" />
          ) : null;
        };
        const firstKp = pts.findIndex((p) => p.kp);
        return (
          <>
            <line x1={0} x2={w} y1={py(0.5)} y2={py(0.5)} stroke="var(--viz-grid)" strokeDasharray="3 3" strokeWidth={1} />
            {hours.map((h, i) =>
              h.activity.resolutionHours >= 3 && i > 0 && i % 3 === 0 ? (
                <line key={`b${i}`} x1={i * colW} x2={i * colW} y1={0} y2={H} stroke="var(--c-line)" strokeDasharray="3 3" strokeWidth={1} />
              ) : null,
            )}
            {seg((p) => !p.kp || p.i === firstKp, false)}
            {seg((p) => p.kp || p.i === firstKp - 1, true)}
          </>
        );
      },
    },
    {
      key: 'clouds',
      label: 'Cloud cover',
      sub: `${modelIds.length} model${modelIds.length === 1 ? '' : 's'}, stripes show spread`,
      height: 76,
      topAxis: '100% overcast',
      midAxis: '50%',
      bottomAxis: '0% clear',
      render: (w, H) => {
        const py = (pctVal: number) => H - 4 - (H - 8) * (pctVal / 100);
        const band = hours
          .map((h, i) => {
            const vals = h.sky.perModel.map((m) => m.effectiveCloud).filter((v): v is number => v !== null);
            return vals.length ? { i, lo: Math.min(...vals), hi: Math.max(...vals) } : null;
          })
          .filter((b): b is { i: number; lo: number; hi: number } => !!b);
        const area = band.length
          ? `M${band.map((b) => `${cx(b.i)},${py(b.hi)}`).join(' L')} L${[...band].reverse().map((b) => `${cx(b.i)},${py(b.lo)}`).join(' L')} Z`
          : '';
        const mean = gappedPath(
          hours.map((h) => h.sky.effectiveCloud),
          cx,
          py,
        );
        return (
          <>
            <defs>
              <pattern id={pidCloud} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <line x1="0" y1="0" x2="0" y2="8" stroke="var(--viz-cloud)" strokeWidth="2.4" strokeOpacity="0.48" />
              </pattern>
            </defs>
            <line x1={0} x2={w} y1={py(50)} y2={py(50)} stroke="var(--viz-grid)" strokeDasharray="3 3" strokeWidth={1} />
            {area ? <path d={area} fill={`url(#${pidCloud})`} /> : null}
            {modelIds.map((id) => {
              const d = gappedPath(
                hours.map((h) => h.sky.perModel.find((m) => m.id === id)?.effectiveCloud ?? null),
                cx,
                py,
              );
              return d ? (
                <path key={id} d={d} fill="none" stroke="var(--viz-cloud)" strokeWidth={1.1} strokeDasharray="2 3" opacity={0.72} />
              ) : null;
            })}
            {mean ? <path d={mean} fill="none" stroke="var(--c-text)" strokeWidth={2.4} strokeLinecap="round" /> : null}
          </>
        );
      },
    },
    {
      key: 'dark',
      label: 'Darkness & Moon',
      sub: 'Pattern shows sky, dashed line is Moon',
      height: 48,
      topAxis: 'Moon high',
      bottomAxis: 'Horizon',
      render: (_w, H) => {
        const py = (alt: number) => H - 4 - (H - 10) * (Math.max(0, alt) / 70);
        const moonPts = hours.map((h, i) => ({ x: cx(i), y: py(h.darkness.moon.altitude), alt: h.darkness.moon.altitude }));
        const moon = moonPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
        const peakMoon = moonPts.reduce((a, b) => (b.alt > a.alt ? b : a), moonPts[0]!);
        const moonOpacity = Math.max(0.65, 0.5 + 0.5 * (hours[0]?.darkness.moon.illumination ?? 0.5));
        return (
          <>
            <defs>
              <pattern id={pidDay} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--c-text)" strokeWidth="1.4" strokeOpacity="0.28" />
              </pattern>
              <pattern id={pidCivil} width="8" height="6" patternUnits="userSpaceOnUse">
                <line x1="0" y1="3" x2="8" y2="3" stroke="var(--c-text)" strokeWidth="1.1" strokeOpacity="0.24" />
              </pattern>
              <pattern id={pidNaut} width="8" height="8" patternUnits="userSpaceOnUse">
                <circle cx="4" cy="4" r="1" fill="var(--c-text)" fillOpacity="0.22" />
              </pattern>
            </defs>
            {hours.map((h, i) => {
              const kind = skyKind(h.darkness.sunAltitude);
              const pat = kind === 'day' ? pidDay : kind === 'civil' ? pidCivil : kind === 'nautical' ? pidNaut : null;
              return (
                <g key={i}>
                  <rect x={i * colW} width={colW + 0.6} y={0} height={H} fill={skyShade(h.darkness.sunAltitude)} />
                  {pat ? <rect x={i * colW} width={colW + 0.6} y={0} height={H} fill={`url(#${pat})`} /> : null}
                </g>
              );
            })}
            <path d={moon} fill="none" stroke="var(--viz-moon)" strokeWidth={1.9} strokeDasharray="5 3" strokeOpacity={moonOpacity} strokeLinecap="round" />
            {peakMoon && peakMoon.alt > 2 ? <circle cx={peakMoon.x} cy={peakMoon.y} r={3} fill="var(--viz-moon)" fillOpacity={moonOpacity} /> : null}
          </>
        );
      },
    },
  ];

  return (
    <div className="timeline-scroll" tabIndex={0} role="group" aria-label="Night timeline (scroll sideways on small screens)">
      <div className="timeline" style={{ '--n': n } as CSSProperties} onMouseLeave={() => setHovered(null)}>
        {rows.map((r) => (
          <div className="timeline__row" key={r.key}>
            <div className="timeline__label">
              <span>{r.label}</span>
              {r.sub ? <span className="subtle">{r.sub}</span> : null}
            </div>
            <div className="timeline__plot" style={{ height: r.height }}>
              <svg viewBox={`0 0 ${W} ${r.height}`} preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true">
                {r.render(W, r.height, colW)}
              </svg>
              {r.topAxis ? <span className="timeline__axis timeline__axis--top" aria-hidden="true">{r.topAxis}</span> : null}
              {r.midAxis ? <span className="timeline__axis timeline__axis--mid" aria-hidden="true">{r.midAxis}</span> : null}
              {r.bottomAxis ? <span className="timeline__axis timeline__axis--bot" aria-hidden="true">{r.bottomAxis}</span> : null}
              {hovered !== null && hovered !== selected ? (
                <span className="timeline__hover" style={{ left: `${(hovered / n) * 100}%`, width: `${100 / n}%` }} aria-hidden="true" />
              ) : null}
              <span className="timeline__sel" style={{ left: `${(selected / n) * 100}%`, width: `${100 / n}%` }} aria-hidden="true" />
              {/* Pointer shortcut: the whole column height selects that hour. Keyboard and screen-reader users use the hour tabs below. */}
              <div className="timeline__cols" aria-hidden="true">
                {hours.map((h, i) => (
                  <span
                    key={h.time}
                    className="timeline__col"
                    data-selected={i === selected || undefined}
                    title={`${formatHM(h.time, tz)} — ${categoryLabel(h.category)}`}
                    onMouseEnter={() => setHovered(i)}
                    onClick={() => onSelect(i)}
                  />
                ))}
              </div>
            </div>
          </div>
        ))}
        <div className="timeline__row">
          <div className="timeline__label" />
          <div className="legend timeline__sky-legend">
            <span className="legend__item"><span className="legend__swatch legend__swatch--dark" />Dark sky</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--naut" />Nautical twilight</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--civil" />Bright twilight</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--day" />Daylight</span>
            <span className="legend__item">
              <svg width="20" height="8" aria-hidden="true"><line x1="1" x2="19" y1="4" y2="4" stroke="var(--viz-moon)" strokeWidth="2" strokeDasharray="4 2" /></svg>
              Moon height
            </span>
          </div>
        </div>
        <div className="timeline__row">
          <div className="timeline__label">
            <span>Confidence</span>
          </div>
          <ul className="timeline__conf" aria-label="Forecast confidence by hour">
            {hours.map((h) => (
              <li key={h.time} title={`${formatHM(h.time, tz)}: ${h.confidence} confidence`}>
                <ConfidenceGlyph level={h.confidence} label={`${formatHM(h.time, tz)}: ${h.confidence} confidence`} />
              </li>
            ))}
          </ul>
        </div>
        <div className="timeline__row">
          <div className="timeline__label" />
          <div className="timeline__hours" role="tablist" aria-label="Select an hour">
            {hours.map((h, i) => (
              <button
                key={h.time}
                id={`${idBase}-tab-${i}`}
                type="button"
                role="tab"
                aria-selected={i === selected}
                aria-controls={panelId}
                tabIndex={i === selected ? 0 : -1}
                className="timeline__hour tabular"
                onMouseEnter={() => setHovered(i)}
                onClick={() => onSelect(i)}
                onKeyDown={(e) => {
                  const go = (j: number) => {
                    e.preventDefault();
                    onSelect(j);
                    document.getElementById(`${idBase}-tab-${j}`)?.focus();
                  };
                  if (e.key === 'ArrowRight' && i < n - 1) go(i + 1);
                  else if (e.key === 'ArrowLeft' && i > 0) go(i - 1);
                  else if (e.key === 'Home') go(0);
                  else if (e.key === 'End') go(n - 1);
                }}
                aria-label={`${formatHM(h.time, tz)} — ${categoryLabel(h.category)}`}
              >
                {formatHM(h.time, tz).slice(0, 2)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Three-bar confidence glyph: shape (bar count) as well as colour carries the level. */
export function ConfidenceGlyph({ level, label }: { level: string; label: string }) {
  return (
    <span className="confidence" data-level={level} role="img" aria-label={label}>
      <span className="confidence__bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ Kp bars */

export function KpBars({ blocks, tz, now }: { blocks: KpPoint[]; tz: string; now: Date }) {
  const max = 9;
  const shown = blocks.filter((b) => Date.parse(b.time) > now.getTime() - 24 * 3600_000).slice(0, 32);
  return (
    <div className="kp-wrap">
      <div className="kp-guides" aria-hidden="true">
        <span className="kp-guide kp-guide--active" style={{ bottom: `calc(18px + ${(4 / max) * 100}% * 0.72)` }}>
          <span>Kp 4</span>
        </span>
        <span className="kp-guide kp-guide--storm" style={{ bottom: `calc(18px + ${(5 / max) * 100}% * 0.72)` }}>
          <span>Kp 5</span>
        </span>
      </div>
      <div className="kp" role="list" tabIndex={0} aria-label="Planetary Kp index, 3-hour blocks">
        {shown.map((b, i) => {
          const cls = b.kind === 'predicted' ? 'is-predicted' : b.kind === 'estimated' ? 'is-estimated' : '';
          const level = b.kp >= 5 ? 'storm' : b.kp >= 4 ? 'active' : 'quiet';
          const start = Date.parse(b.time);
          const isNow = now.getTime() >= start && now.getTime() < start + 3 * 3600_000;
          const day = formatDay(b.time, tz);
          const newDay = i === 0 || formatDay(shown[i - 1]!.time, tz) !== day;
          const desc = `${day} ${formatHM(b.time, tz)}: Kp ${b.kp.toFixed(1)} (${b.kind}${isNow ? ', now' : ''})`;
          return (
            <div key={b.time} className={`kp__col ${cls} ${isNow ? 'is-now' : ''} ${newDay ? 'is-new-day' : ''}`} role="listitem" aria-label={desc} title={desc}>
              {newDay ? <span className="kp__day">{day.split(' ')[0]}</span> : null}
              {isNow ? <span className="kp__now">now</span> : null}
              <span className="kp__bar" data-level={level} style={{ height: `${Math.max(4, (b.kp / max) * 100)}%` }} />
              <span className="kp__t tabular">{formatHM(b.time, tz).slice(0, 2)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Sparkline */

export function Sparkline({
  values,
  min,
  max,
  zero,
  southwardHint,
  color = 'var(--c-ice)',
  height = 54,
  label,
}: {
  values: (number | null)[];
  min?: number;
  max?: number;
  zero?: boolean;
  /** Label the region below 0 as favourable southward Bz. */
  southwardHint?: boolean;
  color?: string;
  height?: number;
  label: string;
}) {
  const uid = useId().replace(/:/g, '');
  const vs = values.filter((v): v is number => v !== null);
  if (vs.length < 2) return <div className="subtle" style={{ height }}>No data</div>;
  const lo = min ?? Math.min(...vs, zero ? -3 : Infinity);
  const hi = max ?? Math.max(...vs, zero ? 3 : -Infinity);
  const span = hi - lo || 1;
  const n = values.length;
  const W = 240;
  const H = height;
  const px = (i: number) => 4 + (i / (n - 1)) * (W - 8);
  const py = (v: number) => 4 + (1 - (v - lo) / span) * (H - 8);
  const d = gappedPath(values, px, py);
  const zy = py(0);
  const lastIdx = values.length - 1 - [...values].reverse().findIndex((v) => v !== null);
  const lastVal = lastIdx >= 0 ? values[lastIdx] : null;
  const patId = `${uid}-south`;
  return (
    <div className="spark">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={height} role="img" aria-label={label}>
        {zero && southwardHint && zy > 4 && zy < H - 4 ? (
          <>
            <defs>
              <pattern id={patId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                <line x1="0" y1="0" x2="0" y2="6" stroke="var(--c-aurora)" strokeWidth="1.2" strokeOpacity="0.22" />
              </pattern>
            </defs>
            <rect x={0} y={zy} width={W} height={H - zy} fill={`url(#${patId})`} />
          </>
        ) : null}
        {zero && zy > 2 && zy < H - 2 ? (
          <line x1={0} x2={W} y1={zy} y2={zy} stroke="var(--c-line-2)" strokeDasharray="3 3" strokeWidth={1} />
        ) : null}
        <path d={d} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
        {lastVal !== null && lastVal !== undefined ? (
          <circle cx={px(lastIdx)} cy={py(lastVal)} r={3} fill={color} stroke="var(--c-bg-2)" strokeWidth={1.2} />
        ) : null}
      </svg>
      {zero ? (
        <div className="spark__meta subtle tabular" aria-hidden="true">
          <span>−2 h</span>
          {southwardHint ? <span>Below the line is favourable</span> : <span>0</span>}
          <span>now</span>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ Generic hourly line/bar chart */

export interface Series {
  label: string;
  color: string;
  values: (number | null)[];
  kind?: 'line' | 'bar' | 'area';
  dashed?: boolean;
  /** Explicit SVG dash pattern (overrides `dashed`). */
  dash?: string | undefined;
  strokeWidth?: number;
  /** Non-colour fill texture for `area` or `bar` series (stays clear in red/monochrome mode). */
  pattern?: 'hatch' | 'dots';
}

/** SVG path that breaks at null values instead of joining across gaps. */
export function gappedPath(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): string {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${x(i)},${y(v)} `;
    pen = true;
  });
  return d.trim();
}

/** Split values into contiguous non-null segments so filled areas never bridge missing hours. */
function areaSegments(values: (number | null)[], x: (i: number) => number, y: (v: number) => number, baseline: number): string[] {
  const out: string[] = [];
  let run: { i: number; v: number }[] = [];
  const flush = () => {
    if (run.length >= 2) {
      const top = run.map((p, k) => `${k === 0 ? 'M' : 'L'}${x(p.i)},${y(p.v)}`).join(' ');
      out.push(`${top} L${x(run[run.length - 1]!.i)},${baseline} L${x(run[0]!.i)},${baseline} Z`);
    }
    run = [];
  };
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) flush();
    else run.push({ i, v });
  });
  flush();
  return out;
}

/** Compute nice rounded axis bounds and 3–5 non-duplicate tick values (1-2-5 steps). */
export function niceAxis(
  dataMin: number,
  dataMax: number,
  opts: { min?: number; max?: number; minTop?: number; step?: number } = {},
): { lo: number; hi: number; ticks: number[]; decimals: number } {
  const rawLo = opts.min ?? Math.min(0, dataMin);
  const rawHi = opts.max ?? Math.max(dataMax, opts.minTop ?? rawLo + 1);
  if (opts.min !== undefined && opts.max !== undefined) {
    const mid = (opts.min + opts.max) / 2;
    const span = opts.max - opts.min;
    const decimals = span <= 3 && !Number.isInteger(mid) ? 1 : 0;
    return { lo: opts.min, hi: opts.max, ticks: [opts.min, mid, opts.max], decimals };
  }
  const rawSpan = Math.max(0.5, rawHi - rawLo);
  let step = opts.step;
  if (!step) {
    const rough = rawSpan / 2;
    const mag = 10 ** Math.floor(Math.log10(rough));
    const norm = rough / mag;
    const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    step = nice * mag;
    if (opts.minTop && rawHi <= opts.minTop && opts.min === 0) step = opts.minTop / 2;
  }
  const lo = opts.min !== undefined ? opts.min : Math.floor(rawLo / step) * step;
  let hi = opts.max !== undefined ? opts.max : Math.ceil(rawHi / step) * step;
  if (opts.minTop !== undefined && hi < opts.minTop) hi = opts.minTop;
  if (hi <= lo) hi = lo + step * 2;
  const count = Math.round((hi - lo) / step);
  // Keep 3–4 readable ticks without crowding.
  const tickStep = count > 4 ? step * Math.ceil(count / 3) : step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + tickStep * 0.001; v += tickStep) {
    const clean = Math.round(v * 1000) / 1000;
    ticks.push(Object.is(clean, -0) ? 0 : clean);
  }
  if (ticks[ticks.length - 1] !== hi && Math.abs(ticks[ticks.length - 1]! - hi) > tickStep * 0.25) {
    hi = ticks[ticks.length - 1]! + tickStep;
    ticks.push(Math.round(hi * 1000) / 1000);
  }
  const decimals = ticks.some((t) => Math.abs(t - Math.round(t)) > 1e-4) ? 1 : 0;
  return { lo, hi, ticks, decimals };
}

export function HourlyChart({
  times,
  series,
  tz,
  unit,
  min,
  max,
  minTop,
  niceStep,
  height = 160,
  zeroLine = false,
  label,
}: {
  times: string[];
  series: Series[];
  tz: string;
  unit: string;
  min?: number;
  max?: number;
  /** Minimum upper axis bound (e.g. 1 mm for precipitation). */
  minTop?: number;
  /** Snap axis bounds to multiples of this step (e.g. 5 for temperature). */
  niceStep?: number;
  height?: number;
  /** Draw a labelled dashed 0 reference line when 0 sits inside the data range. */
  zeroLine?: boolean;
  label: string;
}) {
  const uid = useId().replace(/:/g, '');
  const n = times.length;
  if (n < 2) return null;
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const dMin = all.length ? Math.min(...all) : 0;
  const dMax = all.length ? Math.max(...all) : 1;
  const { lo, hi, ticks, decimals } = niceAxis(dMin, dMax, { min, max, minTop, step: niceStep });
  const span = hi - lo || 1;
  const W = Math.max(420, n * 32);
  const H = height;
  // 4px top/bottom inset so lines at 100% or 0 never clip on the SVG border (D7).
  const padY = 5;
  const innerH = H - padY * 2;
  const colW = W / n;
  const px = (i: number) => (i + 0.5) * colW;
  const py = (v: number) => padY + (1 - (v - lo) / span) * innerH;
  const fmtTick = (t: number) => (decimals > 0 ? t.toFixed(decimals).replace(/\.0$/, '') : String(Math.round(t)));
  const step = Math.max(1, Math.ceil(n / 6));
  const showZero = zeroLine && lo < 0 && hi > 0;
  return (
    <figure className="hchart" aria-label={label}>
      <div className="hchart__plot" style={{ height }}>
        <div className="hchart__ticks" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ top: `${(py(t) / H) * 100}%` }}>
              {fmtTick(t)}
              {unit}
            </span>
          ))}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height="100%" role="img" aria-label={label}>
          <defs>
            {series.map((s, si) =>
              s.pattern === 'hatch' ? (
                <pattern key={`p${si}`} id={`${uid}-pat-${si}`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                  <line x1="0" y1="0" x2="0" y2="8" stroke={s.color} strokeWidth="2.4" strokeOpacity="0.55" />
                </pattern>
              ) : s.pattern === 'dots' ? (
                <pattern key={`p${si}`} id={`${uid}-pat-${si}`} width="7" height="7" patternUnits="userSpaceOnUse">
                  <circle cx="3.5" cy="3.5" r="1.3" fill={s.color} fillOpacity="0.6" />
                </pattern>
              ) : null,
            )}
          </defs>
          {ticks.map((t) => (
            <line key={t} x1={0} x2={W} y1={py(t)} y2={py(t)} stroke="var(--viz-grid)" strokeWidth={1} />
          ))}
          {showZero ? (
            <line x1={0} x2={W} y1={py(0)} y2={py(0)} stroke="var(--c-line-2)" strokeWidth={1.2} strokeDasharray="4 4" />
          ) : null}
          {series.map((s, si) => {
            const fillRef = s.pattern ? `url(#${uid}-pat-${si})` : s.color;
            if (s.kind === 'bar') {
              return s.values.map((v, i) =>
                v === null || v <= lo ? null : (
                  <rect
                    key={`${s.label}${i}`}
                    x={i * colW + colW * 0.16}
                    width={colW * 0.68}
                    y={py(v)}
                    height={Math.max(2, py(lo) - py(v))}
                    fill={fillRef}
                    stroke={s.pattern ? s.color : undefined}
                    strokeWidth={s.pattern ? 1 : undefined}
                    rx={2}
                  />
                ),
              );
            }
            const d = gappedPath(s.values, px, py);
            if (!d) return null;
            if (s.kind === 'area') {
              const segs = areaSegments(s.values, px, py, py(lo));
              return (
                <g key={s.label}>
                  {segs.map((sd, k) => (
                    <path key={k} d={sd} fill={fillRef} opacity={s.pattern ? 0.95 : 0.3} />
                  ))}
                  <path d={d} fill="none" stroke={s.color} strokeWidth={s.strokeWidth ?? 1.5} opacity={0.85} />
                </g>
              );
            }
            return (
              <path
                key={s.label}
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth={s.strokeWidth ?? 2.1}
                strokeDasharray={s.dash ?? (s.dashed ? '6 4' : undefined)}
                strokeLinecap="round"
              />
            );
          })}
        </svg>
      </div>
      <div className="hchart__x tabular" aria-hidden="true" style={{ '--n': n } as CSSProperties}>
        {times.map((t, i) => (
          <span key={t}>{i % step === 0 ? formatHM(t, tz).slice(0, 2) : ''}</span>
        ))}
      </div>
      <figcaption className="legend">
        {series.map((s, si) => (
          <span key={s.label} className="legend__item">
            {s.kind === 'bar' || s.kind === 'area' ? (
              s.pattern ? (
                <svg width="14" height="12" aria-hidden="true" style={{ borderRadius: 3 }}>
                  <defs>
                    <pattern id={`${uid}-leg-${si}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                      <line x1="0" y1="0" x2="0" y2="6" stroke={s.color} strokeWidth="2" strokeOpacity="0.8" />
                    </pattern>
                  </defs>
                  <rect x="0.5" y="0.5" width="13" height="11" rx="2.5" fill={`url(#${uid}-leg-${si})`} stroke={s.color} strokeWidth="1" />
                </svg>
              ) : (
                <span className="legend__swatch" style={{ background: s.color, opacity: s.kind === 'area' ? 0.65 : 1 }} />
              )
            ) : (
              <svg width="28" height="10" aria-hidden="true">
                <line
                  x1="1"
                  x2="27"
                  y1="5"
                  y2="5"
                  stroke={s.color}
                  strokeWidth={s.strokeWidth ?? 2}
                  strokeDasharray={s.dash ?? (s.dashed ? '6 4' : undefined)}
                />
              </svg>
            )}
            {s.label}
          </span>
        ))}
        {showZero ? <span className="legend__item subtle">0{unit} dashed</span> : null}
      </figcaption>
    </figure>
  );
}
