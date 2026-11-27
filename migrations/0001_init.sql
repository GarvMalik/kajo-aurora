-- Kajo optional storage (Cloudflare D1). Only needed for community sighting reports and
-- the forecast-input archive used for historical validation. The app works without it.

-- Community sighting reports. No IP addresses, accounts or precise locations are stored:
-- coordinates are rounded to a 0.1° cell (≈ 11 km) before insertion.
CREATE TABLE IF NOT EXISTS sighting_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  cell_lat REAL,
  cell_lon REAL,
  saw INTEGER NOT NULL CHECK (saw IN (0, 1)),
  visibility TEXT NOT NULL CHECK (visibility IN ('naked-eye', 'camera-only', 'none')),
  intensity INTEGER CHECK (intensity BETWEEN 1 AND 5)
);
CREATE INDEX IF NOT EXISTS idx_reports_observed ON sighting_reports (observed_at);

-- Archive of forecast inputs as they were available at issue time (leakage-free backtests).
CREATE TABLE IF NOT EXISTS forecast_archive (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issued_at TEXT NOT NULL,
  kind TEXT NOT NULL,          -- 'space-weather' | 'weather' | 'observation'
  location_id TEXT,            -- reference location id for weather rows
  payload TEXT NOT NULL        -- compact JSON
);
CREATE INDEX IF NOT EXISTS idx_archive_issued ON forecast_archive (issued_at, kind);
