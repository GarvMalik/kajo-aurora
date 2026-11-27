import type {
  GeoPoint,
  KpData,
  MagnetometerData,
  OvationGrid,
  SolarWindData,
  SourceStatus,
  WeatherInputs,
} from '../engine/types.ts';
import type { CloudGrid } from '../engine/cloudgap.ts';

/** API contracts between the Worker (/api/*) and the web client. */

export interface SpaceWeatherAlertDto {
  productId: string;
  issued: string;
  kind: 'watch' | 'warning' | 'alert' | 'summary' | 'other';
  title: string;
}

export interface SpaceWeatherResponse {
  generatedAt: string;
  solarWind: SolarWindData | null;
  kp: KpData | null;
  magnetometers: MagnetometerData | null;
  alerts: SpaceWeatherAlertDto[];
  statuses: SourceStatus[];
}

export interface OvationResponse {
  generatedAt: string;
  ovation: OvationGrid | null;
  status: SourceStatus;
}

export interface WeatherResponse {
  generatedAt: string;
  /** The rounded point actually queried (privacy: ~1–5 km precision). */
  location: GeoPoint;
  weather: WeatherInputs;
}

export interface CloudGridResponse {
  generatedAt: string;
  regionId: string;
  grid: CloudGrid | null;
  status: SourceStatus;
}

export interface GeocodeResponse {
  results: {
    id: string;
    name: string;
    admin1?: string;
    country: string;
    lat: number;
    lon: number;
    timezone: string;
    population?: number;
  }[];
  source: string;
}

export interface SightingReportInput {
  /** ISO time of the observation (client clock). */
  observedAt: string;
  saw: boolean;
  /** 'naked-eye' | 'camera-only' | 'none' */
  visibility: 'naked-eye' | 'camera-only' | 'none';
  /** 1–5 perceived intensity, when seen. */
  intensity?: number;
  /** Coarse location only (rounded to 0.1° by the client and again by the server). */
  lat?: number;
  lon?: number;
}

export interface SightingSummary {
  cellLat: number;
  cellLon: number;
  seen: number;
  notSeen: number;
  nakedEye: number;
  latest: string;
}

export interface ReportsResponse {
  enabled: boolean;
  windowHours: number;
  cells: SightingSummary[];
  message?: string;
}

export interface HealthResponse {
  ok: boolean;
  time: string;
  version: string;
  features: { reports: boolean; archive: boolean; openMeteo: boolean; metno: boolean; metnoContactConfigured: boolean };
}

/** Coordinate rounding used before any location leaves the device (≈1.1 km latitude). */
export const CLIENT_COORD_STEP = 0.01;
/** Server-side rounding used for cache keys and upstream requests (≈5.5 km latitude). */
export const SERVER_COORD_STEP = 0.05;
/** Rounding for community sighting reports (≈11 km). */
export const REPORT_COORD_STEP = 0.1;
