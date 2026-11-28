import type { SpaceWeatherInputs } from '../../../engine/types.ts';
import { summariseSolarWind } from '../../../engine/aurora/spaceweather.ts';
import { currentKp } from '../../../engine/aurora/spaceweather.ts';
import { useApp } from '../../context.ts';
import { Card, Notice, Pill } from '../../components/ui.tsx';
import { Sparkline } from '../../components/charts.tsx';
import { useSpaceWeather } from '../../hooks/useData.ts';
import { formatDayHM, formatHM } from '../../../engine/time.ts';
import { ago } from '../../lib/format.ts';
import { distanceKm } from '../../../engine/geo/geo.ts';

type SolarWindSummary = ReturnType<typeof summariseSolarWind>;

/** One plain-English word for what the solar wind is doing to aurora chances. */
export function solarWindVerdict(s: SolarWindSummary): string {
  if (s.state === 'unavailable' || s.bz30 === null) return 'Unavailable';
  if (s.favourable) return 'Favourable';
  if (s.bz30 <= -3) return 'Mildly favourable';
  if (s.bz30 >= 3) return 'Unfavourable';
  return 'Neutral';
}

/** One-line summary used as the collapsed Space-weather disclosure label. */
export function SpaceWeatherSummaryLine({ spaceWeather }: { spaceWeather: SpaceWeatherInputs | null }) {
  const { now } = useApp();
  const summary = summariseSolarWind(spaceWeather?.solarWind ?? null, now);
  const kp = currentKp(spaceWeather?.kp ?? null, now);
  const mags = spaceWeather?.magnetometers?.stations ?? [];
  const hot = mags.filter((m) => m.rx !== null && m.rx >= m.threshold).length;
  return (
    <span className="disclosure__summary-row">
      <span>Live space weather</span>
      <span className="disclosure__chips">
        <Pill>Solar wind: {solarWindVerdict(summary).toLowerCase()}</Pill>
        <Pill>{kp ? `Kp ${kp.kp.toFixed(1)}` : 'Kp —'}</Pill>
        {mags.length ? <Pill tone={hot ? 'positive' : undefined}>{hot ? `${hot} station${hot > 1 ? 's' : ''} active` : 'Stations quiet'}</Pill> : null}
      </span>
    </span>
  );
}

export function SpaceWeatherCard({ spaceWeather }: { spaceWeather: SpaceWeatherInputs | null }) {
  const { now, place } = useApp();
  const sw = useSpaceWeather();
  const alerts = sw.data?.data.alerts ?? [];
  const summary = summariseSolarWind(spaceWeather?.solarWind ?? null, now);
  const kp = currentKp(spaceWeather?.kp ?? null, now);
  const samples = (spaceWeather?.solarWind?.samples ?? []).slice(-120);
  const mags = spaceWeather?.magnetometers?.stations ?? [];
  const hot = mags.filter((m) => m.rx !== null && m.rx >= m.threshold);
  const nearest = mags.length ? mags.reduce((a, b) => (distanceKm(place, a) <= distanceKm(place, b) ? a : b)) : null;
  const verdict = solarWindVerdict(summary);
  // Don't call conditions "Quiet" while a NOAA K≥4 alert from the last 6 hours is active/recent.
  const recentActiveAlert = alerts.find((a) => now.getTime() - Date.parse(a.issued) <= 6 * 3600_000 && /k-index of [4-9]|geomagnetic storm/i.test(a.title));
  const recentKMatch = recentActiveAlert?.title.match(/k-index of (\d)/i);
  const recentKLabel = recentKMatch ? `K${recentKMatch[1]} alert` : 'geomagnetic alert';

  return (
    <div className="sw-grid">
      <Card className="card--metric" eyebrow={summary.source ? `Solar wind (${summary.source})` : 'Solar wind'} title={verdict}>
        <Sparkline values={samples.map((s) => s.bz ?? null)} zero southwardHint label="Interplanetary magnetic field Bz, last two hours" color={summary.favourable ? 'var(--c-aurora)' : 'var(--c-ice)'} />
        <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 'var(--s-2)' }}>
          {summary.summary}
        </p>
        <div className="row wrap" style={{ marginTop: 'var(--s-3)', gap: 'var(--s-2)' }}>
          <Pill>Bz {summary.bz30 === null ? '—' : `${summary.bz30 > 0 ? '+' : ''}${summary.bz30.toFixed(1)} nT`}</Pill>
          <Pill>{summary.speed === null ? '—' : `${Math.round(summary.speed)} km/s`}</Pill>
          <Pill>{summary.density === null ? '—' : `${summary.density.toFixed(1)} p/cm³`}</Pill>
          {summary.state !== 'ok' ? <Pill tone="warning" icon="alert">{summary.state === 'stale' ? 'stale' : 'missing'}</Pill> : null}
        </div>
        <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-3)' }}>
          Measured at L1, ~1.5 million km upstream — {summary.latestTime ? `latest ${ago(summary.latestTime, now)}` : 'no recent data'}. Reaches Earth in roughly 30–90 minutes.
        </p>
      </Card>

      <Card className="card--metric" eyebrow="Planetary Kp (NOAA)" title={kp ? `Kp ${kp.kp.toFixed(1)}` : 'Unavailable'}>
        <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
          {kp
            ? kp.kp >= 5
              ? 'Geomagnetic storm conditions.'
              : kp.kp >= 4
                ? 'Active geomagnetic conditions.'
                : recentActiveAlert
                  ? `Recently active (${recentKLabel} at ${formatHM(recentActiveAlert.issued, place.timezone)}).`
                  : kp.kp >= 2
                    ? 'Unsettled to quiet conditions.'
                    : 'Quiet geomagnetic conditions.'
            : 'Kp data could not be retrieved.'}{' '}
          Kp is a global 3-hour index; it is only a rough guide for any single place.
        </p>
        <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-3)' }}>
          {kp?.source === 'estimated-1m' ? 'NOAA 1-minute estimate (60-min peak).' : kp ? 'Latest 3-hour Kp block.' : ''}
        </p>
      </Card>

      <Card eyebrow="Ground magnetometers (FMI)" title={mags.length ? (hot.length ? `${hot.length} station${hot.length > 1 ? 's' : ''} above aurora threshold` : 'Below aurora thresholds') : 'Unavailable'}>
        {mags.length ? (
          <ul className="mag-list">
            {mags.map((m) => {
              const ratio = m.rx === null ? 0 : Math.min(1.5, m.rx / m.threshold);
              return (
                <li key={m.code} className={m.code === nearest?.code ? 'mag-list__nearest' : undefined} title={`${m.name}: hourly range ${m.rx ?? '—'} nT, threshold ${m.threshold} nT${m.thresholdPublished ? '' : ' (interpolated)'}`}>
                  <span className="mag-list__name">
                    {m.name}
                    {m.code === nearest?.code ? <span className="mag-list__near-tag">nearest</span> : null}
                  </span>
                  <span className="mag-list__bar" aria-hidden="true">
                    <span style={{ width: `${(ratio / 1.5) * 100}%`, background: ratio >= 1 ? 'var(--c-aurora)' : 'var(--c-ice)' }} />
                    <i style={{ left: `${(1 / 1.5) * 100}%` }} />
                  </span>
                  <span className="mag-list__v tabular">
                    {m.rx === null ? '—' : `${Math.round(m.rx)}`}
                    {ratio >= 1 ? <span aria-hidden="true"> ▲</span> : null}
                  </span>
                  <span className="visually-hidden">
                    {m.name}: {m.rx === null ? 'no data' : `${Math.round(m.rx)} nT`}, threshold {m.threshold} nT — {ratio >= 1 ? 'above threshold, aurora likely' : 'below threshold'}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="subtle">FMI magnetometer data unavailable.</p>
        )}
        <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-3)' }}>
          Hourly range of the north component (nT). The tick marks FMI’s empirical threshold above which aurora is usually seen near the station.
        </p>
      </Card>

      {alerts.length ? (
        <div style={{ gridColumn: '1 / -1' }}>
          <Notice tone="info" icon="bell">
            <strong>NOAA notices (last 48 h):</strong>{' '}
            {alerts.slice(0, 3).map((a) => (
              <span key={a.productId + a.issued} style={{ display: 'block' }}>
                {formatDayHM(a.issued, place.timezone)} — {a.title}
              </span>
            ))}
          </Notice>
        </div>
      ) : null}
    </div>
  );
}
