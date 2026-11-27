/**
 * Forecast verification metrics for probabilistic binary forecasts.
 * References: Brier (1950); Murphy (1973) decomposition; Wilks, "Statistical Methods in
 * the Atmospheric Sciences" (4th ed.), ch. 9.
 */

export interface Pair {
  /** Forecast probability (or score in [0,1]). */
  p: number;
  /** Observed outcome: 1 = event happened, 0 = did not. */
  o: 0 | 1;
}

export function brierScore(pairs: Pair[]): number {
  if (pairs.length === 0) return NaN;
  return pairs.reduce((s, { p, o }) => s + (p - o) ** 2, 0) / pairs.length;
}

/** Brier skill score relative to the sample climatology (base rate). > 0 means skill. */
export function brierSkillScore(pairs: Pair[], climatology?: number): number {
  if (pairs.length === 0) return NaN;
  const base = climatology ?? pairs.reduce((s, x) => s + x.o, 0) / pairs.length;
  const ref = pairs.reduce((s, { o }) => s + (base - o) ** 2, 0) / pairs.length;
  if (ref === 0) return NaN;
  return 1 - brierScore(pairs) / ref;
}

export function logLoss(pairs: Pair[], eps = 1e-6): number {
  if (pairs.length === 0) return NaN;
  return (
    -pairs.reduce((s, { p, o }) => {
      const q = Math.min(1 - eps, Math.max(eps, p));
      return s + (o ? Math.log(q) : Math.log(1 - q));
    }, 0) / pairs.length
  );
}

export interface ReliabilityBin {
  lower: number;
  upper: number;
  count: number;
  meanForecast: number | null;
  observedFrequency: number | null;
}

/** Equal-width reliability-diagram bins. */
export function reliabilityBins(pairs: Pair[], nBins = 10): ReliabilityBin[] {
  const bins: ReliabilityBin[] = Array.from({ length: nBins }, (_, i) => ({
    lower: i / nBins,
    upper: (i + 1) / nBins,
    count: 0,
    meanForecast: null,
    observedFrequency: null,
  }));
  const sums = bins.map(() => ({ p: 0, o: 0 }));
  for (const { p, o } of pairs) {
    const i = Math.min(nBins - 1, Math.max(0, Math.floor(p * nBins)));
    bins[i]!.count++;
    sums[i]!.p += p;
    sums[i]!.o += o;
  }
  bins.forEach((b, i) => {
    if (b.count > 0) {
      b.meanForecast = sums[i]!.p / b.count;
      b.observedFrequency = sums[i]!.o / b.count;
    }
  });
  return bins;
}

/** Expected calibration error: count-weighted mean |forecast − observed| over bins. */
export function expectedCalibrationError(pairs: Pair[], nBins = 10): number {
  if (pairs.length === 0) return NaN;
  return reliabilityBins(pairs, nBins).reduce(
    (s, b) => s + (b.count > 0 ? (b.count / pairs.length) * Math.abs((b.meanForecast ?? 0) - (b.observedFrequency ?? 0)) : 0),
    0,
  );
}

/** Murphy decomposition: BS = reliability − resolution + uncertainty. */
export function murphyDecomposition(pairs: Pair[], nBins = 10): { reliability: number; resolution: number; uncertainty: number } {
  const n = pairs.length;
  const base = pairs.reduce((s, x) => s + x.o, 0) / n;
  let rel = 0;
  let res = 0;
  for (const b of reliabilityBins(pairs, nBins)) {
    if (b.count === 0) continue;
    rel += b.count * ((b.meanForecast ?? 0) - (b.observedFrequency ?? 0)) ** 2;
    res += b.count * ((b.observedFrequency ?? 0) - base) ** 2;
  }
  return { reliability: rel / n, resolution: res / n, uncertainty: base * (1 - base) };
}

/** Area under the ROC curve (Mann–Whitney U), measuring discrimination. */
export function rocAuc(pairs: Pair[]): number {
  const pos = pairs.filter((x) => x.o === 1).map((x) => x.p);
  const neg = pairs.filter((x) => x.o === 0).map((x) => x.p);
  if (pos.length === 0 || neg.length === 0) return NaN;
  const all = [...pos.map((p) => ({ p, o: 1 })), ...neg.map((p) => ({ p, o: 0 }))].sort((a, b) => a.p - b.p);
  // Average ranks for ties.
  let rankSumPos = 0;
  let i = 0;
  while (i < all.length) {
    let j = i;
    while (j + 1 < all.length && all[j + 1]!.p === all[i]!.p) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (all[k]!.o === 1) rankSumPos += avgRank;
    i = j + 1;
  }
  return (rankSumPos - (pos.length * (pos.length + 1)) / 2) / (pos.length * neg.length);
}
