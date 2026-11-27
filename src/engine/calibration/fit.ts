import type { Pair } from './metrics.ts';

/**
 * Isotonic regression (pool-adjacent-violators). Produces a monotone non-decreasing step
 * function from score → observed frequency. Preferred when the score→probability mapping
 * is monotone but of unknown shape and sample sizes are moderate (Zadrozny & Elkan, 2002).
 */
export function fitIsotonic(pairs: Pair[]): (score: number) => number {
  const sorted = [...pairs].sort((a, b) => a.p - b.p);
  type Block = { sumO: number; n: number; minP: number; maxP: number };
  // Tied scores must share one value: pool them into a single block before PAVA, otherwise
  // the result for a tied score would depend on input order.
  const tied: Block[] = [];
  for (const { p, o } of sorted) {
    const last = tied[tied.length - 1];
    if (last && last.maxP === p) {
      last.sumO += o;
      last.n += 1;
    } else tied.push({ sumO: o, n: 1, minP: p, maxP: p });
  }
  const blocks: Block[] = [];
  for (const t of tied) {
    blocks.push({ ...t });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1]!;
      const a = blocks[blocks.length - 2]!;
      if (a.sumO / a.n <= b.sumO / b.n) break;
      blocks.splice(blocks.length - 2, 2, { sumO: a.sumO + b.sumO, n: a.n + b.n, minP: a.minP, maxP: b.maxP });
    }
  }
  return (score: number) => {
    if (blocks.length === 0) return NaN;
    for (const b of blocks) if (score <= b.maxP) return b.sumO / b.n;
    const last = blocks[blocks.length - 1]!;
    return last.sumO / last.n;
  };
}

/**
 * Logistic (Platt) calibration p = σ(α + β·score), fitted by Newton–Raphson with a small
 * L2 penalty for stability.
 */
export function fitLogistic(pairs: Pair[], iterations = 50, l2 = 1e-4): { alpha: number; beta: number; apply: (s: number) => number } {
  let a = 0;
  let b = 0;
  for (let it = 0; it < iterations; it++) {
    let ga = 0;
    let gb = 0;
    let haa = l2;
    let hab = 0;
    let hbb = l2;
    for (const { p: x, o: y } of pairs) {
      const q = 1 / (1 + Math.exp(-(a + b * x)));
      const w = q * (1 - q);
      ga += q - y;
      gb += (q - y) * x;
      haa += w;
      hab += w * x;
      hbb += w * x * x;
    }
    ga += l2 * a;
    gb += l2 * b;
    const det = haa * hbb - hab * hab;
    if (Math.abs(det) < 1e-12) break;
    const da = (hbb * ga - hab * gb) / det;
    const db = (haa * gb - hab * ga) / det;
    a -= da;
    b -= db;
    if (Math.abs(da) + Math.abs(db) < 1e-9) break;
  }
  return { alpha: a, beta: b, apply: (s: number) => 1 / (1 + Math.exp(-(a + b * s))) };
}
