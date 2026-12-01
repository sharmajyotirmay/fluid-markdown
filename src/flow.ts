// Text flow around obstacles ("airflow"): drag an image anywhere into a paragraph and the words
// flow around it, on both sides when there is room.
//
// Pure geometry + dynamic programming, no CSS floats or shape-outside:
//   1. Every line is a horizontal band [y, y + lineHeight].
//   2. Each obstacle, grown by a margin (Minkowski sum), blocks an interval of that band:
//      the union of its horizontal extent over the band. For convex shapes that is the extent
//      at the y in the band closest to the shape's centre; for an image outline it is the
//      union of the opaque pixel rows that fall in the band.
//   3. The free segments of the line are [0, W] minus the blocked intervals; segments narrower
//      than minSegment are dropped (a 2-word sliver reads worse than a gap).
//   4. Words fill the segments in reading order (left segment, right segment, next line...).
//      "greedy" fills each segment as full as possible; "gravity" runs a Knuth-Plass style DP
//      over (segment, word) with the gravity model's costs: raggedness, bond energy across
//      breaks, widows, and a cost per segment used.
//
// The same functions work for any number of obstacles.
import type { Body, GravityConfig } from './gravity';
import { bond, defaultGravity } from './gravity';

export type ObstacleShape = 'rect' | 'rounded' | 'ellipse' | 'alpha';

export interface Obstacle {
  shape: ObstacleShape;
  /** Top-left corner and size, in px, relative to the paragraph box. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Corner radius for "rounded" (px). */
  radius?: number;
  /**
   * For "alpha": the opaque extent of each pixel row of the source image, as fractions 0..1 of the
   * width ([left, right]), or null for a fully transparent row. Rows are spread over the height h.
   */
  rows?: ([number, number] | null)[];
}

export type Interval = [number, number];

/** Half-width of a convex shape (grown by margin m) at vertical offset dy from its centre; -1 if outside. */
export function halfWidthAt(o: Obstacle, dy: number, m: number): number {
  const a = o.w / 2 + m;
  const b = o.h / 2 + m;
  const ady = Math.abs(dy);
  if (ady > b) return -1;
  switch (o.shape) {
    case 'ellipse':
      return a * Math.sqrt(Math.max(0, 1 - (ady / b) ** 2));
    case 'rounded': {
      // Minkowski sum of a rounded rectangle and a disc of radius m: radius grows to r + m.
      const r = Math.min((o.radius ?? 16) + m, a, b);
      const straight = b - r;
      if (ady <= straight) return a;
      const t = ady - straight;
      return a - r + Math.sqrt(Math.max(0, r * r - t * t));
    }
    default:
      return a;
  }
}

/** The interval of [y0, y1] blocked by an obstacle grown by margin m, or null. */
export function blockedInterval(o: Obstacle, m: number, y0: number, y1: number): Interval | null {
  if (o.shape === 'alpha' && o.rows?.length) {
    const n = o.rows.length;
    // Rows whose pixels fall within the band grown by m vertically (a square-ish dilation).
    const r0 = Math.max(0, Math.floor(((y0 - m - o.y) / o.h) * n));
    const r1 = Math.min(n - 1, Math.ceil(((y1 + m - o.y) / o.h) * n) - 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (let r = r0; r <= r1; r++) {
      const row = o.rows[r];
      if (!row) continue;
      lo = Math.min(lo, o.x + row[0] * o.w - m);
      hi = Math.max(hi, o.x + row[1] * o.w + m);
    }
    return lo < hi ? [lo, hi] : null;
  }
  const cy = o.y + o.h / 2;
  // Widest point of a convex shape inside the band: the y closest to the centre.
  const yc = Math.min(Math.max(cy, y0), y1);
  const hw = halfWidthAt(o, yc - cy, m);
  if (hw < 0) return null;
  const cx = o.x + o.w / 2;
  return [cx - hw, cx + hw];
}

export interface Segment {
  line: number;
  x: number;
  width: number;
  y: number;
  /** Which side of an obstacle the segment is on: 'full' (no obstacle on this line), 'left', 'right', 'middle'. */
  side: 'full' | 'left' | 'right' | 'middle';
}

/** Free segments of one line: [0, W] minus the union of blocked intervals, without slivers. */
export function freeSegments(line: number, y: number, lineHeight: number, width: number, obstacles: Obstacle[], margin: number, minSegment: number): Segment[] {
  const blocked = obstacles
    .map((o) => blockedInterval(o, margin, y, y + lineHeight))
    .filter((b): b is Interval => !!b)
    .sort((p, q) => p[0] - q[0]);
  if (!blocked.length) return [{ line, x: 0, width, y, side: 'full' }];
  const merged: Interval[] = [];
  for (const b of blocked) {
    const last = merged[merged.length - 1];
    if (last && b[0] <= last[1]) last[1] = Math.max(last[1], b[1]);
    else merged.push([b[0], b[1]]);
  }
  const out: Segment[] = [];
  let x = 0;
  merged.forEach((b, k) => {
    if (b[0] - x >= minSegment) out.push({ line, x, width: b[0] - x, y, side: k === 0 ? 'left' : 'middle' });
    x = Math.max(x, b[1]);
  });
  if (width - x >= minSegment) out.push({ line, x, width: width - x, y, side: 'right' });
  return out;
}

export interface FlowOptions {
  width: number;
  lineHeight: number;
  /** Width of a space, px. */
  space: number;
  obstacles: Obstacle[];
  /** Clearance around obstacles, px. */
  margin: number;
  /** Narrowest segment worth using, px. */
  minSegment: number;
  mode: 'greedy' | 'gravity';
  align: 'start' | 'justify' | 'hug';
  gravity?: GravityConfig;
}

export interface PlacedWord {
  index: number;
  x: number;
  y: number;
  width: number;
  segment: number;
}

export interface FlowLayout {
  words: PlacedWord[];
  segments: Segment[];
  /** Segments actually holding words. */
  used: number[];
  lines: number;
  height: number;
  cost: { ragged: number; bonds: number; widow: number; segments: number; total: number };
  /** Segments skipped because they were narrower than minSegment, per line. */
  skippedLines: number;
  ms: number;
}

/** Lines of segments, generated until there is clearly enough room for the text. */
function segmentPlan(widths: number[], o: FlowOptions): Segment[] {
  const total = widths.reduce((a, b) => a + b + o.space, 0);
  const segs: Segment[] = [];
  let capacity = 0;
  const maxLines = 4 + Math.ceil((2 * total) / Math.max(40, o.minSegment)) + Math.ceil(Math.max(0, ...o.obstacles.map((x) => x.y + x.h + o.margin)) / o.lineHeight);
  for (let line = 0; line < maxLines; line++) {
    const y = line * o.lineHeight;
    const below = o.obstacles.every((x) => y > x.y + x.h + o.margin);
    for (const s of freeSegments(line, y, o.lineHeight, o.width, o.obstacles, o.margin, o.minSegment)) {
      segs.push(s);
      capacity += s.width;
    }
    // Enough room for 1.6x the text and past every obstacle: stop.
    if (capacity > 1.6 * total + o.width && below) break;
  }
  return segs;
}

export function flowText(bodies: Body[], widths: number[], o: FlowOptions): FlowLayout {
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const g = o.gravity ?? defaultGravity;
  const n = bodies.length;
  const segs = segmentPlan(widths, o);
  const K = segs.length;
  const pre = [0];
  for (let i = 0; i < n; i++) pre.push(pre[i] + widths[i]);
  const run = (i: number, j: number) => pre[j] - pre[i] + o.space * Math.max(0, j - i - 1);
  const avg = bodies.reduce((a, b) => a + b.mass, 0) / Math.max(1, n) || 1;
  const segmentCost = g.linePenalty * 0.6;
  // Leaving a usable segment empty makes a hole in the text: costlier than the worst raggedness, so it only happens when no word fits.
  const skipCost = 1.2 * g.raggedWeight;

  // best[k][i]: min cost with segments 0..k-1 decided and words 0..i-1 placed.
  const INF = Infinity;
  const best: Float64Array[] = Array.from({ length: K + 1 }, () => new Float64Array(n + 1).fill(INF));
  const from: Int32Array[] = Array.from({ length: K + 1 }, () => new Int32Array(n + 1).fill(-1));
  best[0][0] = 0;
  const partsOf = (i: number, j: number, k: number) => {
    const s = segs[k];
    const w = run(i, j);
    const last = j === n;
    const slack = Math.max(0, (s.width - w) / s.width);
    const ragged = last ? 0 : g.raggedWeight * slack * slack;
    const bonds = !last ? (g.bondWeight * bond(bodies[j - 1], bodies[j])) / (avg * avg) : 0;
    let widow = 0;
    if (last) {
      const fill = w / s.width;
      if (fill < 1 / 3 && i > 0) widow = g.widowWeight * (1 / 3 - fill) * 3;
    }
    return { ragged, bonds, widow };
  };

  if (o.mode === 'greedy') {
    // Fill each segment as full as possible, in order.
    let i = 0;
    let k = 0;
    const choice: [number, number, number][] = [];
    while (i < n && k < K) {
      let j = i;
      while (j < n && run(i, j + 1) <= segs[k].width) j++;
      if (j === i && segs[k].side === 'full') j = i + 1; // a word longer than the whole line overflows
      if (j > i) choice.push([k, i, j]);
      i = j;
      k++;
    }
    return finish(choice);
  }

  for (let k = 0; k < K; k++) {
    const s = segs[k];
    for (let i = 0; i <= n; i++) {
      const c0 = best[k][i];
      if (c0 === INF) continue;
      if (i === n) {
        // Done: carry the result forward at no cost so the answer can be read at any k.
        if (c0 < best[k + 1][n]) {
          best[k + 1][n] = c0;
          from[k + 1][n] = n;
        }
        continue;
      }
      // Skip this segment (leave it empty): allowed, but costly.
      if (c0 + skipCost < best[k + 1][i]) {
        best[k + 1][i] = c0 + skipCost;
        from[k + 1][i] = i;
      }
      for (let j = i + 1; j <= n; j++) {
        const w = run(i, j);
        if (w > s.width && !(j === i + 1 && s.side === 'full')) break;
        const p = partsOf(i, j, k);
        const c = c0 + p.ragged + p.bonds + p.widow + segmentCost;
        if (c < best[k + 1][j]) {
          best[k + 1][j] = c;
          from[k + 1][j] = i;
        }
      }
    }
  }
  // Walk back from the end: best[K][n] (the carry makes it the minimum over k).
  const choice: [number, number, number][] = [];
  let i = n;
  let k = K;
  if (best[K][n] === INF) return finish([]);
  while (k > 0) {
    const f = from[k][i];
    if (f !== i) choice.unshift([k - 1, f, i]);
    i = f;
    k--;
  }
  return finish(choice);

  function finish(choice: [number, number, number][]): FlowLayout {
    const words: PlacedWord[] = [];
    const cost = { ragged: 0, bonds: 0, widow: 0, segments: 0, total: 0 };
    let lastLine = -1;
    const used: number[] = [];
    for (const [k, i, j] of choice) {
      const s = segs[k];
      used.push(k);
      lastLine = Math.max(lastLine, s.line);
      const p = partsOf(i, j, k);
      cost.ragged += p.ragged;
      cost.bonds += p.bonds;
      cost.widow += p.widow;
      cost.segments += segmentCost;
      const natural = run(i, j);
      const gaps = j - i - 1;
      const isLast = j === n;
      // Alignment inside the segment.
      let x = s.x;
      let gap = o.space;
      if (o.align === 'justify' && gaps > 0 && !isLast && natural <= s.width) gap = o.space + (s.width - natural) / gaps;
      else if (o.align === 'hug' && s.side === 'left' && natural <= s.width) x = s.x + s.width - natural; // hug the obstacle from the left
      for (let q = i; q < j; q++) {
        words.push({ index: q, x, y: s.y, width: widths[q], segment: k });
        x += widths[q] + gap;
      }
    }
    cost.total = cost.ragged + cost.bonds + cost.widow + cost.segments;
    const lines = lastLine + 1;
    const obstacleBottom = Math.max(0, ...o.obstacles.map((x) => x.y + x.h));
    let skippedLines = 0;
    for (let line = 0; line < lines; line++) if (!segs.some((s) => s.line === line)) skippedLines++;
    return {
      words,
      segments: segs.filter((s) => s.line <= Math.max(lines, Math.ceil(obstacleBottom / o.lineHeight))),
      used,
      lines,
      height: Math.max(lines * o.lineHeight, obstacleBottom),
      cost,
      skippedLines,
      ms: (typeof performance !== 'undefined' ? performance.now() : 0) - t0,
    };
  }
}

/** Opaque extent of each pixel row of an image (alpha > threshold), as fractions of the width. */
export function alphaRows(data: Uint8ClampedArray, w: number, h: number, threshold = 24): ([number, number] | null)[] {
  const rows: ([number, number] | null)[] = [];
  for (let y = 0; y < h; y++) {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > threshold) {
        if (lo < 0) lo = x;
        hi = x;
      }
    }
    rows.push(lo < 0 ? null : [lo / w, (hi + 1) / w]);
  }
  return rows;
}
