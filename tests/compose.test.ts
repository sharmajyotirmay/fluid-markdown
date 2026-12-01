import { describe, expect, it } from 'vitest';
import { defaultCompose, gridWidths, pressure, relationGap, snapToRhythm, viterbi, type Option } from '../src/compose';
import { parseMarkdown } from '../src/model';

describe('viterbi (joint choice)', () => {
  it('matches brute force on random chains', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let trial = 0; trial < 30; trial++) {
      const n = 2 + Math.floor(rnd() * 4);
      const opts: Option<number>[][] = Array.from({ length: n }, () => Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, k) => ({ value: k, local: rnd() * 5 })));
      const table = Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => rnd() * 4));
      const pair = (_i: number, a: number, _j: number, b: number) => table[a][b];
      const r = viterbi(opts, pair);
      let best = Infinity;
      const walk = (i: number, prev: number, acc: number) => {
        if (i === n) return void (best = Math.min(best, acc));
        opts[i].forEach((o) => walk(i + 1, o.value, acc + o.local + (i ? pair(i - 1, prev, i, o.value) : 0)));
      };
      walk(0, -1, 0);
      expect(r.total).toBeCloseTo(best, 9);
      expect(r.total).toBeLessThanOrEqual(r.greedyTotal + 1e-9);
    }
  });
  it('alternates sides when the local preference is weak', () => {
    const o = (start: number, end: number): Option<string>[] => [
      { value: 'start', local: start },
      { value: 'end', local: end },
    ];
    const pair = (_i: number, a: string, _j: number, b: string) => (a === b ? 3 : 0);
    expect(viterbi([o(5, 5.5), o(5, 5.5), o(5, 5.5)], pair).chosen).toEqual(['start', 'end', 'start']);
    // A strong local preference still wins.
    expect(viterbi([o(5, 20), o(5, 20)], pair).chosen).toEqual(['start', 'start']);
  });
});

describe('relational spacing', () => {
  const [h2, p1, list] = parseMarkdown('## Title\n\nIntro text that introduces:\n\n- a\n- b');
  const [p2, p3, h3] = parseMarkdown('Para one.\n\nPara two.\n\n### Sub');
  it('heading binds tightly to its content', () => {
    expect(relationGap(h2, p1, defaultCompose).lines).toBeLessThan(relationGap(p2, p3, defaultCompose).lines);
  });
  it('a paragraph ending with ":" binds to the list it introduces', () => {
    expect(relationGap(p1, list, defaultCompose).reason).toMatch(/introduces/);
  });
  it('higher-level sections get more space', () => {
    expect(relationGap(p2, h2, defaultCompose).lines).toBeGreaterThan(relationGap(p2, h3, defaultCompose).lines);
  });
});

describe('pressure', () => {
  it('relaxes short documents, compresses long ones, monotone in between', () => {
    expect(pressure(500, 900, defaultCompose)).toBe(defaultCompose.pressureMax);
    expect(pressure(9000, 900, defaultCompose)).toBe(defaultCompose.pressureMin);
    expect(pressure(1800, 900, defaultCompose)).toBeGreaterThan(pressure(3000, 900, defaultCompose));
  });
});

describe('grid and rhythm', () => {
  it('grid widths are column fractions inside the allowed range', () => {
    gridWidths(800, 200, 420, defaultCompose.gridFractions).forEach((w, i) => expect(w).toBeCloseTo([200, 800 / 3, 320, 400][i]));
    expect(gridWidths(800, 200, 210, [0.5])).toEqual([210]);
  });
  it('snaps heights to whole lines with a small width change', () => {
    const r = snapToRhythm(300, 0.75, 30);
    expect(r.h % 30).toBeCloseTo(0);
    expect(Math.abs(r.w - 300) / 300).toBeLessThanOrEqual(0.06);
    expect(r.w / r.h).toBeCloseTo(0.75);
  });
  it('never grows past the max width', () => {
    expect(snapToRhythm(300, 0.75, 30, 0.06, 300).w).toBeLessThanOrEqual(300);
  });
});
