import { useEffect, useState } from 'react';
import { useApp } from '../../context.ts';
import type { HourAssessment, NightOutlook } from '../../../engine/types.ts';
import { formatDay, formatHM, formatWindow } from '../../../engine/time.ts';
import { ACTIVITY_LABEL, RECOMMENDATION_LABEL, SKY_LABEL } from '../../../engine/outlook.ts';
import { compassWord } from '../../../engine/geo/geo.ts';
import { Card, ConfidenceBadge, Pill, Section, Skeleton } from '../../components/ui.tsx';
import { KpBars, NightTimeline } from '../../components/charts.tsx';
import { pct, temp, categoryLabel } from '../../lib/format.ts';
import { useHistory } from '../../state/store.ts';
import { explainChange, nightKey } from './history.ts';
import { comfortAt } from '../../../engine/weather/comfort.ts';
import { upcomingMoonQuarters } from '../../../engine/astro/astronomy.ts';

const BASIS_LABEL: Record<string, string> = {
  magnetometer: 'Observation · FMI magnetometer',
  nowcast: 'Nowcast · NOAA OVATION (30–90 min lead)',
  'nowcast-fallback': 'Nowcast · OVATION on Kp fallback (no lead time)',
  'short-range': 'Short range · nowcast blended into Kp forecast',
  'kp-forecast': 'Geomagnetic outlook · NOAA 3-hour Kp forecast',
  none: 'No activity data',
};

export function ForecastPage() {
  const { outlook, tomorrow, place, spaceWeather, now, loading } = useApp();
  const [night, setNight] = useState<'tonight' | 'tomorrow'>('tonight');
  const o = night === 'tonight' ? outlook : tomorrow;
  // Selection is tracked by the hour's timestamp, so the minute-by-minute recomputation of
  // the outlook never moves it. It resets only when the place or the night changes.
  const [selTime, setSelTime] = useState<string | null>(null);
  useEffect(() => {
    if (!o) return;
    // An hour picked on the Tonight strip arrives as ?h=<ISO time>.
    const wanted = new URLSearchParams(window.location.search).get('h');
    if (wanted && o.hours.some((h) => h.time === wanted)) {
      setSelTime(wanted);
      return;
    }
    setSelTime(o.current?.time ?? o.bestWindow?.peak ?? o.hours[0]?.time ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o?.place.id, o?.night.windowStart, night]);
  const selIdx = o ? o.hours.findIndex((h) => h.time === selTime) : -1;
  const sel = selIdx >= 0 ? selIdx : 0;
  const setSel = (i: number) => setSelTime(o?.hours[i]?.time ?? null);

  return (
    <div className="page">
      <div className="stack-sm">
        <span className="eyebrow">Forecast · {place.name}</span>
        <h1 className="page-title">Hour by hour</h1>
        <p className="page-intro">
          Explore how aurora activity, clouds and darkness combine through the night. Precision follows the data: activity beyond the next few hours comes from
          3-hour geomagnetic forecast blocks, so exact times are not shown there.
        </p>
      </div>

      <div className="row wrap" style={{ marginTop: 'var(--s-5)' }}>
        <div className="segmented" role="group" aria-label="Choose night">
          <button type="button" aria-pressed={night === 'tonight'} onClick={() => setNight('tonight')}>Tonight</button>
          <button type="button" aria-pressed={night === 'tomorrow'} onClick={() => setNight('tomorrow')}>Tomorrow night</button>
        </div>
        {night === 'tomorrow' ? <Pill tone="warning" icon="clock">Longer-range: lower confidence</Pill> : null}
      </div>

      {loading || !o ? (
        <div className="card" style={{ marginTop: 'var(--s-4)' }}>
          <Skeleton h={220} />
        </div>
      ) : (
        <>
          <NightSummary o={o} />
          <Card className="timeline-card" headingLevel={2} title={`${formatDay(o.night.windowStart, place.timezone)} night`} eyebrow="Interactive timeline">
            {o.hours.length ? (
              <NightTimeline hours={o.hours} tz={place.timezone} selected={Math.min(sel, o.hours.length - 1)} onSelect={setSel} idBase="fc-hour" panelId="fc-hour-panel" />
            ) : (
              <p className="subtle">No hours to show.</p>
            )}
          </Card>
          {o.hours[Math.min(sel, o.hours.length - 1)] ? (
            <div id="fc-hour-panel" role="tabpanel" aria-labelledby={`fc-hour-tab-${Math.min(sel, o.hours.length - 1)}`}>
              <HourDetail h={o.hours[Math.min(sel, o.hours.length - 1)]!} o={o} />
            </div>
          ) : null}
        </>
      )}

      <Section title="Geomagnetic outlook" id="kp" intro="NOAA’s planetary Kp index in 3-hour blocks: observed (solid), estimated (outlined) and predicted (faded). Kp drives the activity estimate beyond the nowcast.">
        <Card>
          {spaceWeather?.kp ? <KpBars blocks={spaceWeather.kp.blocks} tz={place.timezone} now={now} /> : <p className="subtle">Kp data unavailable.</p>}
          <div className="legend" style={{ marginTop: 'var(--s-3)' }}>
            <span className="legend__item"><span className="legend__swatch" style={{ background: 'var(--c-ice)' }} />Kp &lt; 4</span>
            <span className="legend__item"><span className="legend__swatch" style={{ background: 'var(--c-aurora)' }} />Kp 4 (active)</span>
            <span className="legend__item"><span className="legend__swatch" style={{ background: 'var(--c-amber)' }} />Kp ≥ 5 (storm)</span>
          </div>
        </Card>
      </Section>

      <ForecastHistory />
      <MoonPhases />
    </div>
  );
}

function NightSummary({ o }: { o: NightOutlook }) {
  const tz = o.place.timezone;
  const n = o.night;
  return (
    <div className="grid-3" style={{ marginTop: 'var(--s-4)' }}>
      <Card headingLevel={2} eyebrow="Outlook" title={o.headline}>
        <div className="row wrap" style={{ gap: 'var(--s-3)' }}>
          <Pill>{RECOMMENDATION_LABEL[o.recommendation]}</Pill>
          <ConfidenceBadge level={o.confidence} />
        </div>
        <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 'var(--s-3)' }}>
          {o.bestWindow ? `Most promising period: ${formatWindow(o.bestWindow.start, o.bestWindow.end, tz)}.` : 'No promising window identified.'}
        </p>
      </Card>
      <Card headingLevel={2} eyebrow="Darkness" title={o.dimensions.darkness.label}>
        <dl className="kv">
          <dt>Sunset</dt>
          <dd>{n.sunset ? formatHM(n.sunset, tz) : n.polarNight ? 'polar night' : '—'}</dd>
          <dt>Nautical dusk → dawn</dt>
          <dd>{n.nauticalDusk ? formatHM(n.nauticalDusk, tz) : '—'} → {n.nauticalDawn ? formatHM(n.nauticalDawn, tz) : '—'}</dd>
          <dt>Astronomical night</dt>
          <dd>{n.astronomicalDusk && n.astronomicalDawn ? formatWindow(n.astronomicalDusk, n.astronomicalDawn, tz) : n.hasAstronomicalDarkness ? 'all night' : 'none'}</dd>
          <dt>Sunrise</dt>
          <dd>{n.sunrise ? formatHM(n.sunrise, tz) : '—'}</dd>
        </dl>
      </Card>
      <Card headingLevel={2} eyebrow="Moon" title={n.moonPhaseName}>
        <dl className="kv">
          <dt>Illumination</dt>
          <dd>{Math.round(n.moonIlluminationAtMidnight * 100)} %</dd>
          <dt>Moonrise</dt>
          <dd>{n.moonrise ? formatHM(n.moonrise, tz) : '—'}</dd>
          <dt>Moonset</dt>
          <dd>{n.moonset ? formatHM(n.moonset, tz) : '—'}</dd>
        </dl>
        {!n.moonrise && !n.moonset ? <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-2)' }}>No moonrise or moonset in this window — the Moon stays {o.hours[0] && o.hours[0].darkness.moon.altitude > 0 ? 'up' : 'below the horizon'}.</p> : null}
      </Card>
    </div>
  );
}

function HourDetail({ h, o }: { h: HourAssessment; o: NightOutlook }) {
  const { weather } = useApp();
  const tz = o.place.timezone;
  const c = comfortAt(weather, new Date(h.time));
  return (
    <Card className="hour-detail" eyebrow={`${formatHM(h.time, tz)}–${formatHM(Date.parse(h.time) + 3600_000, tz)} · ${h.horizonHours < 1 ? 'now' : `in ${Math.round(h.horizonHours)} h`}`} title={categoryLabel(h.category)}>
      <div className="grid-3">
        <div className="stack-sm">
          <span className="eyebrow">Aurora activity</span>
          <strong>{ACTIVITY_LABEL[h.activity.level]}</strong>
          <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>{BASIS_LABEL[h.activity.basis]}</span>
          {h.activity.direction !== 'none' ? (
            <span className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
              {h.activity.direction === 'overhead' ? 'Possibly overhead' : `Look ${h.activity.bearing !== null && h.activity.bearing !== undefined ? compassWord(h.activity.bearing) : 'north'}${h.activity.direction === 'low-horizon' ? ', low on the horizon' : ''}`}
            </span>
          ) : null}
          <ConfidenceBadge level={h.activity.confidence} />
        </div>
        <div className="stack-sm">
          <span className="eyebrow">Sky</span>
          <strong>
            {SKY_LABEL[h.sky.level]} · {pct(h.sky.effectiveCloud)}
          </strong>
          <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
            Low {pct(h.sky.lowCloud)} · mid {pct(h.sky.midCloud)} · high {pct(h.sky.highCloud)}
          </span>
          {h.sky.perModel.length > 1 ? (
            <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
              {h.sky.perModel.map((m) => `${m.label.split(' (')[0]}: ${m.effectiveCloud} %`).join(' · ')}
            </span>
          ) : null}
          <ConfidenceBadge level={h.sky.confidence} />
        </div>
        <div className="stack-sm">
          <span className="eyebrow">Darkness & comfort</span>
          <strong>Sun {h.darkness.sunAltitude.toFixed(0)}°</strong>
          <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
            Moon {h.darkness.moon.altitude > 0 ? `${Math.round(h.darkness.moon.altitude)}° up, ${Math.round(h.darkness.moon.illumination * 100)} % lit` : 'below horizon'}
          </span>
          <span className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
            {temp(c.temperature)} (feels {temp(c.feelsLike)}){c.windGust !== null ? ` · gusts ${Math.round(c.windGust)} m/s` : ''}
          </span>
        </div>
      </div>
      {h.favourability !== null ? (
        <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-4)' }}>
          Experimental favourability index {Math.round(h.favourability * 100)}/100 (activity × clear sky × darkness). This index is not a probability.
        </p>
      ) : null}
      {h.confidenceReasons.length ? (
        <ul className="hour-detail__notes">
          {h.confidenceReasons.slice(0, 4).map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}

function ForecastHistory() {
  const { outlook, place } = useApp();
  const items = useHistory();
  if (!outlook) return null;
  const key = nightKey(outlook);
  const list = items.filter((i) => i.placeId === place.id && i.nightKey === key);
  const changes = list.slice(1).map((s, i) => ({ s, why: explainChange(list[i]!, s) })).filter((c) => c.why.length);
  return (
    <Section title="How this forecast changed" id="history" intro="Kajo keeps a private log on this device of how tonight’s outlook evolved while you had the app open, and why.">
      {list.length < 2 ? (
        <div className="empty">Not enough history yet. Snapshots are recorded on this device as new data arrives.</div>
      ) : (
        <ol className="history">
          <li>
            <span className="tabular subtle">{formatHM(list[0]!.issuedAt, place.timezone)}</span>
            <span>
              First outlook: <strong>{RECOMMENDATION_LABEL[list[0]!.recommendation as keyof typeof RECOMMENDATION_LABEL]}</strong>
              {list[0]!.bestWindow ? ` (best ${list[0]!.bestWindow})` : ''}
            </span>
          </li>
          {changes.slice(-8).map(({ s, why }) => (
            <li key={s.issuedAt}>
              <span className="tabular subtle">{formatHM(s.issuedAt, place.timezone)}</span>
              <span>
                <strong>{RECOMMENDATION_LABEL[s.recommendation as keyof typeof RECOMMENDATION_LABEL]}</strong> — {why.join('; ')}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function MoonPhases() {
  const { now, place } = useApp();
  const q = upcomingMoonQuarters(now, 4);
  return (
    <Section title="Moon phases ahead" id="moon" intro="Darker skies around New Moon make faint aurora easier to see.">
      <div className="row wrap" style={{ gap: 'var(--s-3)' }}>
        {q.map((x) => (
          <Pill key={x.time} icon="moon">
            {x.name}: {formatDay(x.time, place.timezone)}
          </Pill>
        ))}
      </div>
    </Section>
  );
}
