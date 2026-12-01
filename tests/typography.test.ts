import { describe, expect, it } from 'vitest';
import { classifyArea } from '../src/area';
import { solveTypography } from '../src/typography';
import { defaultConfig, mergeConfig } from '../src/config';

const c = 0.5; // average char width in em
const R = 16;
const solve = (W: number, H: number, cfg = defaultConfig) => solveTypography(classifyArea(W, H, R, c, cfg), R, c, cfg);

describe('area classes', () => {
  it.each([
    [200, 'XS'],
    [375, 'S'],
    [600, 'M'],
    [1000, 'L'],
    [1920, 'XL'],
  ])('%ipx wide -> %s', (W, cls) => {
    expect(classifyArea(W, 800, R, c, defaultConfig).areaClass).toBe(cls);
  });
  it('flags short areas', () => {
    expect(classifyArea(800, 300, R, c, defaultConfig).short).toBe(true);
    expect(classifyArea(800, 900, R, c, defaultConfig).short).toBe(false);
  });
});

describe('base typography', () => {
  it('never goes below the root font size on narrow screens', () => {
    expect(solve(320, 800).fontSize).toBe(16);
  });
  it('aims for ~66 characters per line when possible', () => {
    const t = solve(600, 900);
    expect(t.fontSize).toBeCloseTo(600 / (66 * c), 5);
    expect(t.charsPerLine).toBeCloseTo(66, 0);
  });
  it('caps the column at 75 characters on wide screens', () => {
    const t = solve(1920, 1080);
    expect(t.fontSize).toBe(20); // 1.25 * root
    expect(t.charsPerLine).toBeCloseTo(75, 5);
    expect(t.measure).toBeLessThan(1920);
  });
  it('shrinks the font on short screens (height guard) but not below root', () => {
    const tall = solve(660, 1000);
    const short = solve(660, 350);
    expect(short.fontSize).toBeLessThan(tall.fontSize);
    expect(short.fontSize).toBeGreaterThanOrEqual(16);
    expect(short.decidedBy).toMatch(/height/);
  });
  it('gives longer lines more line height', () => {
    expect(solve(1200, 900).lineHeight).toBeGreaterThan(solve(320, 900).lineHeight);
  });
  it('heading ratio grows with the area and h1 > h2 > ... > h5', () => {
    const small = solve(320, 800);
    const big = solve(1920, 1080);
    expect(big.headingRatio).toBeGreaterThan(small.headingRatio);
    const h = big.headingSizes;
    expect(h[0]).toBeGreaterThan(h[1]);
    expect(h[3]).toBeGreaterThan(h[4]);
  });
  it('respects config overrides', () => {
    const cfg = mergeConfig(defaultConfig, { text: { targetChars: 50 } });
    expect(solve(600, 900, cfg).fontSize).toBeCloseTo(Math.min(20, 600 / (50 * c)), 5);
  });
});
