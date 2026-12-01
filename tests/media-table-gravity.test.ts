import { describe, expect, it } from 'vitest';
import { Lexer } from 'marked';
import { computeMasses, wordsFromTokens } from '../src/gravity';
import { approximateMeasurer } from '../src/metrics';
import { classifyArea } from '../src/area';
import { solveTypography } from '../src/typography';
import { defaultConfig } from '../src/config';
import { mediaCandidates, imageImportance, defaultMediaWeights, type MediaGravityInput } from '../src/rules/mediaGravity';
import { gravityWidths, squeezeWidths } from '../src/rules/table';

const m = approximateMeasurer(0.5, 0.6);
const bodiesOf = (md: string) => computeMasses(wordsFromTokens((Lexer.lex(md) as any[]).flatMap((t) => t.tokens ?? [])));
const TEXT = 'This paragraph describes the photo in detail, explaining what the reader sees and why it matters for the rest of the article. '.repeat(3);

function input(W: number, natural: { w: number; h: number }, alt = 'A portrait photo of the author', H = 900): MediaGravityInput {
  const typo = solveTypography(classifyArea(W, H, 16, 0.5, defaultConfig), 16, 0.5, defaultConfig);
  return {
    image: { natural, alt },
    bodies: bodiesOf(TEXT),
    typo,
    screenHeight: H,
    m,
    minSideImagePx: 200,
    minSideTextChars: 45,
    maxHeightShare: 0.6,
    gapEm: 1.5,
    direction: 'ltr',
    weights: defaultMediaWeights,
  };
}

describe('image importance', () => {
  it('decorative images are light, titled and described images are heavy', () => {
    expect(imageImportance({ natural: { w: 1, h: 1 }, alt: '' })).toBeLessThan(1);
    expect(imageImportance({ natural: { w: 1, h: 1 }, alt: 'a b c', title: 't' })).toBeGreaterThan(imageImportance({ natural: { w: 1, h: 1 }, alt: 'a b c' }));
  });
});

describe('image + text gravity placement', () => {
  it('phone: only stacking is feasible', () => {
    const best = mediaCandidates(input(375, { w: 600, h: 800 }))[0];
    expect(best.mode).toBe('stack');
    expect(best.feasible).toBe(true);
  });
  it('laptop portrait image: goes beside or wraps, never breaks the 45-char rule', () => {
    const all = mediaCandidates(input(1200, { w: 600, h: 800 }));
    expect(all[0].mode).not.toBe('stack');
    for (const c of all.filter((c) => c.feasible && c.mode !== 'stack')) {
      for (const l of c.lines) expect(l.width / (0.5 * 20)).toBeGreaterThanOrEqual(45 - 1e-6);
    }
  });
  it('wide landscape image stacks on a laptop', () => {
    expect(mediaCandidates(input(1200, { w: 1600, h: 500 }))[0].mode).toBe('stack');
  });
  it('candidates are sorted by cost with feasible ones first', () => {
    const all = mediaCandidates(input(1200, { w: 600, h: 800 }));
    const feasible = all.filter((c) => c.feasible);
    for (let i = 1; i < feasible.length; i++) expect(feasible[i].cost.total).toBeGreaterThanOrEqual(feasible[i - 1].cost.total);
    expect(all.indexOf(feasible[feasible.length - 1])).toBe(feasible.length - 1);
  });
  it('centre of mass lies between image and text centres', () => {
    const c = mediaCandidates(input(1200, { w: 600, h: 800 }))[0];
    const lo = Math.min(c.imageCenter.x, c.textCenter.x) - 1e-6;
    const hi = Math.max(c.imageCenter.x, c.textCenter.x) + 1e-6;
    expect(c.center.x).toBeGreaterThanOrEqual(lo);
    expect(c.center.x).toBeLessThanOrEqual(hi);
  });
});

describe('gravity table widths', () => {
  const min = [60, 60, 60];
  const max = [200, 200, 200];
  it('exponent 0 equals the classic squeeze', () => {
    const g = gravityWidths(min, max, [1, 5, 1], 400, 0);
    const c = squeezeWidths(min, max, 400);
    g.forEach((w, j) => expect(w).toBeCloseTo(c[j]));
  });
  it('heavier columns get more width, total stays exact, never past max-content', () => {
    const g = gravityWidths(min, max, [1, 5, 1], 400, 1);
    expect(g[1]).toBeGreaterThan(g[0]);
    expect(g.reduce((a, b) => a + b)).toBeCloseTo(400);
    g.forEach((w, j) => expect(w).toBeLessThanOrEqual(max[j] + 1e-9));
  });
  it('spare width from a capped column flows to the others', () => {
    const g = gravityWidths([60, 60], [80, 400], [100, 1], 300, 1);
    expect(g[0]).toBeCloseTo(80);
    expect(g[1]).toBeCloseTo(220);
  });
});

describe('drag overrides (mass multipliers)', () => {
  it('a heavier image is never shown smaller', () => {
    const base = mediaCandidates(input(1200, { w: 600, h: 800 }))[0];
    const heavy = mediaCandidates({ ...input(1200, { w: 600, h: 800 }), imageMassScale: 8 })[0];
    expect(heavy.imageWidth).toBeGreaterThanOrEqual(base.imageWidth);
    expect(heavy.imageMass).toBeGreaterThan(base.imageMass);
  });
  it('a heavier column gets more width', () => {
    const w1 = gravityWidths([60, 60, 60], [300, 300, 300], [10, 10, 10], 400, 1);
    const w2 = gravityWidths([60, 60, 60], [300, 300, 300], [10, 10, 40], 400, 1);
    expect(w2[2]).toBeGreaterThan(w1[2]);
  });
});
