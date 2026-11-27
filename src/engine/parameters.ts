/**
 * Every tunable number in the forecasting engine lives here, with its rationale.
 *
 * Status of these parameters: EXPERT-ELICITED HEURISTICS, NOT STATISTICALLY CALIBRATED.
 * They were chosen from published relationships (cited below) and then checked against
 * widely used Kp rules of thumb for Finland (see tests/unit/rules-of-thumb.test.ts).
 * The validation framework in src/engine/calibration exists so they can be replaced by
 * fitted values once enough archived forecasts and observations exist.
 * See FORECAST_METHODOLOGY.md §4–§7.
 */
export const PARAMS = {
  geometry: {
    /** Representative emission altitude for green (557.7 nm) aurora, km. Green aurora peaks ~100–150 km; rays extend higher. */
    auroraAltitudeKm: 150,
    /** Below this elevation, aurora is treated as invisible (terrain, trees, haze, light domes). */
    minElevationDeg: 3,
    /** Elevation above which the geometry penalty vanishes. */
    fullElevationDeg: 35,
    /**
     * Exponent of the sin(e)/sin(fullElevation) weight. 2 reflects that low-elevation aurora is
     * frequently hidden by horizon obstructions and extinction; NOAA notes aurora "can be
     * observed from as much as 1000 km away" only for bright displays.
     */
    weightExponent: 2,
    /** Do not consider OVATION cells further than this (km). NOAA: up to ~1000 km. */
    maxDistanceKm: 1100,
  },
  activity: {
    /** a = 1 − exp(−V/scale). V = 10 (NOAA "likely visible" level) gives a ≈ 0.39. */
    indexScale: 20,
    /** Thresholds on the local OVATION-equivalent value V for activity labels. */
    levelThresholds: { low: 2, moderate: 6, high: 15, veryHigh: 35 },
  },
  kpModel: {
    /** Equatorward oval boundary in magnetic latitude: λ_eq = a − b·Kp (NOAA SWPC: ~66° at Kp 0, ~2°/Kp). */
    boundaryAtKp0: 66.5,
    boundaryPerKp: 2.0,
    /** Oval intensity peak is placed this many degrees poleward of the boundary. */
    peakOffsetDeg: 2.5,
    /**
     * Asymmetric Gaussian half-widths (degrees magnetic latitude). The equatorward edge of the
     * oval is sharp; the poleward side is broad and widens during storms, so high-latitude sites
     * still see aurora (often to the south) when the oval expands. width = base + perKp·Kp.
     */
    equatorwardWidthBase: 1.5,
    equatorwardWidthPerKp: 0.2,
    polewardWidthBase: 3.0,
    polewardWidthPerKp: 0.8,
    /** Peak OVATION-equivalent intensity: base + perKp·Kp (capped). */
    peakBase: 8,
    peakPerKp: 8,
    peakMax: 95,
    /**
     * Magnetic-local-time modulation. Substorm onsets cluster around ~23 MLT, so the oval is
     * brighter pre-midnight to midnight. factor = min + (1 − min)·max(0, cos(π(MLT − peak)/12)).
     */
    mltPeak: 23,
    mltMinFactor: 0.7,
  },
  blending: {
    /** Hours after the OVATION forecast time during which the nowcast is used unblended. */
    nowcastHours: 1,
    /** Hours over which nowcast persistence is blended into the Kp forecast. */
    blendHours: 3,
    /** e-folding time (h) of the OVATION/Kp-model anchor ratio applied to later hours. */
    anchorDecayHours: 3,
    /** Clamp range of the anchor ratio (OVATION local value ÷ Kp-model local value). */
    anchorMin: 0.5,
    anchorMax: 2.0,
  },
  magnetometer: {
    /** Use the nearest FMI station only if it is within this distance (km). */
    maxStationDistanceKm: 250,
    /** RX/threshold ratio at which the station indicates aurora is likely overhead (Kauristie et al. 2016: >80%). */
    likelyRatio: 1.0,
    /** Ratio above which we report "elevated" magnetic activity. */
    elevatedRatio: 0.5,
  },
  clouds: {
    /**
     * Fraction of the high-cloud-only part of the total cover that is treated as obscuring.
     * Thin cirrus often lets bright aurora through (FMI: "thin clouds do not completely hide auroras").
     */
    highCloudOpacity: 0.6,
    /** Fog fraction (MET Norway) or visibility below which the sky is treated as obscured. */
    fogFractionThreshold: 30,
    fogVisibilityM: 1000,
    /** Precipitation rate thresholds (mm/h) and the minimum obscuration they imply. */
    lightPrecipMm: 0.1,
    lightPrecipObscuration: 70,
    heavyPrecipMm: 0.5,
    heavyPrecipObscuration: 90,
    /** Model-spread thresholds (percentage points of effective cloud). */
    agreeSpread: 25,
    disagreeSpread: 50,
    /** Sky level thresholds on effective cloud (%). */
    levels: { mostlyClear: 15, partly: 40, mostlyCloudy: 65, overcast: 85 },
    /** Weight of a fresh station observation for the current hour (0–1). */
    observationWeight: 0.5,
    /** Observation older than this (minutes) is not used. */
    observationMaxAgeMin: 90,
    /** Observation/model difference (points) that is flagged as a conflict. */
    observationConflict: 40,
  },
  darkness: {
    /** Sun altitude (deg) at which the darkness factor starts to rise above zero. */
    zeroAt: -6,
    /** Sun altitude (deg) at which the darkness factor reaches one. */
    fullAt: -15,
    /** Below this the night counts as usable for aurora (bright displays only near the limit). */
    usableSunAltitude: -8,
    /** Maximum moonlight penalty (full Moon at zenith). */
    moonMaxPenalty: 0.3,
  },
  outlook: {
    /** Thresholds on the favourability index F for the five categories. */
    categoryThresholds: { low: 0.06, moderate: 0.15, promising: 0.3, highlyPromising: 0.5 },
  },
  confidence: {
    /** Horizon (h) up to which a cloud forecast can be "high" confidence. */
    cloudHighMaxHours: 12,
    /** Horizon (h) up to which a cloud forecast can be "medium" confidence. */
    cloudMediumMaxHours: 36,
    /** Effective-cloud band considered inherently uncertain (partial cloud). */
    uncertainCloudBand: [35, 75] as const,
  },
  freshness: {
    /** Minutes after which data is considered stale (excluded from live statements). */
    solarWindStaleMin: 15,
    solarWindUnavailableMin: 60,
    ovationStaleMin: 30,
    ovationUnusableMin: 90,
    kpNowStaleMin: 30,
    magnetometerStaleMin: 20,
    weatherFetchedStaleMin: 180,
  },
} as const;

export type Params = typeof PARAMS;
