import type { CSSProperties, ReactNode } from 'react';
import type { HourAssessment, HourCategory, KpPoint } from '../../engine/types.ts';
import { formatHM } from '../../engine/time.ts';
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
    <div className="strip" style={{ '--n': hours.length } as CSSProperties} role="list" aria-label="Outlook by hour">
      {hours.map((h, i) => {
        const f = h.favourability ?? 0;
        const height = h.category === 'too-bright' || h.category === 'unknown' ? 4 : Math.max(4, Math.round(Math.sqrt(f) * 56));
        const label = `${formatHM(h.time, tz)}: ${categoryLabel(h.category)}, cloud ${pct(h.sky.effectiveCloud)}, aurora activity ${h.activity.level}`;
        const Tag = onSelect ? 'button' : 'div';
        return (
          <Tag
            key={h.time}
            role="listitem"
            className={`strip__col ${selected === i ? 'is-selected' : ''}`}
            style={{ background: skyShade(h.darkness.sunAltitude) }}
            aria-label={label}
            title={label}
            {...(onSelect ? { type: 'button' as const, onClick: () => onSelect(i), 'aria-pressed': selected === i } : {})}
          >
            <span className="strip__bar" style={{ height, background: categoryColor(h.category) }} />
            <span className="strip__cloud" style={{ opacity: (h.sky.effectiveCloud ?? 0) / 100 }} />
            <span className="strip__hour tabular" aria-hidden="true">
              {i % step === 0 ? formatHM(h.time, tz).slice(0, 2) : ''}
            </span>
          </Tag>
        );
      })}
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
}: {
  hours: HourAssessment[];
  tz: string;
  selected: number;
  onSelect: (i: number) => void;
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
          </div>
        </div>
      ))}
      <div className="timeline__row">
        <div className="timeline__label">
          <span>Confidence</span>
        </div>
        <div className="timeline__conf">
          {hours.map((h) => (
            <span key={h.time} className="timeline__confdot" data-level={h.confidence} title={h.confidence} />
          ))}
        </div>
      </div>
      <div className="timeline__row">
        <div className="timeline__label" />
        <div className="timeline__hours" role="tablist" aria-label="Select an hour">
          {hours.map((h, i) => (
            <button
              key={h.time}
              type="button"
              role="tab"
              aria-selected={i === selected}
              tabIndex={i === selected ? 0 : -1}
              className="timeline__hour tabular"
              onClick={() => onSelect(i)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' && i < n - 1) {
                  onSelect(i + 1);
                  (e.currentTarget.nextElementSibling as HTMLElement | null)?.focus();
                } else if (e.key === 'ArrowLeft' && i > 0) {
                  onSelect(i - 1);
                  (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
                }
              }}
              aria-label={`${formatHM(h.time, tz)} — ${categoryLabel(h.category)}`}
            >
              {n > 16 && i % 2 === 1 ? '' : formatHM(h.time, tz).slice(0, 2)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Kp bars */

export function KpBars({ blocks, tz, now }: { blocks: KpPoint[]; tz: string; now: Date }) {
  const max = 9;
  const shown = blocks.filter((b) => Date.parse(b.time) > now.getTime() - 24 * 3600_000).slice(0, 32);
  return (
    <div className="kp" role="list" tabIndex={0} aria-label="Planetary Kp index, 3-hour blocks">
      {shown.map((b) => {
        const cls = b.kind === 'predicted' ? 'is-predicted' : b.kind === 'estimated' ? 'is-estimated' : '';
        const level = b.kp >= 5 ? 'storm' : b.kp >= 4 ? 'active' : 'quiet';
        return (
          <div key={b.time} className={`kp__col ${cls}`} role="listitem" aria-label={`${formatHM(b.time, tz)}: Kp ${b.kp.toFixed(1)} (${b.kind})`} title={`${formatHM(b.time, tz)} Kp ${b.kp.toFixed(2)} (${b.kind})`}>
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
  const d = values
    .map((v, i) => (v === null ? null : `${(i / (n - 1)) * 100},${100 - ((v - lo) / span) * 100}`))
    .filter(Boolean)
    .map((p, k) => `${k === 0 ? 'M' : 'L'}${p}`)
    .join(' ');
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
  const step = Math.ceil(n / 8);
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
            const pts = s.values.map((v, i) => (v === null ? null : `${i + 0.5},${y(v)}`));
            const d = pts
              .filter(Boolean)
              .map((p, k) => `${k === 0 ? 'M' : 'L'}${p}`)
              .join(' ');
            if (!d) return null;
            if (s.kind === 'area') {
              const first = s.values.findIndex((v) => v !== null);
              const last = s.values.length - 1 - [...s.values].reverse().findIndex((v) => v !== null);
              return <path key={s.label} d={`${d} L${last + 0.5},${y(lo)} L${first + 0.5},${y(lo)} Z`} fill={s.color} opacity={0.35} />;
            }
            return <path key={s.label} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? '5 4' : undefined} vectorEffect="non-scaling-stroke" />;
          })}
        </svg>
      </div>
      <div className="hchart__x tabular" aria-hidden="true" style={{ '--n': n } as CSSProperties}>
        {times.map((t, i) => (
          <span key={t}>{i % step === 0 ? formatHM(t, tz) : ''}</span>
        ))}
      </div>
      <figcaption className="legend">
        {series.map((s) => (
          <span key={s.label} className="legend__item">
            <span className="legend__swatch" style={{ background: s.color, opacity: s.kind === 'area' ? 0.6 : 1 }} />
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
