import { useMemo, useState } from 'react';
import { useApp } from '../../context.ts';
import type { WeatherModelSeries } from '../../../engine/types.ts';
import { effectiveCloud } from '../../../engine/weather/sky.ts';
import { comfortAdvice, currentConditions, unifiedFeelsLike } from '../../../engine/weather/comfort.ts';
import { formatHM } from '../../../engine/time.ts';
import { Card, ConfidenceBadge, Disclosure, Notice, Pill, Section, Segmented, Skeleton, SourceChips } from '../../components/ui.tsx';
import { Icon } from '../../components/Icon.tsx';
import { HourlyChart } from '../../components/charts.tsx';
import { SKY_LABEL } from '../../../engine/outlook.ts';
import { ago, convertWind, formatWind, pct, temp, windUnitLabel } from '../../lib/format.ts';
import { usePreferences } from '../../state/store.ts';

const MODEL_COLORS = ['var(--c-text)', 'var(--c-ice)', 'var(--c-violet)', 'var(--c-amber)', 'var(--c-aurora)'];
const MODEL_DASHES = [undefined, '6 4', '2 3', '10 3 2 3', '1 5'];

export function WeatherPage() {
  const { weather, place, now, outlook, loading, sources } = useApp();
  const prefs = usePreferences();
  const [modelId, setModelId] = useState<string>('auto');
  const [span, setSpan] = useState<'night' | '36h'>('night');

  const models = useMemo(() => weather?.models ?? [], [weather]);
  // The automatic choice is computed separately so the dropdown label never changes when the
  // user picks a model by hand.
  const autoModel: WeatherModelSeries | null = useMemo(
    () => (models.length ? (models.find((m) => m.id === 'metno-locationforecast') ?? models.find((m) => m.cloudLow) ?? models[0]!) : null),
    [models],
  );
  const primary: WeatherModelSeries | null = useMemo(
    () => (modelId === 'auto' ? autoModel : (models.find((m) => m.id === modelId) ?? autoModel)),
    [models, modelId, autoModel],
  );

  const nowHour = Math.floor(now.getTime() / 3600_000) * 3600_000;
  // At the very end of the night only 0–1 hours remain; fall back to the 36-hour view.
  const nightHoursLeft = outlook ? (Date.parse(outlook.night.windowEnd) - Math.max(nowHour, Date.parse(outlook.night.windowStart))) / 3600_000 : 0;
  const effSpan: 'night' | '36h' = span === 'night' && nightHoursLeft < 2 ? '36h' : span;
  const range = useMemo(() => {
    if (!primary) return { start: 0, end: 0 };
    const startT = effSpan === 'night' && outlook ? Math.max(nowHour, Date.parse(outlook.night.windowStart)) : nowHour;
    const endT = effSpan === 'night' && outlook ? Date.parse(outlook.night.windowEnd) : nowHour + 36 * 3600_000;
    const start = primary.time.findIndex((t) => Date.parse(t) >= startT);
    let end = primary.time.findIndex((t) => Date.parse(t) >= endT);
    if (end < 0) end = primary.time.length;
    return { start: Math.max(0, start), end };
  }, [primary, nowHour, outlook, effSpan]);

  if (loading) {
    return (
      <div className="page">
        <Skeleton h={300} />
      </div>
    );
  }

  const times = primary ? primary.time.slice(range.start, range.end) : [];
  const slice = <T,>(a: (T | null)[] | null | undefined) => (a ? a.slice(range.start, range.end) : times.map(() => null));
  const obs = weather?.observation ?? null;
  const focus = outlook?.current ?? outlook?.hours.find((h) => h.category !== 'too-bright') ?? null;
  const cur = currentConditions(weather, obs, now);
  const advice = comfortAdvice(cur);
  const windText = formatWind(cur.windSpeed, cur.windGust, cur.windDirection, prefs.windUnit);
  const wUnit = windUnitLabel(prefs.windUnit);
  const curSourceLine =
    cur.source && cur.observedAt
      ? cur.sourceKind === 'observed'
        ? `${cur.source}, ${ago(cur.observedAt, now)}`
        : `${cur.source}, ${formatHM(cur.observedAt, place.timezone)}`
      : null;

  // Effective cloud per model aligned to the primary model's hours (for the comparison chart).
  const modelCloud = models.map((m, k) => ({
    label: m.label,
    color: MODEL_COLORS[k % MODEL_COLORS.length]!,
    // Distinct dash patterns so models stay distinguishable without colour (and in red mode).
    dash: MODEL_DASHES[k % MODEL_DASHES.length],
    values: times.map((t) => {
      const i = m.time.indexOf(t);
      if (i < 0) return null;
      return effectiveCloud({ total: m.cloudTotal[i] ?? null, low: m.cloudLow?.[i] ?? null, mid: m.cloudMid?.[i] ?? null, high: m.cloudHigh?.[i] ?? null, fog: m.fog?.[i] ?? null }).value;
    }),
  }));

  return (
    <div className="page">
      <div className="stack-sm">
        <span className="eyebrow">Weather · {place.name}</span>
        <h1 className="page-title">Viewing weather</h1>
        <p className="page-intro">
          Clouds decide most aurora nights. Kajo compares several weather models and the nearest station observation rather than trusting any single forecast.
        </p>
      </div>

      {!weather || models.length === 0 ? (
        <div style={{ marginTop: 'var(--s-5)' }}>
          <Notice tone="warning">Weather information is currently unavailable for this location. The aurora outlook is less certain until it returns.</Notice>
        </div>
      ) : null}

      <div className="grid-3" style={{ marginTop: 'var(--s-6)' }}>
        <Card headingLevel={2} eyebrow="Now" title={temp(cur.temperature)}>
          {cur.temperature !== null ? (
            <div className="stack-sm">
              <span className="muted">Feels like {temp(cur.feelsLike)}</span>
              {windText ? <span className="muted">Wind {windText}</span> : null}
              {advice.messages.length ? <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>{advice.messages[0]}</span> : null}
              {curSourceLine ? <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>{curSourceLine}</span> : null}
            </div>
          ) : (
            <p className="subtle">Temperature unavailable.</p>
          )}
        </Card>
        <Card headingLevel={2} eyebrow={focus && focus === outlook?.current ? 'Sky now' : focus ? `Sky at ${formatHM(focus.time, place.timezone)}` : 'Sky'} title={focus ? SKY_LABEL[focus.sky.level] : '—'}>
          {focus ? (
            <div className="stack-sm">
              <span className="muted">{pct(focus.sky.effectiveCloud)} cloud cover</span>
              <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>Models {focus.sky.agreement.replace('-', ' ')}</span>
              <ConfidenceBadge level={focus.sky.confidence} />
            </div>
          ) : (
            <p className="subtle">No forecast for this hour.</p>
          )}
        </Card>
        <Card headingLevel={2} eyebrow="Observed" title={obs ? (obs.cloudOktas !== null ? `~${Math.round((obs.cloudOktas / 8) * 100)} % cloud` : 'No cloud report') : 'No station nearby'}>
          {obs ? (
            <div className="stack-sm">
              <dl className="kv">
                <dt>Station</dt>
                <dd>{obs.stationName}, {Math.round(obs.distanceKm)} km</dd>
                <dt>Temperature</dt>
                <dd>{temp(obs.temperature)}</dd>
                <dt>Visibility</dt>
                <dd>{obs.visibilityM !== null ? `${(obs.visibilityM / 1000).toFixed(0)} km` : '—'}</dd>
              </dl>
              <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
                Measured {ago(obs.time, now)}
              </span>
            </div>
          ) : (
            <p className="subtle" style={{ fontSize: 'var(--fs-sm)' }}>
              FMI observations are used when a station within 60 km reports recently.
            </p>
          )}
        </Card>
      </div>

      {primary ? (
        <>
          <div className="row wrap" style={{ marginTop: 'var(--s-6)' }}>
            <Segmented
              label="Time span"
              value={effSpan}
              onChange={setSpan}
              options={[
                { value: 'night', label: 'Tonight', disabled: nightHoursLeft < 2, title: nightHoursLeft < 2 ? 'Tonight’s dark hours have nearly ended' : undefined },
                { value: '36h', label: 'Next 36 h' },
              ]}
            />
            {nightHoursLeft < 2 ? (
              <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
                Tonight’s window has nearly ended — showing the next 36 h.
              </span>
            ) : null}
            <label className="row" style={{ gap: 'var(--s-2)', fontSize: 'var(--fs-sm)', marginLeft: 'auto', minWidth: 0, maxWidth: '100%' }}>
              <span className="subtle" style={{ flex: 'none' }}>Model</span>
              <span className="select-wrap">
                <select className="select" style={{ minHeight: 44, width: 'auto', minWidth: 0, maxWidth: '100%' }} value={modelId} onChange={(e) => setModelId(e.target.value)}>
                  <option value="auto">Best available ({autoModel?.label})</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <Icon name="chevronDown" size={16} className="select-wrap__icon" />
              </span>
            </label>
          </div>

          <Section title="Cloud layers" id="clouds" intro="Low and mid clouds usually hide aurora completely; thin high cloud (cirrus) often lets bright aurora through, so Kajo counts it only partly.">
            <Card>
              {primary.cloudLow ? (
                <HourlyChart
                  times={times}
                  tz={place.timezone}
                  unit="%"
                  min={0}
                  max={100}
                  label="Cloud cover by layer"
                  series={[
                    { label: 'Low (hatched)', color: 'var(--viz-cloud-low)', values: slice(primary.cloudLow), kind: 'area', pattern: 'hatch' },
                    { label: 'Mid (dotted)', color: 'var(--viz-cloud-mid)', values: slice(primary.cloudMid), kind: 'line', dash: '2 3' },
                    { label: 'High (dashed)', color: 'var(--viz-cloud-high)', values: slice(primary.cloudHigh), kind: 'line', dash: '7 4' },
                    { label: 'Total (solid)', color: 'var(--c-text)', values: slice(primary.cloudTotal), kind: 'line', strokeWidth: 2.6 },
                  ]}
                />
              ) : (
                <>
                  <HourlyChart times={times} tz={place.timezone} unit="%" min={0} max={100} label="Total cloud cover" series={[{ label: 'Total cloud', color: 'var(--c-text)', values: slice(primary.cloudTotal), strokeWidth: 2.6 }]} />
                  <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-2)' }}>
                    This model provides total cloud only.
                  </p>
                </>
              )}
            </Card>
          </Section>

          <Section title="Do the models agree?" id="models" intro="Effective cloud for aurora viewing from each model. Wide disagreement means the cloud forecast is genuinely uncertain.">
            <Card>
              <HourlyChart times={times} tz={place.timezone} unit="%" min={0} max={100} label="Effective cloud by weather model" series={modelCloud} />
              <div style={{ marginTop: 'var(--s-4)' }}>
                <Disclosure summary="Show model values as a table" icon="timeline">
                  <div className="table-wrap" tabIndex={0} role="region" aria-label="Effective cloud by model and hour">
                    <table className="table">
                      <thead>
                        <tr>
                          <th scope="col">Time</th>
                          {modelCloud.map((m) => (
                            <th key={m.label} scope="col">
                              {m.label.replace(' (via Open-Meteo)', '')}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {times.map((t, i) => (
                          <tr key={t}>
                            <th scope="row" className="tabular">
                              {formatHM(t, place.timezone)}
                            </th>
                            {modelCloud.map((m) => (
                              <td key={m.label}>{pct(m.values[i])}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Disclosure>
              </div>
            </Card>
          </Section>

          <Section title="Temperature, wind & precipitation" id="temp">
            <div className="grid-3">
              <Card headingLevel={3} title="Temperature (°C)">
                <HourlyChart
                  times={times}
                  tz={place.timezone}
                  unit="°"
                  niceStep={5}
                  zeroLine
                  label="Temperature and feels-like temperature"
                  series={[
                    { label: 'Temperature', color: 'var(--c-amber)', values: slice(primary.temperature), strokeWidth: 2.3 },
                    {
                      label: 'Feels like',
                      color: 'var(--c-ice)',
                      values: slice(primary.temperature).map((t, k) => unifiedFeelsLike(t, slice(primary.windSpeed)[k] ?? null)),
                      dash: '6 4',
                    },
                  ]}
                />
              </Card>
              <Card headingLevel={3} title={`Wind (${wUnit})`}>
                <HourlyChart
                  times={times}
                  tz={place.timezone}
                  unit={` ${wUnit}`}
                  min={0}
                  minTop={prefs.windUnit === 'kmh' ? 10 : 4}
                  label={`Wind speed and gusts, ${wUnit}`}
                  series={[
                    { label: 'Gusts', color: 'var(--c-violet)', values: slice(primary.windGust).map((v) => convertWind(v, prefs.windUnit)), strokeWidth: 2.3 },
                    { label: 'Wind', color: 'var(--c-text-2)', values: slice(primary.windSpeed).map((v) => convertWind(v, prefs.windUnit)), dash: '5 4' },
                  ]}
                />
              </Card>
              <Card headingLevel={3} title="Precipitation (mm/h)">
                <HourlyChart
                  times={times}
                  tz={place.timezone}
                  unit=" mm"
                  min={0}
                  minTop={1}
                  label="Precipitation, millimetres per hour"
                  series={[{ label: 'Precipitation', color: 'var(--c-ice)', values: slice(primary.precipitation), kind: 'bar', pattern: 'hatch' }]}
                />
              </Card>
            </div>
          </Section>

          <section className="section" id="table" aria-labelledby="table-title">
            <h2 className="visually-hidden" id="table-title">Hour table</h2>
            <Disclosure summary="Show full hourly weather table" icon="layers">
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
              <table className="table">
                <caption className="visually-hidden">Hourly weather for {place.name}</caption>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Cloud</th>
                    <th scope="col">Low / mid / high</th>
                    <th scope="col">Fog</th>
                    <th scope="col">Temp.</th>
                    <th scope="col">Feels</th>
                    <th scope="col">Wind / gust</th>
                    <th scope="col">Precip.</th>
                    <th scope="col">Precip. prob.</th>
                  </tr>
                </thead>
                <tbody>
                  {times.map((t, k) => {
                    const i = range.start + k;
                    return (
                      <tr key={t}>
                        <th scope="row" className="tabular">{formatHM(t, place.timezone)}</th>
                        <td>{pct(primary.cloudTotal[i])}</td>
                        <td className="subtle">
                          {pct(primary.cloudLow?.[i])} / {pct(primary.cloudMid?.[i])} / {pct(primary.cloudHigh?.[i])}
                        </td>
                        <td>{primary.fog ? pct(primary.fog[i]) : '—'}</td>
                        <td>{temp(primary.temperature?.[i])}</td>
                        <td>{temp(unifiedFeelsLike(primary.temperature?.[i] ?? null, primary.windSpeed?.[i] ?? null))}</td>
                        <td>
                          {primary.windSpeed?.[i] != null ? Math.round(convertWind(primary.windSpeed[i], prefs.windUnit)!) : '—'} / {primary.windGust?.[i] != null ? Math.round(convertWind(primary.windGust[i], prefs.windUnit)!) : '—'} {wUnit}
                        </td>
                        <td>{primary.precipitation?.[i] != null ? `${primary.precipitation[i]!.toFixed(1)} mm` : '—'}</td>
                        <td>{primary.precipitationProbability?.[i] != null ? `${Math.round(primary.precipitationProbability[i]!)} %` : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-2)' }}>
              Precipitation probability is shown for information only — it is never used as a cloud amount.
            </p>
            </Disclosure>
          </section>
        </>
      ) : null}

      <Section title="Weather sources" id="wx-sources">
        <SourceChips sources={sources.filter((s) => s.provider === 'MET Norway' || s.provider === 'Open-Meteo' || s.id === 'fmi-observation')} now={now} />
        <div className="row wrap" style={{ marginTop: 'var(--s-3)', gap: 'var(--s-2)' }}>
          <Pill>Data from MET Norway (CC BY 4.0)</Pill>
          <Pill>Weather data by Open-Meteo.com (CC BY 4.0)</Pill>
          <Pill>Observations: FMI (CC BY 4.0)</Pill>
        </div>
      </Section>
    </div>
  );
}
