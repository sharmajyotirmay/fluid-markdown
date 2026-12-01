// Table rules (spec 4.4): measure each column, then pick the cheapest variant.
import type { FluidConfig } from '../config';
import type { TextMeasurer } from '../metrics';

export type TableVariant = 'natural' | 'squeezed' | 'cards' | 'scroll';

export interface TableColumnsMeasure {
  /** Min-content width per column (longest word + padding), px. */
  min: number[];
  /** Max-content width per column (longest cell on one line + padding), px. */
  max: number[];
}

export interface TableDecision {
  variant: TableVariant;
  /** Column widths in px (for natural / squeezed / scroll). */
  widths: number[];
  /** Cost of every variant considered (Infinity = not possible). */
  costs: Record<TableVariant, number>;
  reason: string;
}

/**
 * cells[0] is the header row (measured bold). paddingPx is the horizontal padding of one cell;
 * we add 1px for the border plus a small slack so rounding never forces an unwanted wrap.
 */
export function measureTableColumns(cells: string[][], fontSizePx: number, m: TextMeasurer, paddingPx: number): TableColumnsMeasure {
  const cols = Math.max(...cells.map((r) => r.length));
  const min = new Array(cols).fill(0);
  const max = new Array(cols).fill(0);
  const extra = paddingPx + 1 + 0.25 * fontSizePx;
  cells.forEach((row, r) => {
    const bold = r === 0;
    row.forEach((text, j) => {
      const words = text.split(/\s+/).filter(Boolean);
      const longest = Math.max(0, ...words.map((w) => m.width(w, fontSizePx, false, bold)));
      min[j] = Math.max(min[j], longest + extra);
      max[j] = Math.max(max[j], m.width(text, fontSizePx, false, bold) + extra);
    });
  });
  return { min, max };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Distribute spare width in proportion to how much each column wants beyond its minimum. */
export function squeezeWidths(min: number[], max: number[], available: number): number[] {
  const sMin = sum(min);
  const sMax = sum(max);
  if (sMax <= available) return [...max];
  if (sMin >= available) return [...min];
  const want = sMax - sMin;
  return min.map((mj, j) => mj + ((available - sMin) * (max[j] - mj)) / want);
}

export function chooseTableVariant(cols: TableColumnsMeasure, available: number, fontSizePx: number, charWidthEm: number, cfg: FluidConfig): TableDecision {
  const t = cfg.tables;
  const { min, max } = cols;
  const n = min.length;
  const sMin = sum(min);
  const sMax = sum(max);
  const narrowPx = t.minColumnChars * charWidthEm * fontSizePx;

  const costs: Record<TableVariant, number> = { natural: Infinity, squeezed: Infinity, cards: Infinity, scroll: Infinity };

  if (sMax <= available) costs.natural = 0;

  const squeezed = squeezeWidths(min, max, available);
  if (sMin <= available) {
    // Average number of extra wrapped lines per cell, roughly max/width - 1.
    const extraLines = squeezed.reduce((acc, w, j) => acc + Math.max(0, max[j] / w - 1), 0) / n;
    // Long text (over 2x the readable minimum) squeezed into a column narrower than the readable minimum.
    const narrow = squeezed.filter((w, j) => w < narrowPx && max[j] > 2 * narrowPx).length;
    costs.squeezed = t.costExtraLines * extraLines + t.costNarrowColumn * narrow;
  }

  // Cards cost more with more columns, and more when there is plenty of width (wasted space).
  if (n <= t.maxCardColumns) costs.cards = 1 + 0.25 * n + 2 * Math.min(1, available / sMax);

  costs.scroll = t.costScroll * Math.min(2, Math.max(1, sMin / available));

  let variant: TableVariant;
  let reason: string;
  if (t.variant !== 'auto') {
    variant = t.variant;
    reason = `forced by config (tables.variant = "${t.variant}")`;
  } else {
    variant = (Object.keys(costs) as TableVariant[]).reduce((best, v) => (costs[v] < costs[best] ? v : best), 'natural');
    reason =
      variant === 'natural'
        ? 'all cells fit on one line'
        : variant === 'squeezed'
          ? 'fits with wrapping; cheaper than cards or scrolling'
          : variant === 'cards'
            ? 'too narrow for columns; few enough columns to stack as cards'
            : 'too many or too wide columns; horizontal scroll';
  }
  const widths = variant === 'scroll' ? [...max] : variant === 'natural' ? [...max] : squeezed;
  return { variant, widths, costs, reason };
}

/**
 * Gravity column widths (water-filling).
 * Every column starts at its min-content width. The spare width is poured in, each still-open
 * column taking a share proportional to  want_j * (mass_j / averageMass)^exponent,  where
 * want_j = max_j - min_j. A column that reaches its max-content width is closed and its extra
 * share flows to the others. exponent 0 = classic proportional squeeze; higher = heavier
 * columns (more important content) win more of the width.
 */
export function gravityWidths(min: number[], max: number[], mass: number[], available: number, exponent = 1): number[] {
  const n = min.length;
  const w = [...min];
  let spare = available - sum(min);
  if (spare <= 0) return w;
  const avg = sum(mass) / Math.max(1, n) || 1;
  const open = new Set(min.map((_, j) => j).filter((j) => max[j] > min[j]));
  for (let guard = 0; guard < n + 1 && spare > 0.01 && open.size; guard++) {
    const weight = new Map<number, number>();
    for (const j of open) weight.set(j, (max[j] - min[j]) * Math.pow(Math.max(1e-6, mass[j] / avg), exponent));
    const total = [...weight.values()].reduce((a, b) => a + b, 0);
    if (total <= 0) break;
    let used = 0;
    for (const j of [...open]) {
      const give = (spare * weight.get(j)!) / total;
      const room = max[j] - w[j];
      if (give >= room) {
        w[j] = max[j];
        used += room;
        open.delete(j);
      } else {
        w[j] += give;
        used += give;
      }
    }
    spare -= used;
  }
  return w;
}
