// Image rules (spec 4.2 and 4.3).
import type { FluidConfig } from '../config';
import { bisect, clamp } from '../math';
import { textHeight, type TextMeasurer } from '../metrics';
import type { Typography } from '../typography';

export interface Size {
  w: number;
  h: number;
}

/** Standalone figure: never upscale, never wider than the column, never taller than maxHeightShare of the screen. */
export function figureSize(natural: Size, available: number, screenHeight: number, cfg: FluidConfig): Size {
  const a = natural.w / natural.h;
  let w = Math.min(natural.w, available);
  const maxH = cfg.images.maxHeightShare * screenHeight;
  if (w / a > maxH) w = maxH * a;
  return { w, h: w / a };
}

export interface MediaTextDecision {
  mode: 'side' | 'stack';
  imageWidth: number;
  imageHeight: number;
  reason: string;
}

export function decideMediaText(natural: Size | undefined, text: string, typo: Typography, screenHeight: number, m: TextMeasurer, cfg: FluidConfig): MediaTextDecision {
  const M = typo.measure;
  const stack = (reason: string): MediaTextDecision => {
    const s = natural ? figureSize(natural, M, screenHeight, cfg) : { w: M, h: 0 };
    return { mode: 'stack', imageWidth: s.w, imageHeight: s.h, reason };
  };
  const img = cfg.images;
  if (img.float === 'never') return stack('forced by config (images.float = "never")');
  if (!natural) return stack('image size unknown until it loads');

  const a = natural.w / natural.h;
  const gap = img.sideGapEm * typo.fontSize;
  // Small images (thumbnails) may sit beside text at their own size.
  const minImg = Math.min(Math.max(img.minSideImagePx, 0.3 * M), natural.w);
  const minChars = natural.w <= img.thumbnailMaxPx ? img.minThumbTextChars : img.minSideTextChars;
  const maxImg = Math.min(natural.w, M - gap - minChars * m.charWidthEm * typo.fontSize, img.maxHeightShare * screenHeight * a);
  if (maxImg < minImg) return stack(`side by side would leave text under ${minChars} characters per line`);
  if (img.float === 'auto' && a > 1.5) return stack(`wide image (aspect ${a.toFixed(2)}) reads better full width`);

  // Solve w so the image height matches the height of the text beside it.
  const textH = (w: number) => textHeight(text, M - w - gap, typo.fontSize, typo.lineHeight, m);
  const w = clamp(minImg, bisect((w) => w / a - textH(w), minImg, maxImg), maxImg);
  return { mode: 'side', imageWidth: w, imageHeight: w / a, reason: `side by side: image ${Math.round(w)}px, text keeps ${Math.floor((M - w - gap) / (m.charWidthEm * typo.fontSize))} chars/line` };
}
