// Pure math helpers. No DOM. Every layout rule is built from these.

export const clamp = (min: number, value: number, max: number): number =>
  Math.min(max, Math.max(min, value));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * Linear interpolation of y between (x0, y0) and (x1, y1), clamped at both ends.
 * This is the same math as Utopia's clamp(): slope = (y1 - y0) / (x1 - x0).
 */
export function interpolate(x: number, x0: number, x1: number, y0: number, y1: number): number {
  if (x1 === x0) return y0;
  const t = clamp(0, (x - x0) / (x1 - x0), 1);
  return lerp(y0, y1, t);
}

/**
 * Bisection: find x in [lo, hi] where f(x) = 0, for a monotone f.
 * Used for implicit equations such as "image height = height of the text beside it".
 */
export function bisect(f: (x: number) => number, lo: number, hi: number, tolerance = 0.5, maxIter = 40): number {
  let fLo = f(lo);
  const fHi = f(hi);
  if (fLo === 0) return lo;
  if (fHi === 0) return hi;
  if (Math.sign(fLo) === Math.sign(fHi)) {
    // No root in range: return the end with the smaller error.
    return Math.abs(fLo) < Math.abs(fHi) ? lo : hi;
  }
  for (let i = 0; i < maxIter && hi - lo > tolerance; i++) {
    const mid = (lo + hi) / 2;
    const fMid = f(mid);
    if (fMid === 0) return mid;
    if (Math.sign(fMid) === Math.sign(fLo)) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

export interface PartitionRow {
  /** Indices of the items in this row. */
  items: number[];
  /** Shared row height that makes the row exactly fill the width. */
  height: number;
}

/**
 * Justified gallery (linear partition by dynamic programming).
 * A row of images with aspect ratios a_i and shared height h fills width W when
 * h = (W - gap * (k - 1)) / sum(a_i). We split the sequence into rows so that
 * the sum of ln(h_row / target)^2 is minimal (log error: a row twice too tall costs the
 * same as one half too short). Same idea as Knuth-Plass line breaking.
 */
export function linearPartition(aspects: number[], width: number, targetHeight: number, gap = 8, maxPerRow = 6, weights?: number[]): PartitionRow[] {
  // Gravity: a row containing an image with mass multiplier k wants height target * sqrt(max k in row).
  const rowTarget = (start: number, end: number) => {
    if (!weights) return targetHeight;
    let k = weights[start];
    for (let i = start + 1; i < end; i++) k = Math.max(k, weights[i]);
    return targetHeight * Math.sqrt(k);
  };
  const n = aspects.length;
  if (n === 0) return [];
  const cost = new Array<number>(n + 1).fill(Infinity);
  const prev = new Array<number>(n + 1).fill(-1);
  cost[0] = 0;
  for (let end = 1; end <= n; end++) {
    let sum = 0;
    for (let start = end - 1; start >= 0 && end - start <= maxPerRow; start--) {
      sum += aspects[start];
      const k = end - start;
      let h = (width - gap * (k - 1)) / sum;
      const isLast = end === n;
      const t = rowTarget(start, end);
      // The last row may stay shorter than the width instead of growing huge.
      if (isLast && h > t) h = t;
      const c = cost[start] + Math.log(h / t) ** 2;
      if (c < cost[end]) {
        cost[end] = c;
        prev[end] = start;
      }
    }
  }
  const rows: PartitionRow[] = [];
  let end = n;
  while (end > 0) {
    const start = prev[end];
    const items = Array.from({ length: end - start }, (_, i) => start + i);
    const sum = items.reduce((s, i) => s + aspects[i], 0);
    let height = (width - gap * (items.length - 1)) / sum;
    if (end === n && height > rowTarget(start, end)) height = rowTarget(start, end);
    rows.unshift({ items, height });
    end = start;
  }
  return rows;
}
