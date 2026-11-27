import type { CSSProperties, ReactNode } from 'react';
import type { HourAssessment, HourCategory, KpPoint } from '../../engine/types.ts';
import { formatDay, formatHM } from '../../engine/time.ts';
import { categoryLabel, categoryRankOf, pct } from '../lib/format.ts';

/** Category → CSS colour variable. */
export function categoryColor(c: HourCategory): string {
  if (c === 'too-bright') return 'var(--cat-bright)';
  const r = categoryRankOf(c);
  return r < 0 ? 'var(--c-line-2)' : `var(--cat-${r})`;
}

/** Background for an hour column from the Sun's altitude (day → twilight → night). */
export function skyShade(sunAlt: number): string {
  if (sunAlt > -0.8) return 'var(--viz-day)';
  if (sunAlt > -6) return 'color-mix(in srgb, var(--viz-day) 60%, var(--viz-twilight))';
  if (sunAlt > -12) return 'var(--viz-twilight)';
  if (sunAlt > -18) return 'color-mix(in srgb, var(--viz-twilight) 45%, var(--viz-dark))';
  return 'var(--viz-dark)';
}

/* ------------------------------------------------------------------ Compact night strip */

export function NightStrip({ hours, tz, onSelect, selected }: { hours: HourAssessment[]; tz: string; onSelect?: (i: number) => void; selected?: number }) {
  if (hours.length === 0) return null;
  const step = hours.length > 16 ? 2 : 1;
  return (
    <div className="strip-scroll" tabIndex={0} role="group" aria-label="Hourly outlook (scroll sideways on small screens)">
    <ul className="strip" style={{ '--n': hours.length } as CSSProperties} aria-label="Outlook by hour">
      {hours.map((h, i) => {
        const f = h.favourability ?? 0;
        const height = h.category === 'too-bright' || h.category === 'unknown' ? 4 : Math.max(4, Math.round(Math.sqrt(f) * 56));
        const label = `${formatHM(h.time, tz)}: ${categoryLabel(h.category)}, cloud ${pct(h.sky.effectiveCloud)}, aurora activity ${h.activity.level}`;
        const inner = (
          <>
            <span className="strip__bar" style={{ height, background: categoryColor(h.category) }} />
            <span className="strip__cloud" style={{ opacity: (h.sky.effectiveCloud ?? 0) / 100 }} />
            <span className="strip__hour tabular" aria-hidden="true">
              {i % step === 0 ? formatHM(h.time, tz).slice(0, 2) : ''}
            </span>
          </>
        );
        return (
          <li key={h.time} className="strip__item">
            {onSelect ? (
              <button
                type="button"
                className={`strip__col ${selected === i ? 'is-selected' : ''}`}
                style={{ background: skyShade(h.darkness.sunAltitude) }}
                aria-label={label}
                title={label}
                aria-pressed={selected === i}
                onClick={() => onSelect(i)}
              >
                {inner}
              </button>
            ) : (
              <div className="strip__col" style={{ background: skyShade(h.darkness.sunAltitude) }} aria-label={label} role="img" title={label}>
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
  render: (n: number) => ReactNode;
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
  const n = hours.length;
  if (n === 0) return null;
  const x = (i: number) => i + 0.5;
  const modelIds = [...new Set(hours.flatMap((h) => h.sky.perModel.map((m) => m.id)))];

  const rows: Row[] = [
    {
      key: 'outlook',
      label: 'Outlook',
      sub: 'experimental index',
      height: 64,
      render: () =>
        hours.map((h, i) => {
          const f = h.favourability ?? 0;
          const hgt = h.category === 'too-bright' || h.category === 'unknown' ? 0.04 : Math.max(0.04, Math.sqrt(f));
          return <rect key={i} x={i + 0.12} width={0.76} y={1 - hgt} height={hgt} rx={0.06} fill={categoryColor(h.category)} />;
        }),
    },
    {
      key: 'activity',
      label: 'Aurora activity',
      sub: 'solid: nowcast · dashed: Kp forecast',
      height: 56,
      render: () => {
        const pts = hours.map((h, i) => ({ i, v: h.activity.index, kp: h.activity.basis === 'kp-forecast' }));
        const seg = (filter: (p: (typeof pts)[number]) => boolean, dashed: boolean) => {
          const d = pts
            .filter((p) => p.v !== null && filter(p))
            .map((p, k) => `${k === 0 ? 'M' : 'L'}${x(p.i)},${1 - 0.92 * (p.v as number)}`)
            .join(' ');
          return d ? <path d={d} fill="none" stroke="var(--viz-activity)" strokeWidth={2} strokeDasharray={dashed ? '4 4' : undefined} vectorEffect="non-scaling-stroke" /> : null;
        };
        const firstKp = pts.findIndex((p) => p.kp);
        return (
          <>
            {hours.map((h, i) =>
              h.activity.resolutionHours >= 3 && i % 3 === 0 ? <rect key={`b${i}`} x={i} width={3} y={0} height={1} fill="var(--viz-grid)" /> : null,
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
      sub: `${modelIds.length} model${modelIds.length === 1 ? '' : 's'} · band = spread`,
      height: 72,
      render: () => {
        const band = hours
          .map((h, i) => {
            const vals = h.sky.perModel.map((m) => m.effectiveCloud).filter((v): v is number => v !== null);
            return vals.length ? { i, lo: Math.min(...vals), hi: Math.max(...vals) } : null;
          })
          .filter((b): b is { i: number; lo: number; hi: number } => !!b);
        const area = band.length
          ? `M${band.map((b) => `${x(b.i)},${1 - b.hi / 100}`).join(' L')} L${[...band].reverse().map((b) => `${x(b.i)},${1 - b.lo / 100}`).join(' L')} Z`
          : '';
        const mean = hours
          .map((h, i) => (h.sky.effectiveCloud === null ? null : `${x(i)},${1 - h.sky.effectiveCloud / 100}`))
          .filter(Boolean)
          .map((p, k) => `${k === 0 ? 'M' : 'L'}${p}`)
          .join(' ');
        return (
          <>
            <line x1={0} x2={n} y1={0.5} y2={0.5} stroke="var(--viz-grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            {area ? <path d={area} fill="var(--viz-cloud)" opacity={0.22} /> : null}
            {modelIds.map((id) => {
              const d = hours
                .map((h, i) => {
                  const v = h.sky.perModel.find((m) => m.id === id)?.effectiveCloud;
                  return v === null || v === undefined ? null : `${x(i)},${1 - v / 100}`;
                })
                .filter(Boolean)
                .map((p, k) => `${k === 0 ? 'M' : 'L'}${p}`)
                .join(' ');
              return d ? <path key={id} d={d} fill="none" stroke="var(--viz-cloud)" strokeWidth={1} opacity={0.6} vectorEffect="non-scaling-stroke" /> : null;
            })}
            {mean ? <path d={mean} fill="none" stroke="var(--c-text)" strokeWidth={2} vectorEffect="non-scaling-stroke" /> : null}
          </>
        );
      },
    },
    {
      key: 'dark',
      label: 'Darkness & Moon',
      sub: 'shade = Sun altitude · line = Moon',
      height: 40,
      render: () => {
        const moon = hours
          .map((h, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${1 - Math.max(0, h.darkness.moon.altitude) / 70}`)
          .join(' ');
        return (
          <>
            {hours.map((h, i) => (
              <rect key={i} x={i} width={1.02} y={0} height={1} fill={skyShade(h.darkness.sunAltitude)} />
            ))}
            <path d={moon} fill="none" stroke="var(--viz-moon)" strokeWidth={1.5} strokeOpacity={0.4 + 0.6 * (hours[0]?.darkness.moon.illumination ?? 0.5)} vectorEffect="non-scaling-stroke" />
          </>
        );
      },
    },
  ];

  return (
    <div className="timeline-scroll" tabIndex={0} role="group" aria-label="Night timeline (scroll sideways on small screens)">
    <div className="timeline" style={{ '--n': n } as CSSProperties}>
      {rows.map((r) => (
        <div className="timeline__row" key={r.key}>
          <div className="timeline__label">
            <span>{r.label}</span>
            {r.sub ? <span className="subtle">{r.sub}</span> : null}
          </div>
          <div className="timeline__plot" style={{ height: r.height }}>
            <svg viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true">
              {r.render(n)}
            </svg>
            <span className="timeline__sel" style={{ left: `${(selected / n) * 100}%`, width: `${100 / n}%` }} aria-hidden="true" />
            {/* Pointer shortcut: the whole column height selects that hour. Keyboard and screen-reader users use the hour tabs below. */}
            <div className="timeline__cols" aria-hidden="true">
              {hours.map((h, i) => (
                <span key={h.time} className="timeline__col" data-selected={i === selected || undefined} title={`${formatHM(h.time, tz)} — ${categoryLabel(h.category)}`} onClick={() => onSelect(i)} />
              ))}
            </div>
          </div>
        </div>
      ))}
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
            <span className="kp__bar" data-level={level} style={{ height: `${Math.max(3, (b.kp / max) * 100)}%` }} />
            <span className="kp__t tabular">{formatHM(b.time, tz).slice(0, 2)}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ Sparkline */

export function Sparkline({ values, min, max, zero, color = 'var(--c-ice)', height = 40, label }: { values: (number | null)[]; min?: number; max?: number; zero?: boolean; color?: string; height?: number; label: string }) {
  const vs = values.filter((v): v is number => v !== null);
  if (vs.length < 2) return <div className="subtle" style={{ height }}>No data</div>;
  const lo = min ?? Math.min(...vs);
  const hi = max ?? Math.max(...vs);
  const span = hi - lo || 1;
  const n = values.length;
  const d = gappedPath(values, (i) => (i / (n - 1)) * 100, (v) => 100 - ((v - lo) / span) * 100);
  const zy = 100 - ((0 - lo) / span) * 100;
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height={height} role="img" aria-label={label}>
      {zero && zy > 0 && zy < 100 ? <line x1={0} x2={100} y1={zy} y2={zy} stroke="var(--c-line-2)" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" /> : null}
      <path d={d} fill="none" stroke={color} strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
    </svg>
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

export function HourlyChart({ times, series, tz, unit, min, max, height = 160, label }: { times: string[]; series: Series[]; tz: string; unit: string; min?: number; max?: number; height?: number; label: string }) {
  const n = times.length;
  if (n < 2) return null;
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const lo = min ?? Math.floor(Math.min(0, ...all));
  const hi = max ?? Math.ceil(Math.max(...all, lo + 1));
  const span = hi - lo || 1;
  const y = (v: number) => 1 - (v - lo) / span;
  const ticks = [lo, lo + span / 2, hi];
  // Hourly data → label hours only ("21"), at most ~6 labels so they never collide on phones.
  const step = Math.max(1, Math.ceil(n / 6));
  return (
    <figure className="hchart" aria-label={label}>
      <div className="hchart__plot" style={{ height }}>
        <div className="hchart__ticks" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ top: `${y(t) * 100}%` }}>
              {Math.round(t)}
              {unit}
            </span>
          ))}
        </div>
        <svg viewBox={`0 0 ${n} 1`} preserveAspectRatio="none" width="100%" height="100%" role="img" aria-label={label}>
          {ticks.map((t) => (
            <line key={t} x1={0} x2={n} y1={y(t)} y2={y(t)} stroke="var(--viz-grid)" vectorEffect="non-scaling-stroke" />
          ))}
          {series.map((s) => {
            if (s.kind === 'bar') {
              return s.values.map((v, i) =>
                v === null || v <= lo ? null : <rect key={`${s.label}${i}`} x={i + 0.15} width={0.7} y={y(v)} height={y(lo) - y(v)} fill={s.color} rx={0.08} />,
              );
            }
            const d = gappedPath(s.values, (i) => i + 0.5, y);
            if (!d) return null;
            if (s.kind === 'area') {
              const first = s.values.findIndex((v) => v !== null);
              const last = s.values.length - 1 - [...s.values].reverse().findIndex((v) => v !== null);
              return <path key={s.label} d={`${d} L${last + 0.5},${y(lo)} L${first + 0.5},${y(lo)} Z`} fill={s.color} opacity={0.35} />;
            }
            return <path key={s.label} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dash ?? (s.dashed ? '5 4' : undefined)} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
      </div>
      <div className="hchart__x tabular" aria-hidden="true" style={{ '--n': n } as CSSProperties}>
        {times.map((t, i) => (
          <span key={t}>{i % step === 0 ? formatHM(t, tz).slice(0, 2) : ''}</span>
        ))}
      </div>
      <figcaption className="legend">
        {series.map((s) => (
          <span key={s.label} className="legend__item">
            {s.kind === 'bar' || s.kind === 'area' ? (
              <span className="legend__swatch" style={{ background: s.color, opacity: s.kind === 'area' ? 0.6 : 1 }} />
            ) : (
              <svg width="22" height="10" aria-hidden="true">
                <line x1="1" x2="21" y1="5" y2="5" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash ?? (s.dashed ? '5 4' : undefined)} />
              </svg>
            )}
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
