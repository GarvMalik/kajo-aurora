/** Time formatting helpers that respect the location's IANA time zone (incl. DST). */

const fmtCache = new Map<string, Intl.DateTimeFormat>();

function fmt(tz: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = tz + JSON.stringify(opts);
  let f = fmtCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts });
    } catch {
      f = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts });
    }
    fmtCache.set(key, f);
  }
  return f;
}

/** "22:40" in the given zone. */
export function formatHM(iso: string | number | Date, tz: string): string {
  return fmt(tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

/** "Fri 27 Nov" in the given zone. */
export function formatDay(iso: string | number | Date, tz: string): string {
  return fmt(tz, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
}

/** "Fri 27 Nov, 22:40". */
export function formatDayHM(iso: string | number | Date, tz: string): string {
  return `${formatDay(iso, tz)}, ${formatHM(iso, tz)}`;
}

/** UTC offset label for the zone at the given instant, e.g. "UTC+2". */
export function utcOffsetLabel(iso: string | number | Date, tz: string): string {
  const parts = fmt(tz, { timeZoneName: 'shortOffset' }).formatToParts(new Date(iso));
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'UTC';
  return name.replace('GMT', 'UTC');
}

/** Local hour (0–23) of an instant in a zone. */
export function localHour(iso: string | number | Date, tz: string): number {
  return Number(fmt(tz, { hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso)));
}

/** Format an hour window: "22:00–01:00". */
export function formatWindow(startIso: string, endIso: string, tz: string): string {
  return `${formatHM(startIso, tz)}–${formatHM(endIso, tz)}`;
}
