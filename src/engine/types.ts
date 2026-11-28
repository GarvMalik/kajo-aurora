/**
 * Core domain types for the Kajo forecasting engine.
 *
 * The engine is pure TypeScript: no DOM, no network, no Worker APIs. It runs
 * identically in the browser, in the Cloudflare Worker and in Node test/backtest
 * scripts. All timestamps are ISO-8601 UTC strings or epoch milliseconds; local
 * time zones are only applied at the presentation layer.
 */

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface Place extends GeoPoint {
  id: string;
  name: string;
  /** Formatted coordinates kept separate from `name` for secondary meta and tooltips. */
  coordsLabel?: string;
  /** Region / province, e.g. "Lapland". */
  admin1?: string;
  /** ISO 3166-1 alpha-2 country code. */
  country: string;
  /** IANA time zone, e.g. "Europe/Helsinki". */
  timezone: string;
  kind?: 'city' | 'town' | 'village' | 'destination' | 'custom' | 'device';
  population?: number;
  elevation?: number;
}

/* ------------------------------------------------------------------ */
/* Data provenance                                                     */
/* ------------------------------------------------------------------ */

export type SourceState = 'ok' | 'stale' | 'degraded' | 'unavailable';

export interface SourceStatus {
  /** Stable identifier, e.g. "noaa-rtsw", "metno-locationforecast". */
  id: string;
  /** Human readable name, e.g. "NOAA real-time solar wind". */
  label: string;
  provider: string;
  state: SourceState;
  /** Time the measurement/model data refers to (latest observation or model run). */
  dataTime?: string | null;
  /** Time our server retrieved it from the provider. */
  fetchedAt?: string | null;
  /** Free-text notes: fallbacks, limitations, errors. */
  notes?: string[];
}

/* ------------------------------------------------------------------ */
/* Space weather inputs                                                */
/* ------------------------------------------------------------------ */

export interface SolarWindSample {
  time: string;
  /** Bulk speed, km/s. */
  speed?: number | null;
  /** Proton density, cm^-3. */
  density?: number | null;
  /** IMF total field, nT. */
  bt?: number | null;
  /** IMF Bz in GSM coordinates, nT (negative = southward). */
  bz?: number | null;
  /** IMF By in GSM coordinates, nT. */
  by?: number | null;
}

export interface SolarWindData {
  /** Spacecraft currently designated "active" by NOAA (e.g. SOLAR1, ACE). */
  source: string | null;
  samples: SolarWindSample[];
  status: SourceStatus;
}

export type KpKind = 'observed' | 'estimated' | 'predicted';

export interface KpPoint {
  /** Start of the 3-hour block (UTC). */
  time: string;
  kp: number;
  kind: KpKind;
}

export interface KpData {
  /** 3-hourly observed / estimated / predicted Kp (NOAA). */
  blocks: KpPoint[];
  /** Latest 1-minute estimated planetary Kp (NOAA nowcast), if available. */
  estimatedNow: { time: string; kp: number } | null;
  status: SourceStatus;
}

/** NOAA OVATION grid trimmed to the northern hemisphere. */
export interface OvationGrid {
  observationTime: string;
  forecastTime: string;
  /** Latitude of the first row (degrees). */
  latStart: number;
  /** Number of latitude rows (1° step). */
  nLat: number;
  /** Number of longitude columns (1° step, starting at 0°E). */
  nLon: number;
  /** Row-major values [latIndex * nLon + lonIndex], 0–100 (OVATION aurora value). */
  values: number[];
  status: SourceStatus;
}

export interface MagnetometerStation {
  code: string;
  name: string;
  lat: number;
  lon: number;
  /** Hourly range of the north (X) component over the last 60 min, nT. */
  rx: number | null;
  /** Empirical auroral threshold for RX at this station, nT. */
  threshold: number;
  /** Whether the threshold value is published (true) or interpolated (false). */
  thresholdPublished: boolean;
  /** Time of the latest sample used. */
  latestTime: string | null;
  samples: number;
}

export interface MagnetometerData {
  stations: MagnetometerStation[];
  status: SourceStatus;
}

export interface SpaceWeatherInputs {
  solarWind: SolarWindData | null;
  kp: KpData | null;
  ovation: OvationGrid | null;
  magnetometers: MagnetometerData | null;
}

/* ------------------------------------------------------------------ */
/* Weather inputs                                                      */
/* ------------------------------------------------------------------ */

/** Hourly series from one weather model. Arrays align with `time`. Null = not provided by that model. */
export interface WeatherModelSeries {
  /** e.g. "metno-meps", "om-ecmwf_ifs025". */
  id: string;
  /** e.g. "MET Norway · MEPS 2.5 km". */
  label: string;
  provider: string;
  /** Model run or product update time, when known. */
  issuedAt?: string | null;
  /** Native horizontal resolution in km, when known. */
  resolutionKm?: number | null;
  time: string[];
  cloudTotal: (number | null)[];
  cloudLow: (number | null)[] | null;
  cloudMid: (number | null)[] | null;
  cloudHigh: (number | null)[] | null;
  fog: (number | null)[] | null;
  visibility: (number | null)[] | null;
  temperature: (number | null)[] | null;
  apparentTemperature: (number | null)[] | null;
  humidity: (number | null)[] | null;
  windSpeed: (number | null)[] | null;
  windGust: (number | null)[] | null;
  windDirection: (number | null)[] | null;
  precipitation: (number | null)[] | null;
  precipitationProbability: (number | null)[] | null;
  snowfall: (number | null)[] | null;
  symbol: (string | null)[] | null;
}

export interface WeatherObservation {
  stationName: string;
  stationId: string;
  lat: number;
  lon: number;
  distanceKm: number;
  time: string;
  /** Cloud amount in oktas (0–8), 9 = sky obscured. */
  cloudOktas: number | null;
  visibilityM: number | null;
  temperature: number | null;
  windSpeed: number | null;
  windGust: number | null;
  /** WMO present-weather code (wawa), if reported. */
  presentWeather: number | null;
}

export interface WeatherInputs {
  models: WeatherModelSeries[];
  observation: WeatherObservation | null;
  /** IANA zone reported by the weather provider, when known. */
  timezone?: string | null;
  statuses: SourceStatus[];
}

/* ------------------------------------------------------------------ */
/* Assessment outputs                                                  */
/* ------------------------------------------------------------------ */

export type ActivityLevel = 'quiet' | 'low' | 'moderate' | 'high' | 'very-high' | 'unknown';
export type SkyLevel = 'clear' | 'mostly-clear' | 'partly-cloudy' | 'mostly-cloudy' | 'overcast' | 'unknown';
export type DarknessLevel = 'daylight' | 'civil-twilight' | 'nautical-twilight' | 'astronomical-twilight' | 'dark';
export type OutlookCategory = 'very-low' | 'low' | 'moderate' | 'promising' | 'highly-promising';
export type HourCategory = OutlookCategory | 'too-bright' | 'unknown';
export type Confidence = 'high' | 'medium' | 'low' | 'insufficient';
export type Recommendation =
  | 'go-out'
  | 'improving'
  | 'keep-watching'
  | 'low-chance'
  | 'not-favourable'
  | 'too-bright'
  | 'no-data';

/**
 * How the aurora-activity estimate for an hour was obtained. Ordered roughly by
 * decreasing temporal precision.
 */
export type ActivityBasis =
  | 'magnetometer' // ground observation now (FMI)
  | 'nowcast' // NOAA OVATION driven by L1 solar wind (30–90 min lead)
  | 'nowcast-fallback' // OVATION running on Kp fallback (no lead time)
  | 'short-range' // blend of nowcast persistence and Kp forecast (1–4 h)
  | 'kp-forecast' // NOAA 3-hourly Kp forecast (3-hour resolution)
  | 'none';

export type Direction = 'overhead' | 'high' | 'low-horizon' | 'none';

export interface ActivityEstimate {
  /** 0–1 activity index (1 − exp(−V/scale)); null when unknown. */
  index: number | null;
  /** Viewing-geometry-weighted local OVATION-equivalent value (0–100). */
  localValue: number | null;
  level: ActivityLevel;
  basis: ActivityBasis;
  /** Temporal resolution of the underlying data, in hours. */
  resolutionHours: number;
  /** Kp value used, if the estimate is Kp-based. */
  kp?: number | null;
  /** Bearing (degrees from true north) to the strongest contributing aurora. */
  bearing?: number | null;
  /** Elevation angle (degrees) of the strongest contributing aurora. */
  elevation?: number | null;
  direction: Direction;
  confidence: Confidence;
  notes: string[];
}

export type ModelAgreement = 'agree' | 'partial' | 'disagree' | 'single-model' | 'none';

export interface SkyEstimate {
  /** Effective obscuring cloud fraction 0–100 (multi-model mean), null if unknown. */
  effectiveCloud: number | null;
  /** 1 − effectiveCloud/100. */
  clearFraction: number | null;
  totalCloud: number | null;
  lowCloud: number | null;
  midCloud: number | null;
  highCloud: number | null;
  /** max − min of effective cloud across models. */
  spread: number | null;
  /** Per-model effective cloud, for transparency. */
  perModel: { id: string; label: string; effectiveCloud: number | null }[];
  agreement: ModelAgreement;
  fogRisk: boolean;
  precipitation: number | null;
  level: SkyLevel;
  /** Observed okta → % at the nearest station, when used for this hour. */
  observedCloud?: number | null;
  confidence: Confidence;
  notes: string[];
}

export interface MoonState {
  altitude: number;
  /** Illuminated fraction 0–1. */
  illumination: number;
  /** Phase angle in degrees (0 = new, 180 = full). */
  phaseAngle: number;
}

export interface DarknessEstimate {
  sunAltitude: number;
  level: DarknessLevel;
  /** 0–1 sky-darkness factor from the Sun only. */
  sunFactor: number;
  /** 0–1 multiplicative moonlight factor (1 = no moonlight penalty). */
  moonFactor: number;
  moon: MoonState;
}

export type LimitingFactor = 'activity' | 'clouds' | 'darkness' | 'none' | 'unknown';

export interface HourAssessment {
  /** Start of the hour (UTC ISO). */
  time: string;
  /** Hours from the analysis time (can be fractional, ≥ 0). */
  horizonHours: number;
  darkness: DarknessEstimate;
  activity: ActivityEstimate;
  sky: SkyEstimate;
  /** Experimental favourability index 0–1 (product of components). NOT a probability. */
  favourability: number | null;
  category: HourCategory;
  confidence: Confidence;
  confidenceReasons: string[];
  limitingFactor: LimitingFactor;
}

export interface NightTimes {
  /** Start/end of the period evaluated (UTC ISO). */
  windowStart: string;
  windowEnd: string;
  sunset: string | null;
  sunrise: string | null;
  civilDusk: string | null;
  civilDawn: string | null;
  nauticalDusk: string | null;
  nauticalDawn: string | null;
  astronomicalDusk: string | null;
  astronomicalDawn: string | null;
  /** Lowest solar altitude reached during the window (deg). */
  minSunAltitude: number;
  hasAstronomicalDarkness: boolean;
  /** True when the Sun gets low enough for aurora viewing (≤ −8°). */
  hasUsableDarkness: boolean;
  /** Hours with the Sun below −12°. */
  darkHours: number;
  moonrise: string | null;
  moonset: string | null;
  moonIlluminationAtMidnight: number;
  moonPhaseName: string;
  /** Polar day/night markers. */
  polarDay: boolean;
  polarNight: boolean;
}

export type ReasonTone = 'positive' | 'neutral' | 'negative' | 'warning';
export type ReasonFactor = 'activity' | 'clouds' | 'darkness' | 'moon' | 'weather' | 'data' | 'timing';

export interface Reason {
  factor: ReasonFactor;
  tone: ReasonTone;
  text: string;
}

export interface BestWindow {
  start: string;
  end: string;
  peak: string;
  category: OutlookCategory;
  confidence: Confidence;
  /** Coarsest temporal resolution of the inputs within the window, in hours. */
  resolutionHours: number;
}

export interface DimensionSummary {
  level: string;
  label: string;
  detail: string;
  /** Optional short source/basis label for tooltips, e.g. "NOAA OVATION nowcast". */
  source?: string;
  confidence: Confidence;
  /** A meaningfully different value later tonight (e.g. activity rising after midnight). */
  later?: { label: string; time: string; timeLabel: string; confidence: Confidence };
}

export type ProbabilityDisplay =
  | { kind: 'category'; category: OutlookCategory | 'too-bright' | 'unknown'; note: string }
  | {
      kind: 'calibrated';
      probability: number;
      windowStart: string;
      windowEnd: string;
      methodology: string;
      sampleSize: number;
    };

export interface NightOutlook {
  generatedAt: string;
  place: Place;
  night: NightTimes;
  hours: HourAssessment[];
  current: HourAssessment | null;
  bestWindow: BestWindow | null;
  recommendation: Recommendation;
  headline: string;
  summary: string;
  reasons: Reason[];
  changeFactors: string[];
  confidence: Confidence;
  confidenceReasons: string[];
  dimensions: {
    activity: DimensionSummary;
    sky: DimensionSummary;
    darkness: DimensionSummary;
  };
  probability: ProbabilityDisplay;
  sources: SourceStatus[];
  /** True when any input used for a "live" statement was stale and therefore excluded. */
  staleInputsExcluded: boolean;
}
