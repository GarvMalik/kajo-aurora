import { useMemo, useState } from 'react';
import { useApp } from '../../context.ts';
import type { HourAssessment, NightOutlook } from '../../../engine/types.ts';
import { comfortAdvice, comfortAt, currentConditions } from '../../../engine/weather/comfort.ts';
import { computeNight } from '../../../engine/astro/astronomy.ts';
import { formatDay, formatHM, formatWindow } from '../../../engine/time.ts';
import { RECOMMENDATION_LABEL } from '../../../engine/outlook.ts';
import { Card, CategoryMeter, ConfidenceBadge, Disclosure, Notice, Pill, Skeleton, SourceChips } from '../../components/ui.tsx';
import { Icon, type IconName } from '../../components/Icon.tsx';
import { NightStrip } from '../../components/charts.tsx';
import { Link, useRouter } from '../../lib/router.tsx';
import { RECOMMENDATION_TONE, ago, formatWind, pct, temp } from '../../lib/format.ts';
import { usePreferences } from '../../state/store.ts';
import { CloudGapCard } from '../cloudgap/CloudGapCard.tsx';
import { SpaceWeatherCard, SpaceWeatherSummaryLine } from './SpaceWeatherCard.tsx';
import { useSpaceWeather } from '../../hooks/useData.ts';
import { HeroActions } from './HeroActions.tsx';
import { SightingSheet } from '../reports/SightingSheet.tsx';
import { ComparePreview } from '../compare/ComparePage.tsx';

const FACTOR_ICON: Record<string, IconName> = {
  activity: 'aurora',
  clouds: 'cloud',
  darkness: 'moon',
  moon: 'moon',
  weather: 'snow',
  data: 'alert',
  timing: 'clock',
};

export function TonightPage() {
  const { outlook, loading, place, now, sources, errors, weather, spaceWeather, refreshData, isFetching } = useApp();
  const [sightingOpen, setSightingOpen] = useState(false);
  const { navigate } = useRouter();
  const swq = useSpaceWeather();
  const swAlerts = (swq.data?.data.alerts ?? []).filter((a) => now.getTime() - Date.parse(a.issued) <= 12 * 3600_000).length;

  if (loading || !outlook) {
    return (
      <div className="page">
        <div className="hero hero--loading" aria-busy="true">
          <Skeleton h={14} w={180} />
          <Skeleton h={56} w="70%" />
          <Skeleton h={18} w="90%" />
          <span className="visually-hidden" role="status">
            Loading tonight’s outlook for {place.name}…
          </span>
        </div>
        {errors.length ? <Notice tone="warning">{errors[0]}</Notice> : null}
      </div>
    );
  }

  const live = sources.filter((x) => x.state === 'ok').length;
  const dataProblem = outlook.staleInputsExcluded || sources.some((x) => x.state === 'unavailable' || x.state === 'stale') || (weather && weather.models.length === 0);
  const newest = Math.max(0, ...sources.map((x) => Date.parse(x.fetchedAt ?? '') || 0));

  return (
    <div className="page tonight">
      <Hero outlook={outlook} now={now} onLogSighting={() => setSightingOpen(true)} />
      <Dimensions outlook={outlook} />

      <Card className="night-card" headingLevel={2} title="Through the night" action={<Link to="/forecast" className="btn btn--sm">Hourly detail <Icon name="chevronRight" size={14} /></Link>}>
        {outlook.hours.length < 3 ? (
          <ShortNightNotice place={place} windowEnd={outlook.night.windowEnd} />
        ) : (
          <>
            <NightStrip
              hours={outlook.hours}
              tz={place.timezone}
              currentTime={outlook.current?.time}
              peakTime={outlook.bestWindow?.peak}
              onSelect={(i) => navigate(`/forecast?h=${encodeURIComponent(outlook.hours[i]!.time)}`)}
            />
            <div className="legend legend--top">
              <span className="legend__item"><span className="legend__swatch legend__swatch--cat4" />Viewing chance</span>
              <span className="legend__item"><span className="legend__swatch legend__swatch--cloud" />Cloud cover</span>
              <span className="legend__item"><span className="legend__swatch legend__swatch--twilight" />Twilight</span>
              <span className="legend__item"><span className="legend__swatch legend__swatch--dark" />Dark sky</span>
              {outlook.bestWindow ? <span className="legend__item">★ Peak hour</span> : null}
            </div>
            <p className="t-meta mt-2">Tap an hour for details.</p>
          </>
        )}
      </Card>

      <div className="grid-2 tonight__grid">
        <WhyCard outlook={outlook} />
        <div className="stack">
          <CloudGapCard compact />
          <ComfortCard outlook={outlook} />
        </div>
      </div>

      <div className="action-strip" role="group" aria-label="Out there">
        <button type="button" className="btn" onClick={() => setSightingOpen(true)}>
          <Icon name="eye" size={18} /> Log a sighting
        </button>
        <Link to="/guide" className="btn">
          <Icon name="camera" size={18} /> Photo guide
        </Link>
      </div>

      <ComparePreview />

      <div className="tonight__disclosures">
        <section id="sw-now" aria-labelledby="sw-now-title">
          <h2 className="visually-hidden" id="sw-now-title">
            Space weather now
          </h2>
          <Disclosure summary={<SpaceWeatherSummaryLine spaceWeather={spaceWeather} />} icon="aurora" defaultOpen={(swAlerts ?? 0) > 0}>
            <SpaceWeatherCard spaceWeather={spaceWeather} />
          </Disclosure>
        </section>

        <section id="provenance" aria-labelledby="provenance-title">
          <h2 className="visually-hidden" id="provenance-title">
            Data behind this forecast
          </h2>
          <Disclosure
            icon="layers"
            defaultOpen={!!dataProblem}
            summary={
              <span className="disclosure__summary-row">
                <span>Data behind this forecast</span>
                <Pill tone={dataProblem ? 'warning' : undefined}>{live} of {sources.length} sources live</Pill>
              </span>
            }
          >
            <div className="row wrap row--between mb-3">
              {newest ? <span className="t-meta">Updated {ago(newest, now)}</span> : <span />}
              <div className="row wrap row--tight">
                <button type="button" className="btn btn--sm" onClick={() => void refreshData()} disabled={isFetching}>
                  <Icon name="refresh" size={14} /> Refresh data
                </button>
                <Link to="/science" className="btn btn--sm">How we calculate this</Link>
              </div>
            </div>
            <SourceChips sources={sources} now={now} />
            {outlook.staleInputsExcluded ? (
              <div className="mt-3">
                <Notice tone="warning">Some inputs were outdated and were excluded from the current assessment.</Notice>
              </div>
            ) : null}
            {!weather ? null : weather.models.length === 0 ? (
              <div className="mt-3">
                <Notice tone="warning">No weather model could be reached. Local sky conditions are unknown.</Notice>
              </div>
            ) : null}
          </Disclosure>
        </section>
      </div>

      <SightingSheet open={sightingOpen} onClose={() => setSightingOpen(false)} />
    </div>
  );
}

function ShortNightNotice({ place, windowEnd }: { place: NightOutlook['place']; windowEnd: string }) {
  const next = useMemo(() => computeNight(place, new Date(Date.parse(windowEnd) + 2 * 3600_000)), [place, windowEnd]);
  const nextStart = next.nauticalDusk ?? next.civilDusk ?? (next.hasUsableDarkness ? next.windowStart : null);
  return (
    <Notice tone="info" icon="clock">
      <div className="stack-sm">
        <span>
          Tonight’s dark hours are nearly over.
          {nextStart ? ` Next dark period starts ${formatHM(nextStart, place.timezone)}.` : ''}
        </span>
        <div>
          <Link to="/forecast?night=tomorrow" className="btn btn--sm">
            Show tomorrow night
          </Link>
        </div>
      </div>
    </Notice>
  );
}

function Hero({ outlook, now, onLogSighting }: { outlook: NightOutlook; now: Date; onLogSighting: () => void }) {
  const tz = outlook.place.timezone;
  const tone = RECOMMENDATION_TONE[outlook.recommendation];
  const best = outlook.bestWindow;
  const cat = outlook.probability.kind === 'category' ? outlook.probability.category : 'unknown';
  const badgeLabel = RECOMMENDATION_LABEL[outlook.recommendation];
  const showBadge = !outlook.headline.toLowerCase().includes(badgeLabel.toLowerCase());
  return (
    <section className="hero" data-tone={tone} aria-labelledby="hero-title">
      <div className="hero__glow" aria-hidden="true" />
      <div className="hero__inner">
        <span className="eyebrow">Tonight · {formatDay(now, tz)}</span>
        {showBadge ? (
          <div className="hero__badge" data-tone={tone}>
            {badgeLabel}
          </div>
        ) : null}
        <h1 id="hero-title" className="hero__title" aria-live="polite">
          {outlook.headline}
        </h1>
        <p className="hero__summary">{outlook.summary}</p>
        <div className="hero__facts">
          <div className="hero__fact">
            <span className="eyebrow">Viewing outlook</span>
            <CategoryMeter category={cat} />
          </div>
          <div className="hero__fact">
            <span className="eyebrow">Forecast confidence</span>
            <ConfidenceBadge level={outlook.confidence} />
          </div>
          <div className="hero__fact">
            <span className="eyebrow">Most promising</span>
            {best ? (
              <Link to={`/forecast?h=${encodeURIComponent(best.peak)}`} className="hero__window hero__window-link tabular" aria-label={`Most promising ${formatWindow(best.start, best.end, tz)} — open hourly detail`}>
                {formatWindow(best.start, best.end, tz)} <Icon name="chevronRight" size={18} />
              </Link>
            ) : (
              <span className="hero__window tabular">{outlook.recommendation === 'too-bright' ? 'No dark hours' : 'No promising window'}</span>
            )}
            {best && best.resolutionHours > 1 ? <span className="t-meta">timing ±3 h (Kp blocks)</span> : null}
          </div>
        </div>
        <HeroActions outlook={outlook} onLogSighting={onLogSighting} />
        <p className="hero__note">
          <Icon name="info" size={14} />
          {outlook.probability.kind === 'category' ? 'Outlook scale, not a percentage.' : `Estimated chance of visibility: ${Math.round(outlook.probability.probability * 100)} %.`}{' '}
          <Link to="/science#probability">Why?</Link>
        </p>
      </div>
    </section>
  );
}

function dimensionIcon(k: string): IconName {
  return k === 'activity' ? 'aurora' : k === 'sky' ? 'cloud' : 'moon';
}

function Dimensions({ outlook }: { outlook: NightOutlook }) {
  const d = outlook.dimensions;
  const items = [
    { key: 'activity', title: 'Aurora activity', dim: d.activity, help: 'How favourable space weather is for aurora at your latitude.' },
    { key: 'sky', title: 'Sky visibility', dim: d.sky, help: 'Whether clouds, fog or precipitation will block the view.' },
    { key: 'darkness', title: 'Darkness', dim: d.darkness, help: 'Twilight and moonlight. Calculated, not forecast.' },
  ];
  return (
    <div className="dims" aria-label="The three dimensions of tonight's outlook" role="group">
      {items.map((it) => (
        <Link key={it.key} to={it.key === 'sky' ? '/weather' : '/forecast'} className="dim dim--link" data-level={it.dim.level}>
          <div className="row row--tight">
            <span className="dim__icon">
              <Icon name={dimensionIcon(it.key)} size={18} />
            </span>
            <span className="dim__kicker">{it.title}</span>
          </div>
          <p className="dim__label">{it.dim.label}</p>
          <p className="dim__detail">{it.dim.detail}</p>
          {it.dim.later ? (
            <p className="dim__later">
              <Icon name="arrowUp" size={14} className="dim__later-icon" />
              <span>
                <strong>{it.dim.later.label}</strong> around {it.dim.later.timeLabel}{' '}
                <span className="t-meta">({it.dim.later.confidence} confidence)</span>
              </span>
            </p>
          ) : null}
          <div className="dim__foot" title={it.dim.source ? `Based on ${it.dim.source}` : undefined}>
            <ConfidenceBadge level={it.dim.confidence} />
            <span className="visually-hidden">{it.help} Open {it.key === 'sky' ? 'the weather details' : 'the hourly forecast'}.</span>
            <Icon name="chevronRight" size={16} className="dim__chev" />
          </div>
        </Link>
      ))}
    </div>
  );
}

function WhyCard({ outlook }: { outlook: NightOutlook }) {
  return (
    <Card title="Why this forecast?" headingLevel={2}>
      <ul className="reason-list">
        {outlook.reasons.map((r, i) => (
          <li key={i} className="reason" data-tone={r.tone}>
            <Icon name={FACTOR_ICON[r.factor] ?? 'info'} className="reason__icon" />
            <span>{r.text}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4">
        {outlook.changeFactors.length ? (
          <Disclosure summary="What could change this?" icon="refresh">
            <ul className="reason-list">
              {outlook.changeFactors.map((c, i) => (
                <li key={i} className="reason" data-tone="neutral">
                  <Icon name="chevronRight" className="reason__icon" />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
        <Disclosure summary="About the confidence rating" icon="info">
          <p className="muted">
            Confidence describes how reliable the inputs behind tonight’s conclusion are — data freshness, agreement between weather models, how far ahead
            we are forecasting and whether key measurements are missing. It is separate from how good the outlook is: a confident “not favourable” is common.
          </p>
          {outlook.confidenceReasons.length ? (
            <ul className="reason-list mt-3">
              {outlook.confidenceReasons.slice(0, 5).map((c, i) => (
                <li key={i} className="reason" data-tone="neutral">
                  <Icon name="chevronRight" className="reason__icon" />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Disclosure>
      </div>
    </Card>
  );
}

function ComfortCard({ outlook }: { outlook: NightOutlook }) {
  const { weather, now } = useApp();
  const prefs = usePreferences();
  const { navigate } = useRouter();
  const focus: HourAssessment | null = useMemo(() => {
    const peak = outlook.bestWindow ? outlook.hours.find((h) => h.time === outlook.bestWindow!.peak) : null;
    return peak ?? outlook.current ?? outlook.hours.find((h) => h.category !== 'too-bright') ?? outlook.hours[0] ?? null;
  }, [outlook]);
  if (!focus) return null;
  // Use live interpolated / nearby-observed currentConditions when showing "now" (or when no later peak is set),
  // so Tonight and Weather always agree on the current temperature and wind.
  const isNow = focus === outlook.current || !outlook.bestWindow;
  const cur = isNow ? currentConditions(weather, weather?.observation ?? null, now) : null;
  const fc = comfortAt(weather, new Date(focus.time), now);
  const temperature = cur?.temperature ?? fc.temperature;
  const feelsLike = cur?.feelsLike ?? fc.feelsLike;
  const windSpeed = cur?.windSpeed ?? fc.windSpeed;
  const windGust = cur?.windGust ?? fc.windGust;
  const windDirection = cur?.windDirection ?? fc.windDirection;
  const advice = isNow && cur ? comfortAdvice({ ...cur, precipitation: fc.precipitation, snowfall: fc.snowfall }) : { severity: fc.severity, messages: fc.messages };
  const windText = formatWind(windSpeed, windGust, windDirection, prefs.windUnit);
  const sourceLine =
    isNow && cur?.source && cur.observedAt
      ? cur.sourceKind === 'observed'
        ? `${cur.source}, ${ago(cur.observedAt, now)}`
        : `${cur.source}, ${formatHM(cur.observedAt, outlook.place.timezone)}`
      : null;

  return (
    <Card
      headingLevel={2}
      title={isNow ? 'Outdoors now' : `Outdoors around ${formatHM(focus.time, outlook.place.timezone)}`}
      action={
        <button type="button" className="btn btn--sm" onClick={() => navigate('/weather')}>
          Weather
        </button>
      }
    >
      {temperature === null ? (
        <p className="subtle">Weather data unavailable.</p>
      ) : (
        <div className="stack-sm">
          <div className="comfort">
            <span className="comfort__temp tabular">{temp(temperature)}</span>
            <span className="muted">Feels like {temp(feelsLike)}</span>
          </div>
          <div className="row wrap row--tight">
            {windText ? <Pill icon="wind">Wind {windText}</Pill> : null}
            {focus.sky.effectiveCloud !== null ? <Pill icon="cloud">{pct(focus.sky.effectiveCloud)} cloud</Pill> : null}
          </div>
          {advice.messages.length ? (
            <ul className="reason-list">
              {advice.messages.map((m, i) => (
                <li key={i} className="reason" data-tone={advice.severity === 'harsh' ? 'warning' : 'neutral'}>
                  <Icon name="thermometer" className="reason__icon" />
                  <span>{m}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {sourceLine ? <p className="t-meta">{sourceLine}</p> : null}
        </div>
      )}
    </Card>
  );
}
