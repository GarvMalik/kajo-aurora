import type { SpaceWeatherInputs } from '../../../engine/types.ts';
import { summariseSolarWind } from '../../../engine/aurora/spaceweather.ts';
import { currentKp } from '../../../engine/aurora/spaceweather.ts';
import { useApp } from '../../context.ts';
import { Card, Notice, Pill } from '../../components/ui.tsx';
import { Sparkline } from '../../components/charts.tsx';
import { useSpaceWeather } from '../../hooks/useData.ts';
import { formatDayHM } from '../../../engine/time.ts';
import { ago } from '../../lib/format.ts';

export function SpaceWeatherCard({ spaceWeather }: { spaceWeather: SpaceWeatherInputs | null }) {
  const { now, place } = useApp();
  const sw = useSpaceWeather();
  const alerts = sw.data?.data.alerts ?? [];
  const summary = summariseSolarWind(spaceWeather?.solarWind ?? null, now);
  const kp = currentKp(spaceWeather?.kp ?? null, now);
  const samples = (spaceWeather?.solarWind?.samples ?? []).slice(-120);
  const mags = spaceWeather?.magnetometers?.stations ?? [];
  const hot = mags.filter((m) => m.rx !== null && m.rx >= m.threshold);

  return (
    <div className="grid-3">
      <Card eyebrow={`Solar wind${summary.source ? ` · ${summary.source}` : ''}`} title={summary.state === 'unavailable' ? 'Unavailable' : `Bz ${summary.bz30 === null ? '—' : `${summary.bz30 > 0 ? '+' : ''}${summary.bz30.toFixed(1)} nT`}`}>
        <Sparkline values={samples.map((s) => s.bz ?? null)} zero label="Interplanetary magnetic field Bz, last two hours" color={summary.favourable ? 'var(--c-aurora)' : 'var(--c-ice)'} />
        <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 'var(--s-2)' }}>
          {summary.summary}
        </p>
        <div className="row wrap" style={{ marginTop: 'var(--s-3)', gap: 'var(--s-2)' }}>
          <Pill>{summary.speed === null ? '—' : `${Math.round(summary.speed)} km/s`}</Pill>
          <Pill>{summary.density === null ? '—' : `${summary.density.toFixed(1)} p/cm³`}</Pill>
          {summary.state !== 'ok' ? <Pill tone="warning" icon="alert">{summary.state === 'stale' ? 'stale' : 'missing'}</Pill> : null}
        </div>
        <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-3)' }}>
          Measured at L1, ~1.5 million km upstream — {summary.latestTime ? `latest ${ago(summary.latestTime, now)}` : 'no recent data'}. Reaches Earth in roughly 30–90 minutes.
        </p>
      </Card>

      <Card eyebrow="Planetary Kp (NOAA)" title={kp ? `Kp ${kp.kp.toFixed(1)}` : 'Unavailable'}>
        <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
          {kp
            ? kp.kp >= 5
              ? 'Geomagnetic storm conditions.'
              : kp.kp >= 4
                ? 'Active geomagnetic conditions.'
                : kp.kp >= 2
                  ? 'Unsettled to quiet conditions.'
                  : 'Quiet geomagnetic conditions.'
            : 'Kp data could not be retrieved.'}{' '}
          Kp is a global 3-hour index; it is only a rough guide for any single place.
        </p>
        <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-3)' }}>
          {kp?.source === 'estimated-1m' ? 'NOAA 1-minute estimate.' : kp ? 'Current 3-hour block.' : ''}
        </p>
      </Card>

      <Card eyebrow="Ground magnetometers (FMI)" title={mags.length ? (hot.length ? `${hot.length} station${hot.length > 1 ? 's' : ''} above aurora threshold` : 'Below aurora thresholds') : 'Unavailable'}>
        {mags.length ? (
          <ul className="mag-list">
            {mags.map((m) => {
              const ratio = m.rx === null ? 0 : Math.min(1.5, m.rx / m.threshold);
              return (
                <li key={m.code} title={`${m.name}: hourly range ${m.rx ?? '—'} nT, threshold ${m.threshold} nT${m.thresholdPublished ? '' : ' (interpolated)'}`}>
                  <span className="mag-list__name">{m.name}</span>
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
