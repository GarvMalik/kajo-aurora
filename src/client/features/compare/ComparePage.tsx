import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { useApp } from '../../context.ts';
import type { NightOutlook, Place, WeatherInputs } from '../../../engine/types.ts';
import { buildNightOutlook, ACTIVITY_LABEL, RECOMMENDATION_LABEL } from '../../../engine/outlook.ts';
import { formatWindow } from '../../../engine/time.ts';
import { comfortAt } from '../../../engine/weather/comfort.ts';
import { api, privatePoint } from '../../lib/api.ts';
import { placeById } from '../../../shared/regions.ts';
import { Card, CategoryMeter, ConfidenceBadge, Section } from '../../components/ui.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Link } from '../../lib/router.tsx';
import { pct, temp } from '../../lib/format.ts';
import { usePreferences } from '../../state/store.ts';
import { selectPlace, toggleFavouriteWithFeedback } from '../../lib/actions.ts';

const DEFAULT_COMPARE = ['fi-tampere', 'fi-rovaniemi', 'fi-inari'];

const REC_RANK: Record<string, number> = { 'go-out': 6, improving: 5, 'keep-watching': 4, 'low-chance': 3, 'not-favourable': 2, 'too-bright': 1, 'no-data': 0 };
const CAT_RANK: Record<string, number> = { 'highly-promising': 5, promising: 4, moderate: 3, low: 2, 'very-low': 1, unknown: 0 };
const CONF_RANK: Record<string, number> = { high: 3, medium: 2, low: 1, insufficient: 0 };

/** Best-first ordering: recommendation, then outlook category, then confidence, then less cloud. */
function outlookScore(o: NightOutlook | null): number[] {
  if (!o) return [-1, -1, -1, -101];
  const cat = o.probability.kind === 'category' ? o.probability.category : 'unknown';
  const peak = o.bestWindow ? o.hours.find((h) => h.time === o.bestWindow!.peak) : o.current;
  return [REC_RANK[o.recommendation] ?? 0, CAT_RANK[cat] ?? 0, CONF_RANK[o.confidence] ?? 0, -(peak?.sky.effectiveCloud ?? 100)];
}
function byBest(a: { outlook: NightOutlook | null }, b: { outlook: NightOutlook | null }): number {
  const sa = outlookScore(a.outlook);
  const sb = outlookScore(b.outlook);
  for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return sb[i]! - sa[i]!;
  return 0;
}

function useComparePlaces(limit: number): Place[] {
  const { place } = useApp();
  const prefs = usePreferences();
  return useMemo(() => {
    const base = prefs.favourites.length ? prefs.favourites : DEFAULT_COMPARE.map((id) => placeById(id)).filter((p): p is Place => !!p);
    const list = [place, ...base.filter((p) => p.id !== place.id)];
    return list.slice(0, limit);
  }, [place, prefs.favourites, limit]);
}

function useCompareOutlooks(places: Place[]): { place: Place; outlook: NightOutlook | null; weather: WeatherInputs | null; loading: boolean; failed: boolean; receivedAt: number | null }[] {
  const { spaceWeather, now, sources: appSources } = useApp();
  // Space-weather provenance applies to every place; weather provenance is per place.
  const spaceSources = appSources.filter((s) => s.provider === 'NOAA SWPC' || s.id === 'fmi-magnetometers');
  const queries = useQueries({
    queries: places.map((p) => {
      const q = privatePoint(p);
      return { queryKey: ['weather', q.lat, q.lon], queryFn: ({ signal }: { signal: AbortSignal }) => api.weather(q, signal), staleTime: 10 * 60_000, refetchInterval: 15 * 60_000 };
    }),
  });
  const minute = Math.floor(now.getTime() / 60_000);
  const dataKey = queries.map((q) => `${q.dataUpdatedAt}:${q.status}`).join(',');
  return useMemo(
    () =>
      places.map((p, i) => {
        const q = queries[i];
        const wx = q?.data?.data.weather ?? null;
        const outlook =
          q?.isLoading || (!wx && !spaceWeather)
            ? null
            : buildNightOutlook({ place: p, now: new Date(minute * 60_000), spaceWeather, weather: wx, sources: [...spaceSources, ...(wx?.statuses ?? [])] });
        return { place: p, outlook, weather: wx, loading: !!q?.isLoading, failed: !!q?.isError && !wx, receivedAt: q?.data?.receivedAt ?? null };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [places, dataKey, spaceWeather, minute, spaceSources.length],
  );
}

/** Compact comparison on the Tonight page. */
export function ComparePreview() {
  const places = useComparePlaces(4);
  const rows = useCompareOutlooks(places);
  const { place } = useApp();
  const others = rows.filter((r) => r.place.id !== place.id);
  if (others.length === 0) return null;
  return (
    <Section title="Compare places" id="compare-preview" action={<Link to="/compare" className="btn btn--sm">Full comparison</Link>}>
      <div className="compare-strip">
        {rows.map((r) => (
          <button key={r.place.id} type="button" className={`compare-tile ${r.place.id === place.id ? 'is-active' : ''}`} onClick={() => selectPlace(r.place, { scrollTop: true })} aria-label={`Show ${r.place.name}`}>
            <span className="compare-tile__name">{r.place.name}</span>
            {r.outlook ? (
              <>
                <span className="compare-tile__rec" data-rec={r.outlook.recommendation}>
                  {RECOMMENDATION_LABEL[r.outlook.recommendation]}
                </span>
                <CategoryMeter category={r.outlook.probability.kind === 'category' ? r.outlook.probability.category : 'unknown'} label={false} />
                <span className="t-meta">
                  {ACTIVITY_LABEL[r.outlook.dimensions.activity.level as keyof typeof ACTIVITY_LABEL] ?? '—'} activity, {r.outlook.dimensions.sky.label.toLowerCase()}
                </span>
              </>
            ) : (
              <span className="subtle">{r.failed ? 'Unavailable' : 'Loading…'}</span>
            )}
          </button>
        ))}
      </div>
    </Section>
  );
}

export function ComparePage() {
  const { now, place } = useApp();
  const [limit] = useState(13); // current place + up to 12 saved places
  const [order, setOrder] = useState<'best' | 'mine'>('best');
  const places = useComparePlaces(limit);
  const unsorted = useCompareOutlooks(places);
  const rows = useMemo(() => (order === 'best' ? [...unsorted].sort(byBest) : unsorted), [unsorted, order]);
  const prefs = usePreferences();
  const open = (p: Place) => selectPlace(p, { openTonight: true });

  return (
    <div className="page">
      <div className="stack-sm">
        <span className="eyebrow">Compare</span>
        <h1 className="page-title">Where is it best tonight?</h1>
        <p className="page-intro">
          Your current location and {prefs.favourites.length ? 'saved places' : 'three example places (save your own with the star in the location picker)'}, side by side.
        </p>
      </div>
      <div className="row wrap" style={{ marginTop: 'var(--s-5)' }}>
        <div className="segmented" role="group" aria-label="Sort places">
          <button type="button" aria-pressed={order === 'best'} onClick={() => setOrder('best')}>
            Best tonight
          </button>
          <button type="button" aria-pressed={order === 'mine'} onClick={() => setOrder('mine')}>
            My order
          </button>
        </div>
      </div>

      <ol className="compare-cards" aria-label="Places, ranked">
        {rows.map(({ place: p, outlook: o, weather, failed }, rank) => {
          const peak = o?.bestWindow ? o.hours.find((h) => h.time === o.bestWindow!.peak) : (o?.current ?? o?.hours.find((h) => h.category !== 'too-bright'));
          const c = peak ? comfortAt(weather, new Date(peak.time), now) : null;
          const saved = prefs.favourites.some((f) => f.id === p.id);
          return (
            <li key={p.id} className="compare-card" aria-current={p.id === place.id ? 'true' : undefined}>
              <button type="button" className={`compare-tile compare-card__main ${p.id === place.id ? 'is-active' : ''}`} onClick={() => open(p)} aria-label={`Open tonight’s outlook for ${p.name}`}>
                <span className="row" style={{ justifyContent: 'space-between', gap: 'var(--s-2)' }}>
                  <span className="compare-tile__name">
                    {order === 'best' && o ? <span className="subtle tabular">{rank + 1}. </span> : null}
                    {p.name}
                    {p.id === place.id ? <span className="t-meta"> (current)</span> : null}
                  </span>
                  {o ? <span className="compare-tile__rec" data-rec={o.recommendation}>{RECOMMENDATION_LABEL[o.recommendation]}</span> : null}
                </span>
                {o ? (
                  <>
                    <CategoryMeter category={o.probability.kind === 'category' ? o.probability.category : 'unknown'} label={false} />
                    <span className="t-meta">
                      {o.dimensions.activity.label}, {pct(peak?.sky.effectiveCloud)} cloud
                    </span>
                    {o.bestWindow || c ? (
                      <span className="t-meta">
                        {[o.bestWindow ? `Best ${formatWindow(o.bestWindow.start, o.bestWindow.end, p.timezone)}` : null, c ? temp(c.temperature) : null].filter(Boolean).join(', ')}
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="subtle">{failed ? 'Unavailable' : 'Loading…'}</span>
                )}
              </button>
              <button type="button" className="btn btn--ghost btn--icon" onClick={() => toggleFavouriteWithFeedback(p)} aria-pressed={saved} aria-label={`Saved place: ${p.name}`}>
                <Icon name="star" size={16} fill={saved ? 'currentColor' : 'none'} />
              </button>
            </li>
          );
        })}
      </ol>

      <div className="table-wrap compare-table-wrap" tabIndex={0} role="region" aria-label="Comparison table" style={{ marginTop: 'var(--s-4)' }}>
        <table className="table compare-table">
          <caption className="visually-hidden">Tonight’s outlook compared across places</caption>
          <thead>
            <tr>
              <th scope="col">Place</th>
              <th scope="col">Recommendation</th>
              <th scope="col">Outlook</th>
              <th scope="col">Activity</th>
              <th scope="col" title="Effective cloud cover during the best hour">Cloud</th>
              <th scope="col">Best window</th>
              <th scope="col">Temp.</th>
              <th scope="col">Confidence</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ place: p, outlook: o, weather, failed }) => {
              const peak = o?.bestWindow ? o.hours.find((h) => h.time === o.bestWindow!.peak) : (o?.current ?? o?.hours.find((h) => h.category !== 'too-bright'));
              const c = peak ? comfortAt(weather, new Date(peak.time), now) : null;
              const tRounded = c && c.temperature !== null ? Math.round(c.temperature) : null;
              const fRounded = c && c.feelsLike !== null ? Math.round(c.feelsLike) : null;
              const fmtShort = (v: number) => (v < 0 ? `−${Math.abs(v)}°` : `${v}°`);
              return (
                <tr key={p.id} aria-current={p.id === place.id ? 'true' : undefined}>
                  <th scope="row" className="compare-table__place">
                    <span className="row compare-table__place-row">
                      <button type="button" className="link-btn compare-table__place-btn" onClick={() => open(p)}>
                        {p.name}
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost compare-table__star"
                        onClick={() => toggleFavouriteWithFeedback(p)}
                        aria-pressed={prefs.favourites.some((f) => f.id === p.id)}
                        aria-label={`Saved place: ${p.name}`}
                      >
                        <Icon name="star" size={14} fill={prefs.favourites.some((f) => f.id === p.id) ? 'currentColor' : 'none'} />
                      </button>
                      {p.id === place.id ? <span className="subtle compare-table__current">current</span> : null}
                    </span>
                  </th>
                  {o ? (
                    <>
                      <td>
                        <span className="compare-tile__rec" data-rec={o.recommendation}>{RECOMMENDATION_LABEL[o.recommendation]}</span>
                      </td>
                      <td>
                        <CategoryMeter category={o.probability.kind === 'category' ? o.probability.category : 'unknown'} />
                      </td>
                      <td>{o.dimensions.activity.label}</td>
                      <td>{pct(peak?.sky.effectiveCloud)}</td>
                      <td className="tabular">{o.bestWindow ? formatWindow(o.bestWindow.start, o.bestWindow.end, p.timezone) : '—'}</td>
                      <td className="tabular" title={c ? `Feels like ${temp(c.feelsLike)}` : undefined}>
                        {tRounded !== null ? (
                          <span className="compare-table__temp">
                            <span>{fmtShort(tRounded)}</span>
                            {fRounded !== null && fRounded !== tRounded ? <span className="subtle compare-table__feels">feels {fmtShort(fRounded)}</span> : null}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <ConfidenceBadge level={o.confidence} />
                      </td>
                    </>
                  ) : (
                    <td colSpan={7} className="subtle">
                      {failed ? 'Unavailable — weather data could not be loaded for this place.' : 'Loading…'}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Card className="card--quiet" headingLevel={2} title="Same rules everywhere" as="div" style={{ marginTop: 'var(--s-6)' }}>
        <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
          Every place uses the same space-weather data, but activity is evaluated at each latitude and the sky forecast is fetched separately. A place further
          north usually has stronger activity; whether you can see it still depends on its clouds.
        </p>
      </Card>
    </div>
  );
}
