import { defaultGravity, type GravityConfig } from './gravity';
import { defaultMediaWeights, type MediaWeights } from './rules/mediaGravity';
import { defaultCompose, type ComposeConfig } from './compose';
import { defaultInfer, type InferConfig } from './infer';

// Every number used by the rules lives here, so you can tune it without touching the math.
// Pass a partial object to createFluidMarkdown(..., { config }) to override any value.

export type AreaClass = 'XS' | 'S' | 'M' | 'L' | 'XL';

export interface FluidConfig {
  text: {
    /** Ideal characters per line. */
    targetChars: number;
    /** Never fewer characters per line than this when we can avoid it. */
    minChars: number;
    /** Never more characters per line than this: extra width becomes margin. */
    maxChars: number;
    /** Max font size as a multiple of the user's root font size. */
    maxFontScale: number;
    /** Try to keep at least this many lines visible on a short screen. */
    minVisibleLines: number;
    /** Line height at 40 chars per line and at 75 chars per line. */
    lineHeightAt40: number;
    lineHeightAt75: number;
    /** Gap between paragraphs, in line heights. */
    paragraphGap: number;
  };
  headings: {
    /** Type-scale ratio on the smallest and largest areas. */
    ratioMin: number;
    ratioMax: number;
    /** Scale step for h1..h6 (size = base * ratio^step). */
    steps: [number, number, number, number, number, number];
    /** Gap above and below headings, in line heights. */
    spaceAbove: number;
    spaceBelow: number;
  };
  /** Area class thresholds in "characters per line at 16px". */
  areas: { xsBelow: number; sBelow: number; mBelow: number; lBelow: number; shortBelowLines: number };
  lists: { indentEm: number; maxIndentShare: number; flattenDepthOnXS: number; /** Gravity: base gap above each list item, in line heights (scaled by item mass). */ itemGap: number };
  images: {
    /** Max image height as a share of the visible height. */
    maxHeightShare: number;
    /** Images shorter than this many px are treated as inline icons/badges. */
    inlineMaxHeight: number;
    /** Side-by-side image + text only if text keeps this many characters per line. */
    minSideTextChars: number;
    /** ...and the image is at least this wide (px) */
    minSideImagePx: number;
    /** Images displayed at most this wide count as thumbnails (media objects). */
    thumbnailMaxPx: number;
    /** Text beside a thumbnail is short metadata, so it may be narrower than minSideTextChars. */
    minThumbTextChars: number;
    sideGapEm: number;
    /** "auto" uses the math; "never" always stacks; "always" floats when possible. */
    float: 'auto' | 'never' | 'always';
    /** Gallery target row height: clamp(min, visibleHeight * share, max). */
    galleryRowMin: number;
    galleryRowShare: number;
    galleryRowMax: number;
    hideDecorativeOn: AreaClass[];
  };
  tables: {
    /** Columns narrower than this (in characters) count as unreadable. */
    minColumnChars: number;
    /** Cards are only allowed with this many columns or fewer. */
    maxCardColumns: number;
    /** Cost weights used to pick the table variant. */
    costScroll: number;
    costExtraLines: number;
    costNarrowColumn: number;
    /** Collapse tables with more rows than this. */
    collapseRowsSmall: number;
    collapseRowsLarge: number;
    /** Force a variant: "auto" | "natural" | "squeezed" | "cards" | "scroll" */
    variant: 'auto' | 'natural' | 'squeezed' | 'cards' | 'scroll';
  };
  code: {
    minScale: number;
    maxScale: number;
    /** Languages that wrap long lines instead of scrolling. */
    wrapLanguages: string[];
    /** Show at most max(minVisibleLines, share * screen lines) before collapsing. */
    minVisibleLines: number;
    visibleShare: number;
  };
  /** Paragraph gravity model (see src/gravity.ts). Off by default. */
  gravity: GravityConfig & {
    /** Use gravity line breaking and mass-based spacing for paragraphs. */
    enabled: boolean;
    /** Use mass-based spacing after paragraphs. */
    spacing: boolean;
    /** Image + text placement weights (src/rules/mediaGravity.ts). */
    media: MediaWeights;
    tables: {
      /** 0 = classic proportional squeeze; higher = heavier columns get more width. */
      exponent: number;
      /** Header cells count this much more than body cells. */
      headerWeight: number;
      /** In card layout, show the heaviest column as the card title. */
      cardTitle: boolean;
    };
  };
  /** Document composition (src/compose.ts): joint choices, relational spacing, grid and rhythm. */
  compose: ComposeConfig;
  /** Structure inference for plain-text input (src/infer.ts). */
  infer: InferConfig;
  /** Cards inferred from plain text (place cards etc.). */
  cards: { minChars: number; maxColumns: number };
  /** Where to read the available height from. */
  heightSource: 'auto' | 'container' | 'viewport';
}

export const defaultConfig: FluidConfig = {
  text: {
    targetChars: 66,
    minChars: 45,
    maxChars: 75,
    maxFontScale: 1.25,
    minVisibleLines: 15,
    lineHeightAt40: 1.35,
    lineHeightAt75: 1.6,
    paragraphGap: 0.75,
  },
  headings: {
    ratioMin: 1.15,
    ratioMax: 1.3,
    steps: [4, 3, 2, 1, 0, 0],
    spaceAbove: 1.5,
    spaceBelow: 0.5,
  },
  areas: { xsBelow: 30, sBelow: 60, mBelow: 110, lBelow: 180, shortBelowLines: 15 },
  lists: { indentEm: 1.5, maxIndentShare: 0.25, flattenDepthOnXS: 2, itemGap: 0.2 },
  images: {
    maxHeightShare: 0.6,
    inlineMaxHeight: 40,
    minSideTextChars: 45,
    minSideImagePx: 200,
    thumbnailMaxPx: 160,
    minThumbTextChars: 20,
    sideGapEm: 1.5,
    float: 'auto',
    galleryRowMin: 120,
    galleryRowShare: 1 / 3,
    galleryRowMax: 320,
    hideDecorativeOn: ['XS'],
  },
  tables: {
    minColumnChars: 13,
    maxCardColumns: 6,
    costScroll: 3,
    costExtraLines: 1,
    costNarrowColumn: 2,
    collapseRowsSmall: 20,
    collapseRowsLarge: 50,
    variant: 'auto',
  },
  code: {
    minScale: 0.8,
    maxScale: 0.95,
    wrapLanguages: ['', 'text', 'txt', 'sh', 'shell', 'bash', 'console', 'log', 'output'],
    minVisibleLines: 12,
    visibleShare: 0.6,
  },
  gravity: {
    ...defaultGravity,
    enabled: false,
    spacing: true,
    media: { ...defaultMediaWeights },
    tables: { exponent: 1, headerWeight: 1.5, cardTitle: true },
  },
  compose: { ...defaultCompose, gaps: { ...defaultCompose.gaps } },
  infer: { ...defaultInfer },
  cards: { minChars: 28, maxColumns: 3 },
  heightSource: 'auto',
};

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends unknown[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function mergeConfig(base: FluidConfig, override?: DeepPartial<FluidConfig>): FluidConfig {
  if (!override) return base;
  const out: any = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, value] of Object.entries(override)) {
    const b = (base as any)[key];
    out[key] = value && typeof value === 'object' && !Array.isArray(value) && b && typeof b === 'object'
      ? mergeConfig(b, value as any)
      : value;
  }
  return out;
}
