// Font measurement. In the browser we measure with canvas (no DOM reflow).
// In tests (no canvas) we fall back to average character widths.

export interface TextMeasurer {
  /** Width in px of `text` at `fontSizePx`. */
  width(text: string, fontSizePx: number, mono?: boolean, bold?: boolean): number;
  /** Average character width in em for body text and monospace. */
  charWidthEm: number;
  monoCharWidthEm: number;
}

const SAMPLE = 'The quick brown fox jumps over the lazy dog, then reads a long paragraph of ordinary English text.';

export function approximateMeasurer(charWidthEm = 0.5, monoCharWidthEm = 0.6): TextMeasurer {
  return {
    charWidthEm,
    monoCharWidthEm,
    width: (text, size, mono, bold) => text.length * size * (mono ? monoCharWidthEm : charWidthEm * (bold ? 1.06 : 1)),
  };
}

export function canvasMeasurer(bodyFont: string, monoFont: string): TextMeasurer {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const ctx = canvas?.getContext('2d');
  if (!ctx) return approximateMeasurer();
  const cache = new Map<string, number>();
  const measureAt100 = (text: string, mono: boolean, bold: boolean) => {
    const key = `${mono ? 'm' : bold ? 'b' : 'r'}|${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = `${bold ? '700 ' : ''}100px ${mono ? monoFont : bodyFont}`;
      w = ctx.measureText(text).width;
      if (cache.size > 5000) cache.clear();
      cache.set(key, w);
    }
    return w;
  };
  return {
    charWidthEm: measureAt100(SAMPLE, false, false) / SAMPLE.length / 100,
    monoCharWidthEm: measureAt100('0123456789abcdef', true, false) / 16 / 100,
    width: (text, size, mono = false, bold = false) => (measureAt100(text, mono, bold) * size) / 100,
  };
}

/**
 * Greedy line wrapping using measured word widths. Returns the number of lines.
 * Close to what the browser does for normal text; used to predict height before rendering.
 */
export function countLines(text: string, maxWidth: number, fontSizePx: number, m: TextMeasurer, mono = false): number {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const space = m.width(' ', fontSizePx, mono);
  let lines = 1;
  let lineWidth = 0;
  for (const word of words) {
    const w = m.width(word, fontSizePx, mono);
    if (lineWidth === 0) {
      lineWidth = w;
      // A single word wider than the line wraps onto several lines (overflow-wrap: anywhere).
      if (w > maxWidth) {
        lines += Math.ceil(w / maxWidth) - 1;
        lineWidth = w % maxWidth;
      }
    } else if (lineWidth + space + w <= maxWidth) {
      lineWidth += space + w;
    } else {
      lines++;
      lineWidth = Math.min(w, maxWidth);
    }
  }
  return lines;
}

export function textHeight(text: string, maxWidth: number, fontSizePx: number, lineHeight: number, m: TextMeasurer): number {
  return countLines(text, maxWidth, fontSizePx, m) * fontSizePx * lineHeight;
}
