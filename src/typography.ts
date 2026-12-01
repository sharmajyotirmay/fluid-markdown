import type { FluidConfig } from './config';
import { clamp, interpolate } from './math';
import type { AreaInfo } from './area';

export interface Typography {
  /** Body font size in px. */
  fontSize: number;
  /** Unitless line height. */
  lineHeight: number;
  /** Line height in px: the spacing unit s. */
  lineHeightPx: number;
  /** Width of the text column in px (extra width becomes margin). */
  measure: number;
  /** Characters per line in the text column. */
  charsPerLine: number;
  /** Heading scale ratio used for this area. */
  headingRatio: number;
  /** Font sizes for h1..h6 in px. */
  headingSizes: number[];
  /** Lines of body text visible in one screen. */
  visibleLines: number;
  /** Notes about which rule decided the font size (for the debug panel). */
  decidedBy: string;
}

/**
 * Base typography solve (spec section 3).
 * 1. f = clamp(fMin, W / (targetChars * c), fMax)
 * 2. measure = min(W, maxChars * c * f)
 * 3. height guard: f <= H / (minVisibleLines * lineHeight), but never below fMin
 * 4. lineHeight interpolates with characters per line
 * 5. headings: f * r^step, r interpolates with the area's character capacity
 */
export function solveTypography(area: AreaInfo, rootFontPx: number, charWidthEm: number, cfg: FluidConfig): Typography {
  const t = cfg.text;
  const W = area.width;
  const fMin = rootFontPx;
  const fMax = rootFontPx * t.maxFontScale;

  const fromWidth = W / (t.targetChars * charWidthEm);
  let fontSize = clamp(fMin, fromWidth, fMax);
  let decidedBy = fromWidth < fMin ? 'minimum size (narrow area)' : fromWidth > fMax ? 'maximum size (wide area)' : 'target characters per line';

  // Height guard. We need lineHeight to compute it; use the value for the current measure.
  const lhFor = (f: number) => interpolate(Math.min(W, t.maxChars * charWidthEm * f) / (charWidthEm * f), 40, 75, t.lineHeightAt40, t.lineHeightAt75);
  const heightCap = area.height / (t.minVisibleLines * lhFor(fontSize));
  if (fontSize > heightCap) {
    const capped = Math.max(fMin, heightCap);
    if (capped < fontSize) {
      fontSize = capped;
      decidedBy = 'height guard (short area)';
    }
  }

  const measure = Math.min(W, t.maxChars * charWidthEm * fontSize);
  const charsPerLine = measure / (charWidthEm * fontSize);
  const lineHeight = interpolate(charsPerLine, 40, 75, t.lineHeightAt40, t.lineHeightAt75);
  const headingRatio = interpolate(area.charsAtRoot, cfg.areas.xsBelow, cfg.areas.lBelow, cfg.headings.ratioMin, cfg.headings.ratioMax);
  const headingSizes = cfg.headings.steps.map((s) => fontSize * headingRatio ** s);

  return {
    fontSize,
    lineHeight,
    lineHeightPx: fontSize * lineHeight,
    measure,
    charsPerLine,
    headingRatio,
    headingSizes,
    visibleLines: area.height / (fontSize * lineHeight),
    decidedBy,
  };
}
