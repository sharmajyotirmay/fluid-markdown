// Document composition: how blocks combine.
//
// Before v0.4 every block decided on its own (greedy, local). Composition adds three things:
//
// 1. Joint choice (Viterbi). Blocks with several possible layouts (image + text, tables) form a
//    chain. Each option has its own local cost; neighbouring choices also interact:
//      - two image+text blocks floated to the same side look lopsided  -> alternate (zig-zag)
//      - two tables in different variants look inconsistent           -> prefer the same variant
//    The interaction fades with distance: cost x e^(-(blocks between) / 2).
//    Dynamic programming (Viterbi) finds the cheapest combination exactly.
//
// 2. Relational spacing. The gap between two blocks expresses how related they are
//    (Gestalt proximity): a heading binds to what follows it; a paragraph ending with ":"
//    introduces the list/table/code after it; a new section opens with a gap that grows with
//    its level. A global "pressure" compresses gaps in long documents and relaxes them in short
//    ones, so space flows like water to where it is needed.
//
// 3. Grid and rhythm. Image widths snap to simple fractions of the text column (1/4, 1/3, 1/2...)
//    and heights snap to whole line heights, so images, text and tables share edges and baselines.
import type { Block } from './model';

export interface ComposeConfig {
  enabled: boolean;
  /** Cost of two consecutive image+text blocks on the same side. */
  alternateSides: number;
  /** Cost of two consecutive tables in different families (column layouts vs cards). */
  tableConsistency: number;
  /** Image widths allowed beside text, as fractions of the text column. Empty = continuous. */
  gridFractions: number[];
  /** Snap image heights to whole line heights (max change 6%). */
  rhythm: boolean;
  /** Gaps in line heights. */
  gaps: {
    paragraph: number;
    afterHeading: number;
    /** Gap before a heading of level 1..6. */
    beforeHeading: [number, number, number, number, number, number];
    /** Paragraph that ends with ":" introducing the next block. */
    intro: number;
    /** Around images, tables, code, quotes. */
    aroundMedia: number;
    rule: number;
  };
  /** Pressure: spacing multiplier between these bounds, from content height / screen height. */
  pressureMin: number;
  pressureMax: number;
}

export const defaultCompose: ComposeConfig = {
  enabled: false,
  alternateSides: 3,
  tableConsistency: 0.4,
  gridFractions: [1 / 4, 1 / 3, 2 / 5, 1 / 2, 3 / 5, 2 / 3, 3 / 4],
  rhythm: true,
  gaps: {
    paragraph: 0.75,
    afterHeading: 0.4,
    beforeHeading: [2.25, 1.75, 1.4, 1.2, 1, 1],
    intro: 0.4,
    aroundMedia: 1,
    rule: 1.5,
  },
  pressureMin: 0.8,
  pressureMax: 1.15,
};

// ---------------------------------------------------------------- 1. Viterbi

export interface Option<T> {
  value: T;
  local: number;
}

export interface ChainResult<T> {
  /** Chosen option index for every chain element. */
  choice: number[];
  total: number;
  /** Total if every element had taken its locally best option (for comparison). */
  greedyTotal: number;
  chosen: T[];
}

/**
 * Exact minimum over a chain of  sum(local cost of each choice) + sum(pair cost of each neighbour pair).
 * Each element interacts with the previous one; the caller scales pair costs by the distance between
 * them in the document. O(n * k^2) for n elements with k options each.
 */
export function viterbi<T>(options: Option<T>[][], pair: (i: number, a: T, j: number, b: T) => number): ChainResult<T> {
  const n = options.length;
  if (n === 0) return { choice: [], total: 0, greedyTotal: 0, chosen: [] };
  const cost: number[][] = options.map((o) => o.map(() => Infinity));
  const back: number[][] = options.map((o) => o.map(() => -1));
  options[0].forEach((o, k) => (cost[0][k] = o.local));
  for (let i = 1; i < n; i++) {
    options[i].forEach((o, k) => {
      options[i - 1].forEach((p, q) => {
        const c = cost[i - 1][q] + pair(i - 1, p.value, i, o.value) + o.local;
        if (c < cost[i][k]) {
          cost[i][k] = c;
          back[i][k] = q;
        }
      });
    });
  }
  let k = cost[n - 1].indexOf(Math.min(...cost[n - 1]));
  const total = cost[n - 1][k];
  const choice = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    choice[i] = k;
    k = back[i][k];
  }
  // Greedy comparison: each picks its local best, then pay the pair costs.
  const g = options.map((o) => o.reduce((best, x, idx) => (x.local < o[best].local ? idx : best), 0));
  let greedyTotal = options[0][g[0]].local;
  for (let i = 1; i < n; i++) greedyTotal += options[i][g[i]].local + pair(i - 1, options[i - 1][g[i - 1]].value, i, options[i][g[i]].value);
  return { choice, total, greedyTotal, chosen: choice.map((c, i) => options[i][c].value) };
}

// ---------------------------------------------------------------- 2. Relational spacing

export interface Gap {
  /** Gap in line heights, before pressure. */
  lines: number;
  /** Whether pressure applies fully (body gaps) or softly (section gaps). */
  kind: 'section' | 'bound' | 'body';
  reason: string;
}

const isMedia = (b: Block) => ['figure', 'gallery', 'mediaText', 'table', 'code', 'blockquote', 'cards'].includes(b.type);

export function relationGap(prev: Block, next: Block, cfg: ComposeConfig): Gap {
  const g = cfg.gaps;
  if (next.type === 'heading') return { lines: g.beforeHeading[next.depth - 1], kind: 'section', reason: `new h${next.depth} section` };
  if (prev.type === 'heading') return { lines: g.afterHeading, kind: 'bound', reason: 'heading binds to its content' };
  if (prev.type === 'hr' || next.type === 'hr') return { lines: g.rule, kind: 'section', reason: 'thematic break' };
  if (prev.type === 'paragraph' && /:\s*$/.test(prev.text) && (next.type === 'list' || isMedia(next)))
    return { lines: g.intro, kind: 'bound', reason: 'paragraph ending with ":" introduces the next block' };
  if (isMedia(prev) || isMedia(next)) return { lines: g.aroundMedia, kind: 'body', reason: 'space around media' };
  return { lines: g.paragraph, kind: 'body', reason: 'body text' };
}

/**
 * Pressure: content much taller than the screen -> compress gaps (more content per screen);
 * content shorter than the screen -> relax them. Interpolated on log(height ratio) from 1x to 4x.
 */
export function pressure(contentHeight: number, screenHeight: number, cfg: ComposeConfig): number {
  if (screenHeight <= 0) return 1;
  const r = contentHeight / screenHeight;
  if (r <= 1) return cfg.pressureMax;
  if (r >= 4) return cfg.pressureMin;
  const t = Math.log(r) / Math.log(4);
  return cfg.pressureMax + (cfg.pressureMin - cfg.pressureMax) * t;
}

// ---------------------------------------------------------------- 3. Grid and rhythm

/** Allowed widths for an image beside text: the grid fractions of the column within [min, max]. */
export function gridWidths(column: number, min: number, max: number, fractions: number[]): number[] {
  const ws = fractions.map((f) => f * column).filter((w) => w >= min - 0.5 && w <= max + 0.5);
  return ws.length ? ws : max >= min ? [max] : [];
}

/** Snap a height to whole line heights by adjusting width (aspect kept), if the change is small. */
export function snapToRhythm(w: number, aspect: number, lineHeight: number, maxChange = 0.06, maxW = Infinity): { w: number; h: number } {
  const h = w / aspect;
  let lines = Math.max(1, Math.round(h / lineHeight));
  if (lines * lineHeight * aspect > maxW) lines = Math.max(1, Math.floor(h / lineHeight));
  const h2 = lines * lineHeight;
  if (Math.abs(h2 - h) / h > maxChange) return { w, h };
  return { w: h2 * aspect, h: h2 };
}
