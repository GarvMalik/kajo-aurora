export function PrivacyPage() {
  return (
    <div className="page">
      <div className="stack-sm">
        <span className="eyebrow">Privacy policy</span>
        <h1 className="page-title">What Kajo does with your data</h1>
        <p className="page-intro">Short version: as little as possible, and nothing hidden.</p>
      </div>
      <div className="prose" style={{ marginTop: 'var(--s-6)' }}>
        <h2>No accounts, no tracking</h2>
        <p>Kajo has no user accounts, no advertising, no analytics scripts and no tracking cookies. The app works without telling us who you are.</p>
        <h2>Your location</h2>
        <ul>
          <li>Your browser’s location is used only if you press “Use my current location” and grant permission.</li>
          <li>The position is rounded on your device to about 1 km before anything is sent, and rounded again to about 5 km on our server.</li>
          <li>Weather providers (MET Norway, Open-Meteo, FMI) receive only that rounded point from our server — never your IP address or exact position.</li>
          <li>Kajo does not store your location on a server. Saved places live in your browser’s local storage.</li>
        </ul>
        <h2>What is stored on your device</h2>
        <p>Saved and recent places, settings, your sighting log, forecast history and notification bookkeeping. You can export or delete all of it in Settings.</p>
        <h2>Server logs</h2>
        <p>
          The hosting provider (Cloudflare) processes requests to deliver the site and may keep short-lived operational logs, including IP addresses, under
          its own privacy policy. Kajo does not write IP addresses to its own storage. Rate limiting uses IP addresses in memory only.
        </p>
        <h2>Optional community reports</h2>
        <p>
          If this deployment enables community reports and you choose to share a sighting, we store: observation time, whether you saw aurora,
          naked-eye or camera, intensity, and — only if you attach it — a location cell of about 10 km. No account, device identifier or IP address is
          stored with it.
        </p>
        <h2>Place search</h2>
        <p>Search runs offline on your device. If you choose “Search online”, the typed text is sent via our server to the Open-Meteo geocoding service.</p>
        <h2>Notifications</h2>
        <p>Notifications are generated on your device. No push subscription is stored on any server.</p>
        <h2>Contact</h2>
        <p>Questions about privacy can be sent to the operator of this deployment (see the repository README for contact details).</p>
      </div>
    </div>
  );
}
