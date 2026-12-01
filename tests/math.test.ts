import { describe, expect, it } from 'vitest';
import { bisect, interpolate, linearPartition } from '../src/math';

describe('interpolate', () => {
  it('matches the Utopia clamp example (16px -> 32px over 320 -> 1440)', () => {
    expect(interpolate(320, 320, 1440, 16, 32)).toBe(16);
    expect(interpolate(1440, 320, 1440, 16, 32)).toBe(32);
    expect(interpolate(880, 320, 1440, 16, 32)).toBeCloseTo(24);
  });
  it('clamps outside the range', () => {
    expect(interpolate(100, 320, 1440, 16, 32)).toBe(16);
    expect(interpolate(3000, 320, 1440, 16, 32)).toBe(32);
  });
});

describe('bisect', () => {
  it('solves a monotone equation', () => {
    expect(bisect((x) => x * x - 2, 0, 2, 1e-6)).toBeCloseTo(Math.SQRT2, 5);
  });
  it('returns the closer end when there is no root', () => {
    expect(bisect((x) => x + 10, 0, 5)).toBe(0);
  });
});

describe('linearPartition (justified gallery)', () => {
  it('fills the width exactly on full rows', () => {
    const aspects = [1.5, 1, 0.75, 1.5, 1.33, 1, 2];
    const rows = linearPartition(aspects, 800, 200, 8);
    expect(rows.flatMap((r) => r.items)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const row of rows.slice(0, -1)) {
      const width = row.items.reduce((s, i) => s + aspects[i] * row.height, 0) + 8 * (row.items.length - 1);
      expect(width).toBeCloseTo(800, 5);
    }
  });
  it('keeps row heights near the target', () => {
    const rows = linearPartition(new Array(12).fill(1.5), 900, 200, 8);
    for (const r of rows) expect(Math.abs(r.height - 200)).toBeLessThan(80);
  });
});

describe('linearPartition with image masses (v0.8)', () => {
  const aspects = [1.5, 1.5, 1.5, 1.5, 1.5, 1.5];
  it('weights of 1 change nothing', () => {
    expect(linearPartition(aspects, 900, 200, 8, 6, aspects.map(() => 1))).toEqual(linearPartition(aspects, 900, 200, 8));
  });
  it('a heavy image gets a taller row with fewer neighbours', () => {
    const plain = linearPartition(aspects, 900, 200, 8);
    const heavy = linearPartition(aspects, 900, 200, 8, 6, [1, 1, 9, 1, 1, 1]);
    const rowOf = (rows: typeof plain, i: number) => rows.find((r) => r.items.includes(i))!;
    expect(rowOf(heavy, 2).height).toBeGreaterThan(rowOf(plain, 2).height * 1.5);
    expect(rowOf(heavy, 2).items.length).toBeLessThan(rowOf(plain, 2).items.length);
  });
});
