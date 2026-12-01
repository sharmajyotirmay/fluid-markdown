// Code block rules (spec 4.5).
import type { FluidConfig } from '../config';
import { clamp } from '../math';

export interface CodeDecision {
  fontSize: number;
  overflow: 'none' | 'wrap' | 'scroll';
  /** Lines shown before "Show more" (Infinity = never collapse). */
  visibleLines: number;
  collapsed: boolean;
  reason: string;
}

export function decideCode(code: string, lang: string, available: number, bodyFont: number, monoCharWidthEm: number, screenLines: number, cfg: FluidConfig): CodeDecision {
  const c = cfg.code;
  const lines = code.split('\n');
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const fontSize = clamp(c.minScale * bodyFont, available / (longest * monoCharWidthEm), c.maxScale * bodyFont);
  const fits = longest * monoCharWidthEm * fontSize <= available;
  const wraps = c.wrapLanguages.includes(lang);
  const overflow = fits ? 'none' : wraps ? 'wrap' : 'scroll';
  const visibleLines = Math.max(c.minVisibleLines, Math.floor(c.visibleShare * screenLines));
  // Don't collapse if only a few lines would be hidden.
  const collapsed = lines.length > visibleLines + 3;
  const reason = fits
    ? `longest line (${longest} chars) fits at ${fontSize.toFixed(1)}px`
    : `longest line (${longest} chars) too wide even at ${fontSize.toFixed(1)}px -> ${overflow}${wraps ? ' (prose-like language)' : ''}`;
  return { fontSize, overflow, visibleLines: collapsed ? visibleLines : Infinity, collapsed, reason };
}
