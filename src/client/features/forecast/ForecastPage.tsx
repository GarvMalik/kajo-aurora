import { useEffect, useState } from 'react';
import { useApp } from '../../context.ts';
import type { HourAssessment, NightOutlook } from '../../../engine/types.ts';
import { formatDay, formatHM, formatWindow } from '../../../engine/time.ts';
import { ACTIVITY_LABEL, RECOMMENDATION_LABEL, SKY_LABEL } from '../../../engine/outlook.ts';
import { compassWord } from '../../../engine/geo/geo.ts';
import { Card, ConfidenceBadge, Disclosure, Notice, Pill, Section, Skeleton } from '../../components/ui.tsx';
import { KpBars, NightTimeline } from '../../components/charts.tsx';
import { pct, temp, categoryLabel, formatWind } from '../../lib/format.ts';
import { Icon } from '../../components/Icon.tsx';
import { useHistory, usePreferences } from '../../state/store.ts';
import { explainChange, nightKey } from './history.ts';
import { comfortAt } from '../../../engine/weather/comfort.ts';
import { computeNight, upcomingMoonQuarters } from '../../../engine/astro/astronomy.ts';

/** Plain-English source of the activity estimate (technical name in the title tooltip). */
const BASIS_LABEL: Record<string, { text: string; tech: string }> = {
  magnetometer: { text: 'Measured now by Finnish ground sensors', tech: 'FMI magnetometer observation' },
  nowcast: { text: 'Short-term forecast from live satellite data', tech: 'NOAA OVATION nowcast, 30–90 min lead' },
  'nowcast-fallback': { text: 'Estimated from current global activity', tech: 'OVATION fallback driven by Kp, no lead time' },
  'short-range': { text: 'Blend of short-term and 3-hour forecasts', tech: 'OVATION nowcast blended into NOAA Kp forecast' },
  'kp-forecast': { text: 'From the 3-hour geomagnetic forecast', tech: 'NOAA 3-hour Kp forecast' },
  none: { text: 'No activity data', tech: 'none' },
};

/** Plain-English darkness for a Sun altitude; the degrees become secondary detail. */
function darknessPhrase(sunAltitude: number): string {
  if (sunAltitude > -0.833) return 'Daylight';
  if (sunAltitude > -6) return 'Bright twilight';
  if (sunAltitude > -12) return 'Getting dark';
  if (sunAltitude > -18) return 'Dark enough for aurora';
  return 'Fully dark';
}

export function ForecastPage() {
  const { outlook, tomorrow, place, spaceWeather, now, loading } = useApp();
  const [night, setNight] = useState<'tonight' | 'tomorrow'>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('night') === 'tomorrow' ? 'tomorrow' : 'tonight',
  );
  const o = night === 'tonight' ? outlook : tomorrow;
  // Selection is tracked by the hour's timestamp, so the minute-by-minute recomputation of
  // the outlook never moves it. It resets only when the place or the night changes.
  const [selTime, setSelTime] = useState<string | null>(null);
  useEffect(() => {
    if (!o) return;
    // An hour picked on the Tonight strip arrives as ?h=<ISO time>, or ?night=tomorrow.
    // Read once, then clean the URL so switching nights later does not re-apply it.
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('h');
    if (wanted || params.has('night')) window.history.replaceState(window.history.state, '', window.location.pathname);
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
        <span className="eyebrow">Forecast, {place.name}</span>
        <h1 className="page-title">Hour by hour</h1>
        <p className="page-intro">
          Explore how aurora activity, clouds and darkness combine through the night. Precision follows the data: activity beyond the next few hours comes from
          3-hour geomagnetic forecast blocks, so exact times are not shown there.
        </p>
      </div>

      <div className="group">
        <div className="row wrap">
          <div className="segmented" role="group" aria-label="Choose night">
            <button type="button" aria-pressed={night === 'tonight'} onClick={() => setNight('tonight')}>Tonight</button>
            <button type="button" aria-pressed={night === 'tomorrow'} onClick={() => setNight('tomorrow')}>Tomorrow night</button>
          </div>
          {night === 'tomorrow' ? <Pill tone="warning" icon="clock">Longer-range: lower confidence</Pill> : null}
          {o?.bestWindow && o.hours.some((h) => h.time === o.bestWindow!.peak) && selTime !== o.bestWindow.peak ? (
            <button type="button" className="btn btn--sm" onClick={() => setSelTime(o.bestWindow!.peak)}>
              <Icon name="sparkle" size={16} /> Jump to peak ({formatHM(o.bestWindow.peak, place.timezone)})
            </button>
          ) : null}
        </div>

        {loading || !o ? (
          <div className="card">
            <Skeleton h={220} />
          </div>
        ) : (
          <>
            <Card className="timeline-card" headingLevel={2} title={`${formatDay(o.night.windowStart, place.timezone)} night`}>
              {o.hours.length >= 3 ? (
                <NightTimeline hours={o.hours} tz={place.timezone} selected={Math.min(sel, o.hours.length - 1)} onSelect={setSel} idBase="fc-hour" panelId="fc-hour-panel" />
              ) : (
                <Notice tone="info" icon="clock">
                  <div className="stack-sm">
                    <span>
                      {night === 'tonight' ? 'Tonight’s dark hours are nearly over.' : 'Too few dark hours in this window to plot.'}
                      {(() => {
                        const next = computeNight(place, new Date(Date.parse(o.night.windowEnd) + 2 * 3600_000));
                        const nextStart = next.nauticalDusk ?? next.civilDusk ?? (next.hasUsableDarkness ? next.windowStart : null);
                        return nextStart ? ` Next dark period starts ${formatHM(nextStart, place.timezone)}.` : '';
                      })()}
                    </span>
                    {night === 'tonight' ? (
                      <div>
                        <button type="button" className="btn btn--sm" onClick={() => setNight('tomorrow')}>
                          Show tomorrow night
                        </button>
                      </div>
                    ) : null}
                  </div>
                </Notice>
              )}
            </Card>
            {o.hours.length >= 3 && o.hours[Math.min(sel, o.hours.length - 1)] ? (
              <div id="fc-hour-panel" role="tabpanel" aria-labelledby={`fc-hour-tab-${Math.min(sel, o.hours.length - 1)}`}>
                <HourDetail h={o.hours[Math.min(sel, o.hours.length - 1)]!} o={o} />
              </div>
            ) : null}
            <NightSummary o={o} />
          </>
        )}
      </div>

      <Section title="Geomagnetic outlook" id="kp" intro="NOAA’s planetary Kp index in 3-hour blocks: observed (solid), estimated (outlined) and predicted (hatched). Kp drives the activity estimate beyond the nowcast.">
        <Card>
          {spaceWeather?.kp ? <KpBars blocks={spaceWeather.kp.blocks} tz={place.timezone} now={now} /> : <p className="subtle">Kp data unavailable.</p>}
          <div className="legend legend--top">
            <span className="legend__item"><span className="legend__swatch legend__swatch--kp-low" />Kp &lt; 4</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--kp-act" />Kp 4 (active)</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--kp-storm" />Kp ≥ 5 (storm)</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--kp-obs" />Observed</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--kp-est" />Estimated</span>
            <span className="legend__item"><span className="legend__swatch legend__swatch--kp-pred" />Predicted</span>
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
    <div className="grid-2">
      <Card headingLevel={2} title={o.headline}>
        <div className="row wrap">
          <ConfidenceBadge level={o.confidence} />
        </div>
        <p className="muted mt-3">
          {o.bestWindow ? `Most promising period: ${formatWindow(o.bestWindow.start, o.bestWindow.end, tz)}.` : 'No promising window identified.'}
        </p>
      </Card>
      <Card headingLevel={2} eyebrow="Darkness & Moon" title={o.dimensions.darkness.label}>
        <div className="kv-2col">
          <dl className="kv">
            <dt>Sunset</dt>
            <dd>{n.sunset ? formatHM(n.sunset, tz) : n.polarNight ? 'polar night' : '—'}</dd>
            <dt title="Nautical dusk to nautical dawn (Sun more than 12° below the horizon)">Dark enough for aurora</dt>
            <dd>{n.nauticalDusk ? formatHM(n.nauticalDusk, tz) : '—'}–{n.nauticalDawn ? formatHM(n.nauticalDawn, tz) : '—'}</dd>
            <dt title="Astronomical night (Sun more than 18° below the horizon)">Fully dark sky</dt>
            <dd>{n.astronomicalDusk && n.astronomicalDawn ? formatWindow(n.astronomicalDusk, n.astronomicalDawn, tz) : n.hasAstronomicalDarkness ? 'all night' : 'none'}</dd>
            <dt>Sunrise</dt>
            <dd>{n.sunrise ? formatHM(n.sunrise, tz) : '—'}</dd>
          </dl>
          <dl className="kv">
            <dt>Moon</dt>
            <dd>{n.moonPhaseName}</dd>
            <dt>Lit</dt>
            <dd>{Math.round(n.moonIlluminationAtMidnight * 100)} %</dd>
            <dt>Moonrise</dt>
            <dd>{n.moonrise ? formatHM(n.moonrise, tz) : '—'}</dd>
            <dt>Moonset</dt>
            <dd>{n.moonset ? formatHM(n.moonset, tz) : '—'}</dd>
          </dl>
        </div>
        {!n.moonrise && !n.moonset ? <p className="t-meta mt-2">No moonrise or moonset in this window — the Moon stays {o.hours[0] && o.hours[0].darkness.moon.altitude > 0 ? 'up' : 'below the horizon'}.</p> : null}
      </Card>
    </div>
  );
}

function HourDetail({ h, o }: { h: HourAssessment; o: NightOutlook }) {
  const { weather, now } = useApp();
  const prefs = usePreferences();
  const tz = o.place.timezone;
  const c = comfortAt(weather, new Date(h.time), now);
  const windText = formatWind(c.windSpeed, c.windGust, c.windDirection, prefs.windUnit);
  return (
    <Card className="hour-detail" eyebrow={`${formatHM(h.time, tz)}–${formatHM(Date.parse(h.time) + 3600_000, tz)}, ${h.horizonHours < 1 ? 'now' : `in ${Math.round(h.horizonHours)} h`}`} title={categoryLabel(h.category)}>
      <div className="grid-3">
        <div className="stack-sm">
          <span className="t-meta">Aurora activity</span>
          <strong className="hour-detail__value">{ACTIVITY_LABEL[h.activity.level]}</strong>
          <span className="t-meta" title={BASIS_LABEL[h.activity.basis]?.tech}>
            {BASIS_LABEL[h.activity.basis]?.text}
          </span>
          {h.activity.direction !== 'none' ? (
            <span className="t-body">
              {h.activity.direction === 'overhead' ? 'Possibly overhead' : `Look ${h.activity.bearing !== null && h.activity.bearing !== undefined ? compassWord(h.activity.bearing) : 'north'}${h.activity.direction === 'low-horizon' ? ', low on the horizon' : ''}`}
            </span>
          ) : null}
          <ConfidenceBadge level={h.activity.confidence} />
        </div>
        <div className="stack-sm">
          <span className="t-meta">Sky</span>
          <strong className="hour-detail__value">{SKY_LABEL[h.sky.level]}</strong>
          <span className="t-body">{pct(h.sky.effectiveCloud)} effective cloud</span>
          <dl className="kv kv--compact">
            <dt>Low</dt>
            <dd>{pct(h.sky.lowCloud)}</dd>
            <dt>Mid</dt>
            <dd>{pct(h.sky.midCloud)}</dd>
            <dt>High</dt>
            <dd>{pct(h.sky.highCloud)}</dd>
          </dl>
          {h.sky.perModel.length > 1 ? (
            <Disclosure summary="By model">
              <dl className="kv kv--compact">
                {h.sky.perModel.map((m) => (
                  <div key={m.id} className="kv__row">
                    <dt>{m.label.split(' (')[0]}</dt>
                    <dd>{m.effectiveCloud === null ? '—' : `${m.effectiveCloud} %`}</dd>
                  </div>
                ))}
              </dl>
            </Disclosure>
          ) : null}
          <ConfidenceBadge level={h.sky.confidence} />
        </div>
        <div className="stack-sm">
          <span className="t-meta">Darkness & comfort</span>
          <strong className="hour-detail__value">{darknessPhrase(h.darkness.sunAltitude)}</strong>
          <dl className="kv kv--compact">
            <dt>Sun</dt>
            <dd>{Math.round(h.darkness.sunAltitude)}°</dd>
            <dt>Moon</dt>
            <dd>{h.darkness.moon.altitude > 0 ? `${Math.round(h.darkness.moon.altitude)}° up, ${Math.round(h.darkness.moon.illumination * 100)} % lit` : 'Below horizon'}</dd>
            <dt>Temperature</dt>
            <dd>{temp(c.temperature)} (feels {temp(c.feelsLike)})</dd>
            {windText ? (
              <>
                <dt>Wind</dt>
                <dd>{windText}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </div>
      {h.favourability !== null ? (
        <p className="t-meta mt-4">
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
  const changes = list.slice(1).map((s, i) => ({ s, why: explainChange(list[i]!, s, place.timezone) })).filter((c) => c.why.length);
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
      <div className="row wrap">
        {q.map((x) => (
          <Pill key={x.time} icon="moon">
            {x.name}: {formatDay(x.time, place.timezone)}
          </Pill>
        ))}
      </div>
    </Section>
  );
}
