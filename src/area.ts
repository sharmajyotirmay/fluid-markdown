import type { AreaClass, FluidConfig } from './config';

export interface AreaInfo {
  width: number;
  height: number;
  /** How many characters fit on one line at the user's root font size. */
  charsAtRoot: number;
  areaClass: AreaClass;
  /** True when fewer than `shortBelowLines` lines fit on one screen. */
  short: boolean;
}

/**
 * Classify the area by character capacity instead of pixels, so the classes follow the font.
 * C0 = W / (c * R), c = average char width in em, R = root font size in px.
 */
export function classifyArea(width: number, height: number, rootFontPx: number, charWidthEm: number, cfg: FluidConfig): AreaInfo {
  const charsAtRoot = width / (charWidthEm * rootFontPx);
  const a = cfg.areas;
  const areaClass: AreaClass =
    charsAtRoot < a.xsBelow ? 'XS' : charsAtRoot < a.sBelow ? 'S' : charsAtRoot < a.mBelow ? 'M' : charsAtRoot < a.lBelow ? 'L' : 'XL';
  const linesAtRoot = height / (rootFontPx * cfg.text.lineHeightAt75);
  return { width, height, charsAtRoot, areaClass, short: linesAtRoot < a.shortBelowLines };
}
