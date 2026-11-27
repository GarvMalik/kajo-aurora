import { Card, Notice, Section } from '../../components/ui.tsx';
import { Icon } from '../../components/Icon.tsx';

const START_POINTS = [
  { scene: 'Faint, slow arc', shutter: '10–20 s', iso: '1600–3200', aperture: 'f/1.4–f/2.8', note: 'Longer exposures gather faint light; stars start to trail beyond ~20 s with wide lenses.' },
  { scene: 'Moderate, gently moving', shutter: '4–10 s', iso: '1600–3200', aperture: 'f/1.8–f/2.8', note: 'Shorter exposures keep curtain structure visible.' },
  { scene: 'Bright, fast-moving curtains', shutter: '0.5–4 s', iso: '800–3200', aperture: 'widest', note: 'Short exposures freeze rays and corona; raise ISO rather than lengthening the shutter.' },
  { scene: 'Bright Moon or town glow', shutter: '2–8 s', iso: '400–1600', aperture: 'f/2.8–f/4', note: 'Less sensitivity avoids a washed-out sky; check the histogram.' },
];

export function GuidePage() {
  return (
    <div className="page">
      <div className="stack-sm">
        <span className="eyebrow">Guide</span>
        <h1 className="page-title">Seeing and photographing aurora</h1>
        <p className="page-intro">
          Practical starting points — not a universal recipe. The right settings depend on how bright and fast the aurora is, your equipment, the Moon and any
          nearby lights. Take a test shot, look at it, adjust.
        </p>
        <nav className="anchor-pills" aria-label="On this page">
          <a href="#before">Before you go</a>
          <a href="#phone">Smartphones</a>
          <a href="#camera">Mirrorless & DSLR</a>
        </nav>
      </div>

      <Section title="Before you go" id="before">
        <div className="grid-3">
          <Card eyebrow="Dark adaptation" title="Give your eyes 15–20 minutes">
            <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
              Avoid white screens and torches. Kajo’s night-vision mode (the Night mode button at the top of every page) turns the app red to protect your dark-adapted eyes.
            </p>
          </Card>
          <Card eyebrow="Where to look" title="Usually north">
            <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
              In southern and central Finland aurora is mostly low on the northern horizon, so find an open view north (a lake shore or field) away from
              streetlights. In Lapland it can fill the whole sky.
            </p>
          </Card>
          <Card eyebrow="Stay safe" title="Cold, roads and ice">
            <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
              Dress for standing still, not walking. Never stop on a road or walk onto lake ice you cannot verify. Tell someone where you are going.
            </p>
          </Card>
        </div>
      </Section>

      <Section title="Smartphones" id="phone">
        <Card>
          <ul className="reason-list">
            {[
              'Use Night mode (most recent phones) and set the longest exposure it offers (often 3–30 s).',
              'Steady the phone: a small tripod, or lean it against something. Even night mode blurs if handheld for long exposures.',
              'Turn off flash. Tap to focus on a distant light or the horizon; if available, use Pro/Manual mode with focus at infinity.',
              'Phone cameras often show aurora that is too faint for your eyes — that is the camera, not a mistake in your eyes.',
              'If the picture looks orange or green-tinted, set white balance around 3500–4000 K in Pro mode or adjust later.',
            ].map((t) => (
              <li key={t} className="reason" data-tone="neutral">
                <Icon name="check" className="reason__icon" />
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      <Section title="Mirrorless and DSLR" id="camera" intro="Manual mode, RAW files, tripod. Wide, fast lenses (14–24 mm, f/1.4–f/2.8) work best.">
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Scrollable table">
          <table className="table">
            <caption className="visually-hidden">Starting settings by aurora brightness</caption>
            <thead>
              <tr>
                <th scope="col">Aurora</th>
                <th scope="col">Shutter</th>
                <th scope="col">ISO</th>
                <th scope="col">Aperture</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {START_POINTS.map((r) => (
                <tr key={r.scene}>
                  <th scope="row">{r.scene}</th>
                  <td>{r.shutter}</td>
                  <td>{r.iso}</td>
                  <td>{r.aperture}</td>
                  <td style={{ whiteSpace: 'normal', minWidth: 240 }} className="muted">
                    {r.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid-2" style={{ marginTop: 'var(--s-4)' }}>
          <Card title="Focus" eyebrow="Most common failure">
            <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
              Switch to manual focus. Use live view, magnify a bright star and turn the ring until it is smallest. Lens “∞” marks are often not exactly
              infinity. Tape the ring once set — cold can shift it.
            </p>
          </Card>
          <Card title="Stability, white balance, composition" eyebrow="Details">
            <p className="muted" style={{ fontSize: 'var(--fs-sm)' }}>
              Use a sturdy tripod and a 2-second timer or remote. Start with white balance around 3500–4000 K (or shoot RAW and decide later). Include a
              foreground — trees, a cabin, a fell — and keep the horizon level. Batteries drain fast in the cold: keep spares in an inner pocket.
            </p>
          </Card>
        </div>
        <div style={{ marginTop: 'var(--s-4)' }}>
          <Notice>
            Rule of thumb for star trailing: maximum exposure ≈ 300 ÷ (focal length × crop factor) seconds. With a 14 mm full-frame lens that is about 20 s.
          </Notice>
        </div>
      </Section>
    </div>
  );
}
