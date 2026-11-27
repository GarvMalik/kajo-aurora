import { useApp } from '../../context.ts';
import { PARAMS } from '../../../engine/parameters.ts';
import { CALIBRATION_POLICY, currentCalibration } from '../../../engine/calibration/registry.ts';
import { Card, Disclosure, Notice, Section, SourceChips } from '../../components/ui.tsx';
import { Link } from '../../lib/router.tsx';

export function SciencePage() {
  const { sources, now } = useApp();
  const cal = currentCalibration();
  const t = PARAMS.outlook.categoryThresholds;
  return (
    <div className="page">
      <div className="stack-sm">
        <span className="eyebrow">Science</span>
        <h1 className="page-title">How Kajo forecasts</h1>
        <p className="page-intro">
          Three separate questions, answered separately and only then combined: Is there aurora activity at your latitude? Can you see the sky? Is it dark
          enough? A strong aurora never overrides an overcast sky.
        </p>
        <nav className="anchor-pills" aria-label="On this page">
          <a href="#combine">Combining</a>
          <a href="#probability">Why no %</a>
          <a href="#confidence">Confidence</a>
          <a href="#validation">Validation</a>
          <a href="#limits">Limitations</a>
          <a href="#sources">Data sources</a>
        </nav>
      </div>

      <div className="grid-3" style={{ marginTop: 'var(--s-6)' }}>
        <Card headingLevel={2} eyebrow="A · Aurora activity" title="Space weather at your latitude">
          <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
            The next hour uses NOAA’s OVATION model, driven by solar wind measured ~1.5 million km upstream. We scan every OVATION cell within
            line of sight (up to ~1 000 km) and weight it by how high above your horizon it would appear. In Finland we cross-check with FMI ground
            magnetometers. Later hours use NOAA’s 3-hourly Kp forecast through a statistical oval model.
          </p>
        </Card>
        <Card headingLevel={2} eyebrow="B · Sky visibility" title="Clouds, fog and precipitation">
          <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
            Up to four weather models (MET Norway MEPS 2.5 km, MET Nordic 1 km, ECMWF, ICON) plus the nearest FMI station. Low and mid cloud count fully;
            thin high cloud counts {Math.round(PARAMS.clouds.highCloudOpacity * 100)} %. Model disagreement lowers confidence instead of being averaged away.
          </p>
        </Card>
        <Card headingLevel={2} eyebrow="C · Darkness" title="Twilight and moonlight">
          <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
            Calculated precisely for your coordinates (astronomy-engine). Aurora becomes visible once the Sun is about 6° below the horizon and the sky is
            fully usable from about 15° below. A bright, high Moon reduces the outlook by up to {Math.round(PARAMS.darkness.moonMaxPenalty * 100)} %.
          </p>
        </Card>
      </div>

      <Section title="Combining the three" id="combine">
        <Card>
          <p className="formula" aria-label="Favourability equals activity times clear sky times darkness times moonlight">
            F = <span>activity</span> × <span>clear sky</span> × <span>darkness</span> × <span>moonlight</span>
          </p>
          <p className="muted" style={{ fontSize: 'var(--fs-sm)', marginTop: 'var(--s-3)' }}>
            Multiplying means every condition is necessary. Space weather and tropospheric weather are physically independent, so once each factor is
            calibrated as a probability their product would itself be a probability. Today the factors are informed estimates, so F is shown only as an
            outlook category:
          </p>
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Category thresholds" style={{ marginTop: 'var(--s-4)' }}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col">Experimental index F</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Very low</td><td>&lt; {t.low}</td></tr>
                <tr><td>Low</td><td>{t.low} – {t.moderate}</td></tr>
                <tr><td>Moderate</td><td>{t.moderate} – {t.promising}</td></tr>
                <tr><td>Promising</td><td>{t.promising} – {t.highlyPromising}</td></tr>
                <tr><td>Highly promising</td><td>≥ {t.highlyPromising}</td></tr>
              </tbody>
            </table>
          </div>
        </Card>
      </Section>

      <Section title="Why no percentage?" id="probability">
        <Notice tone={cal.status === 'established' ? 'info' : 'warning'}>
          {cal.status === 'established' ? `A calibrated model is active (${cal.model.sampleSize} verified forecasts).` : cal.message}
        </Notice>
        <div className="prose" style={{ marginTop: 'var(--s-4)' }}>
          <p>
            A number like “64 %” claims that, over many similar nights, aurora was seen about 64 times in 100. Nobody can know that without comparing past
            forecasts with what was actually observed. NOAA’s OVATION values describe modelled aurora intensity overhead — not the chance that a person in
            Tampere sees aurora through their local weather.
          </p>
          <p>
            Kajo will only show a percentage once its calibration gate is met: at least {CALIBRATION_POLICY.minSamples} verified forecast–outcome pairs
            from {CALIBRATION_POLICY.minNights}+ nights, an expected calibration error ≤ {CALIBRATION_POLICY.maxExpectedCalibrationError}, and positive skill
            against climatology on held-out later data.
          </p>
        </div>
      </Section>

      <Section title="Confidence is separate" id="confidence">
        <div className="prose">
          <p>
            Confidence describes how much the inputs behind a conclusion can be trusted: whether data are present and recent, whether weather models
            agree, how far ahead we are forecasting, and whether NOAA’s model is running on live solar wind or a fallback. A negative outlook can be
            highly confident (thick cloud that every model agrees on), while a promising one tomorrow is low confidence by nature.
          </p>
          <ul>
            <li><strong>High</strong> — fresh data, models agree, short horizon.</li>
            <li><strong>Medium</strong> — one model only, partial cloud, a stale input, or a few hours ahead.</li>
            <li><strong>Low</strong> — models disagree, outdated data, or relying on the 3-hour Kp forecast.</li>
            <li><strong>Insufficient data</strong> — a required input is missing.</li>
          </ul>
        </div>
      </Section>

      <Section title="Historical validation" id="validation">
        <div className="prose">
          <p>
            <strong>Historical accuracy not yet established.</strong> The validation framework is implemented (Brier score, reliability diagrams,
            discrimination, horizon-specific scores, time-ordered splits and an automatic data-leakage check), and an optional archive records forecast
            inputs exactly as they were available. Verification targets are component-wise: FMI cloud observations for the sky forecast, FMI magnetometer
            thresholds for activity, and — with care — voluntary sighting reports.
          </p>
          <p>
            <strong>First component check:</strong> for 24-hour-ahead cloud forecasts at five Finnish stations in November 2026
            (1 420 dark hours, archived forecasts compared with FMI observations), the multi-model cloud estimate Kajo uses scored a
            Brier skill of +0.50 against climatology with small calibration error — better than either model alone. That is
            one component over one month, not the accuracy of the full outlook.
          </p>
          <p>
            Sighting reports are presence-biased: people report what they saw far more often than what they did not. A missing report is treated as
            unknown, never as “no aurora”, and reports are never the only validation data.
          </p>
        </div>
      </Section>

      <Section title="Limitations" id="limits">
        <div className="prose">
          <ul>
            <li>The Kp-based model is tuned to reproduce widely used rules of thumb for Finland; it is not statistically fitted yet.</li>
            <li>Magnetic latitude uses a centred-dipole approximation (IGRF-14), which differs by up to ~1° from corrected geomagnetic coordinates.</li>
            <li>Substorms are not predictable more than ~1 hour ahead; later hours describe typical, not specific, behaviour.</li>
            <li>Partial cloud is hard to forecast at a point; local gaps may open or close.</li>
            <li>Light pollution is not modelled. City lights hide faint aurora — get away from streetlights when you can.</li>
          </ul>
        </div>
      </Section>

      <Section title="Live data sources" id="sources" intro="Each source shows the time its data refers to, or when our server retrieved it.">
        <SourceChips sources={sources} now={now} />
        <div style={{ marginTop: 'var(--s-4)' }}>
          <Disclosure summary="Providers, licences and attribution" icon="book">
            <div className="prose">
              <ul>
                <li><strong>NOAA SWPC</strong> — OVATION aurora model, real-time solar wind (SOLAR-1/IMAP/ACE), Kp observed and forecast, alerts. US public domain.</li>
                <li><strong>Finnish Meteorological Institute</strong> — IMAGE magnetometers and weather observations. CC BY 4.0.</li>
                <li><strong>MET Norway</strong> — Locationforecast (MetCoOp MEPS). NLOD 2.0 / CC BY 4.0: “Data from MET Norway”.</li>
                <li><strong>Open-Meteo</strong> — MET Nordic, ECMWF IFS and DWD ICON forecasts and geocoding (GeoNames). CC BY 4.0; free tier for non-commercial use.</li>
                <li><strong>OpenFreeMap / OpenStreetMap</strong> — map tiles. © OpenStreetMap contributors (ODbL).</li>
                <li><strong>astronomy-engine</strong> (MIT) — Sun and Moon positions.</li>
              </ul>
            </div>
          </Disclosure>
        </div>
        <p className="subtle" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--s-4)' }}>
          The full methodology is in FORECAST_METHODOLOGY.md and DATA_SOURCES_AND_LICENSING.md in the source repository. See also the{' '}
          <Link to="/guide">viewing guide</Link>.
        </p>
      </Section>
    </div>
  );
}
