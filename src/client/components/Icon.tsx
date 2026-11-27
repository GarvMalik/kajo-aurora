import { useId, type SVGProps } from 'react';

/**
 * Kajo icon set — 24×24 grid, 1.6 px round strokes, drawn for clarity at 16–24 px.
 * Icons are decorative by default (aria-hidden); pass `title` to expose a label.
 */
const PATHS: Record<string, string> = {
  pin: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z M12 12.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8Z',
  search: 'M10.8 18.2a7.4 7.4 0 1 0 0-14.8 7.4 7.4 0 0 0 0 14.8Z M16.2 16.2 21 21',
  locate: 'M12 19.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M12 14.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2Z',
  star: 'm12 3.4 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8L3.5 9.6l5.9-.8L12 3.4Z',
  chevronDown: 'm6 9 6 6 6-6',
  chevronRight: 'm9 6 6 6-6 6',
  chevronLeft: 'm15 6-6 6 6 6',
  close: 'M6 6l12 12 M18 6 6 18',
  refresh: 'M20 11.5A8 8 0 0 0 6.1 6.3L4 8.4 M4 4v4.4h4.4 M4 12.5a8 8 0 0 0 13.9 5.2l2.1-2.1 M20 20v-4.4h-4.4',
  sun: 'M12 16.2a4.2 4.2 0 1 0 0-8.4 4.2 4.2 0 0 0 0 8.4Z M12 2.5v2 M12 19.5v2 M4.6 4.6 6 6 M18 18l1.4 1.4 M2.5 12h2 M19.5 12h2 M4.6 19.4 6 18 M18 6l1.4-1.4',
  moon: 'M20 14.6A8.2 8.2 0 0 1 9.4 4a8.2 8.2 0 1 0 10.6 10.6Z',
  cloud: 'M7.5 18.5h9.8a3.9 3.9 0 0 0 .5-7.8 5.6 5.6 0 0 0-10.9 1.3A3.3 3.3 0 0 0 7.5 18.5Z',
  aurora: 'M3 17c3-1 4-6 6.5-6S12 15 14.5 15 17.5 8 21 7 M3 21c4-1.2 6-4 9-4s5 2 9 1.5 M5 12.5c1.5-3 3-7.5 5.5-7.5',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z M12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z',
  compass: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z m3.5-12.5-2 5-5 2 2-5 5-2Z',
  thermometer: 'M14 14.8V5a2 2 0 1 0-4 0v9.8a3.5 3.5 0 1 0 4 0Z M12 9v7',
  wind: 'M3 8.5h11a2.5 2.5 0 1 0-2.5-2.5 M3 12.5h15a2.5 2.5 0 1 1-2.5 2.5 M3 16.5h7',
  snow: 'M12 3v18 M4.2 7.5l15.6 9 M4.2 16.5l15.6-9 M9.5 4.5 12 6l2.5-1.5 M9.5 19.5 12 18l2.5 1.5',
  drop: 'M12 3.5s6 6.3 6 10.5a6 6 0 0 1-12 0c0-4.2 6-10.5 6-10.5Z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 11v5.5 M12 7.6v.2',
  alert: 'M10.3 4.2 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z M12 9.5v4.5 M12 17.2v.2',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z M12 7v5l3.2 2',
  bell: 'M6 16.5V11a6 6 0 1 1 12 0v5.5l1.5 2h-15L6 16.5Z M10 20.5a2.2 2.2 0 0 0 4 0',
  camera: 'M4 7.5h3l1.6-2.5h6.8L17 7.5h3a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5Z M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
  sliders: 'M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M20 18h0 M16 4v4 M10 10v4 M18 16v4',
  map: 'm9 4.5-5.5 2v13l5.5-2 6 2 5.5-2v-13l-5.5 2-6-2Z M9 4.5v13 M15 6.5v13',
  layers: 'm12 3.5 9 5-9 5-9-5 9-5Z M3 13l9 5 9-5 M3 17.2l9 5 9-5',
  timeline: 'M3 19.5h18 M5 16v-4 M9 16V8 M13 16v-6 M17 16V5 M21 16v-2',
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z M4 20.5A2.5 2.5 0 0 0 6.5 23H20 M8 7.5h8',
  home: 'M3.5 11 12 4l8.5 7 M5.5 9.5V20h13V9.5',
  plus: 'M12 5v14 M5 12h14',
  trash: 'M4 7h16 M9.5 7V4.5h5V7 M6.5 7l1 13h9l1-13',
  offline: 'M2 2l20 20 M8.5 16.5a5 5 0 0 1 7 0 M5 12.8a10 10 0 0 1 5-2.6 M14.5 10.3a10 10 0 0 1 4.5 2.5 M2 9.3a15 15 0 0 1 4.3-2.8 M11 5.5a15 15 0 0 1 11 3.8 M12 20.2v.1',
  shield: 'M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6L12 3Z',
  route: 'M6 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M18 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z M8.5 17h6a3 3 0 0 0 0-6h-5a3 3 0 0 1 0-6h6',
  arrowUp: 'M12 20V5 m-6 6 6-6 6 6',
  sparkle: 'M12 3v4 M12 17v4 M3 12h4 M17 12h4 M6 6l2.5 2.5 M15.5 15.5 18 18 M6 18l2.5-2.5 M15.5 8.5 18 6',
  scope: 'M3 18h18 M6 18l3-9 3 5 3-8 3 12',
  download: 'M12 4v11 m-5-5 5 5 5-5 M4.5 19.5h15',
  nightVision: 'M2.5 10.5A2.5 2.5 0 0 1 5 8h14a2.5 2.5 0 0 1 2.5 2.5v3A2.5 2.5 0 0 1 19 16h-3.2l-2-2.2h-3.6l-2 2.2H5a2.5 2.5 0 0 1-2.5-2.5v-3Z M7.5 13.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z M16.5 13.4a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8Z M12 4.5v1.5',
};

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 20,
  title,
  className,
  ...rest
}: { name: IconName; size?: number; title?: string } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  const d = PATHS[name] ?? PATHS.info!;
  const filled = name === 'star' && rest.fill === 'currentColor';
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      className={className}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      <path d={d} fill={filled ? 'currentColor' : 'none'} />
    </svg>
  );
}

/**
 * Kajo logo mark — "luminous auroral curtain over a northern horizon, with Polaris".
 * A glass-like night squircle, a soft horizon glow (kajo), an auroral curtain with a crisp
 * bright lower edge (as real aurora has), a curved horizon and a four-point North Star.
 * Colours are CSS tokens only, so the mark turns red in night-vision mode automatically.
 */
export function LogoMark({ size = 30 }: { size?: number }) {
  const uid = useId().replace(/:/g, '');
  const id = (n: string) => `${uid}-${n}`;
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" className="logo__mark">
      <defs>
        <clipPath id={id('clip')}>
          <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" />
        </clipPath>
        <linearGradient id={id('sky')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--c-bg)" />
          <stop offset="1" stopColor="var(--c-surface-2)" />
        </linearGradient>
        <radialGradient id={id('glow')} cx="0.46" cy="0.72" r="0.62">
          <stop offset="0" stopColor="var(--c-aurora)" stopOpacity="0.32" />
          <stop offset="0.55" stopColor="var(--c-ice)" stopOpacity="0.1" />
          <stop offset="1" stopColor="var(--c-bg)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('veil')} x1="0.2" y1="0.85" x2="0.65" y2="0.08">
          <stop offset="0" stopColor="var(--c-aurora)" stopOpacity="0.88" />
          <stop offset="0.45" stopColor="var(--c-ice)" stopOpacity="0.42" />
          <stop offset="1" stopColor="var(--c-ice)" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id={id('arc')} x1="0.08" y1="0.8" x2="0.92" y2="0.35">
          <stop offset="0" stopColor="var(--c-ice)" stopOpacity="0.35" />
          <stop offset="0.42" stopColor="var(--c-aurora)" stopOpacity="1" />
          <stop offset="0.82" stopColor="var(--c-ice)" stopOpacity="0.95" />
          <stop offset="1" stopColor="var(--c-ice)" stopOpacity="0.25" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#${id('clip')})`}>
        <rect width="32" height="32" fill={`url(#${id('sky')})`} />
        <rect width="32" height="32" fill={`url(#${id('glow')})`} />
        <path
          d="M3.5 22.5 C7.5 14.2, 12.5 10.5, 19.2 12.6 C23.2 13.8, 26.2 12.5, 29 9.2 L29 4.5 C25 8.2, 21.5 8.8, 17.4 7.4 C11 5.2, 6.2 9.8, 3.5 17.2 Z"
          fill={`url(#${id('veil')})`}
        />
        <path d="M3.8 22.3 C7.8 14.3, 12.6 10.7, 19.2 12.7 C23.1 13.9, 26 12.6, 28.6 9.5" fill="none" stroke={`url(#${id('arc')})`} strokeWidth="1.9" strokeLinecap="round" />
        <path d="M0 25.2 Q16 22.4 32 25.2 L32 32 L0 32 Z" fill="var(--c-bg)" />
        <path d="M0 25.2 Q16 22.4 32 25.2" fill="none" stroke="var(--c-line-2)" strokeWidth="1" />
        <path d="M23 5.4 L23.65 7.35 L25.6 8 L23.65 8.65 L23 10.6 L22.35 8.65 L20.4 8 L22.35 7.35 Z" fill="var(--c-text)" />
      </g>
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="var(--c-line-2)" className="logo__frame" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      <span className="logo__word">Kajo</span>
    </span>
  );
}
