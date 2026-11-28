import { useApp } from '../../context.ts';
import { Card, ConfidenceBadge, Pill } from '../../components/ui.tsx';
import { Icon } from '../../components/Icon.tsx';
import { Link } from '../../lib/router.tsx';
import { categoryLabel } from '../../lib/format.ts';
import { selectPlace } from '../../lib/actions.ts';
import { useCloudGap } from './useCloudGap.ts';

export function CloudGapCard({ compact = false }: { compact?: boolean }) {
  const { place } = useApp();
  const { result, loading, unavailable } = useCloudGap();
  return (
    <Card headingLevel={2} title="Clearer skies nearby?" action={compact ? <Link to="/map" className="btn btn--sm">Map</Link> : undefined}>
      {unavailable ? (
        <p className="subtle">{unavailable}</p>
      ) : loading || !result ? (
        <p className="subtle">Checking regional cloud forecasts…</p>
      ) : (
        <div className="stack-sm">
          <p className={result.status === 'suggestions' ? '' : 'muted'} style={{ fontSize: 'var(--fs-sm)' }}>
            {result.summary}
          </p>
          {result.candidates.map((c) => (
            <div key={c.place.id} className="gap-row">
              <div className="stack-sm" style={{ gap: 2 }}>
                <span style={{ fontWeight: 600 }}>
                  {c.place.name} <span className="t-meta">({c.distanceKm} km {c.direction})</span>
                </span>
                <span className="t-meta">
                  ≈{c.cloud} % cloud vs {c.homeCloud} % at {place.name}
                </span>
                <span className="t-meta">
                  Outlook: {categoryLabel(c.category).toLowerCase()}
                </span>
                <span className="row wrap" style={{ gap: 6 }}>
                  {c.speculative ? <Pill tone="warning">speculative</Pill> : null}
                  <ConfidenceBadge level={c.confidence} />
                </span>
                {c.safetyNotes.map((n) => (
                  <span key={n} className="subtle" style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 'var(--fs-xs)' }}>
                    <Icon name="alert" size={13} style={{ flex: 'none', marginTop: 2 }} /> <span>{n}</span>
                  </span>
                ))}
              </div>
              <button type="button" className="btn btn--sm" onClick={() => selectPlace(c.place, { scrollTop: true })} aria-label={`Show the outlook for ${c.place.name}`}>
                View
              </button>
            </div>
          ))}
          {result.status === 'suggestions' ? (
            <p className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>
              Straight-line distances; roads are longer. Check road conditions (Fintraffic) and never drive tired or in unsafe weather — clouds can change faster than forecast.
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
}
