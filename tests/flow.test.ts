import { describe, expect, it } from 'vitest';
import { Lexer } from 'marked';
import { alphaRows, blockedInterval, flowText, freeSegments, halfWidthAt, type Obstacle, type FlowOptions } from '../src/flow';
import { computeMasses, wordsFromTokens } from '../src/gravity';

const circle: Obstacle = { shape: 'ellipse', x: 200, y: 100, w: 100, h: 100 };

describe('obstacle geometry', () => {
  it('ellipse half-width follows x²/a² + y²/b² = 1 (grown by the margin)', () => {
    expect(halfWidthAt(circle, 0, 0)).toBeCloseTo(50);
    expect(halfWidthAt(circle, 30, 0)).toBeCloseTo(40); // 50 * sqrt(1 - 0.36)
    expect(halfWidthAt(circle, 0, 10)).toBeCloseTo(60);
    expect(halfWidthAt(circle, 61, 10)).toBe(-1);
  });

  it('rounded box: straight sides, then circular corners of radius r + margin', () => {
    const box: Obstacle = { shape: 'rounded', x: 0, y: 0, w: 100, h: 100, radius: 20 };
    expect(halfWidthAt(box, 30, 0)).toBe(50);
    expect(halfWidthAt(box, 50, 0)).toBeCloseTo(30); // top edge: a - r
    expect(halfWidthAt(box, 40, 0)).toBeCloseTo(30 + Math.sqrt(400 - 100));
  });

  it('a band takes the widest point of a convex shape inside it', () => {
    // band 140..160 contains the centre y = 150 -> full width
    expect(blockedInterval(circle, 0, 140, 160)).toEqual([200, 300]);
    // band 100..110: widest at y = 110 (dy = -40) -> half-width 30
    const b = blockedInterval(circle, 0, 100, 110)!;
    expect(b[0]).toBeCloseTo(220);
    expect(b[1]).toBeCloseTo(280);
    expect(blockedInterval(circle, 0, 300, 320)).toBeNull();
  });

  it('alpha outline: union of the opaque rows in the band, grown by the margin', () => {
    const o: Obstacle = { shape: 'alpha', x: 100, y: 0, w: 100, h: 100, rows: Array.from({ length: 10 }, (_, r) => (r < 5 ? [0.4, 0.6] : [0, 1]) as [number, number]) };
    expect(blockedInterval(o, 0, 0, 10)).toEqual([140, 160]);
    expect(blockedInterval(o, 5, 0, 10)).toEqual([135, 165]);
    expect(blockedInterval(o, 0, 45, 55)).toEqual([100, 200]);
  });

  it('alphaRows finds the opaque extent of each pixel row', () => {
    const w = 4;
    const data = new Uint8ClampedArray(w * 2 * 4);
    data[(0 * w + 1) * 4 + 3] = 255;
    data[(0 * w + 2) * 4 + 3] = 255;
    expect(alphaRows(data, w, 2)).toEqual([[0.25, 0.75], null]);
  });
});

describe('free segments', () => {
  it('an obstacle in the middle leaves a left and a right segment', () => {
    const segs = freeSegments(0, 140, 20, 500, [circle], 0, 30);
    expect(segs.map((s) => [s.side, Math.round(s.x), Math.round(s.width)])).toEqual([
      ['left', 0, 200],
      ['right', 300, 200],
    ]);
  });
  it('slivers narrower than the minimum are dropped', () => {
    const near: Obstacle = { ...circle, x: 20 };
    expect(freeSegments(0, 140, 20, 500, [near], 0, 30).map((s) => s.side)).toEqual(['right']);
  });
  it('overlapping obstacles merge', () => {
    const two = [circle, { ...circle, x: 260 }];
    expect(freeSegments(0, 140, 20, 600, two, 0, 30).length).toBe(2);
  });
});

describe('flowing text around an obstacle', () => {
  const text = 'Text should behave like air around an obstacle when you drop an image into the middle of a paragraph and every line becomes a band that the words fill on both sides. '.repeat(4);
  const bodies = computeMasses(wordsFromTokens(Lexer.lexInline(text.trim())));
  const widths = bodies.map((b) => b.text.length * 8);
  const opts: FlowOptions = { width: 500, lineHeight: 24, space: 4, obstacles: [{ shape: 'ellipse', x: 180, y: 30, w: 140, h: 140 }], margin: 10, minSegment: 48, mode: 'gravity', align: 'start' };

  for (const mode of ['gravity', 'greedy'] as const) {
    it(`${mode}: places every word once, in order, never overlapping the obstacle`, () => {
      const lay = flowText(bodies, widths, { ...opts, mode });
      expect(lay.words.map((w) => w.index)).toEqual(bodies.map((_, i) => i));
      for (const w of lay.words) {
        const b = blockedInterval(opts.obstacles[0], opts.margin, w.y, w.y + opts.lineHeight);
        if (b) expect(w.x + w.width <= b[0] + 0.01 || w.x >= b[1] - 0.01).toBe(true);
        expect(w.x + w.width).toBeLessThanOrEqual(opts.width + 0.01);
      }
      // text flows on both sides of the obstacle
      const sides = new Set(lay.used.map((k) => lay.segments[k]?.side));
      expect(sides.has('left') && sides.has('right')).toBe(true);
    });
  }

  it('gravity costs no more than greedy under its own cost model', () => {
    const gr = flowText(bodies, widths, { ...opts, mode: 'gravity' });
    const gd = flowText(bodies, widths, { ...opts, mode: 'greedy' });
    expect(gr.cost.total).toBeLessThanOrEqual(gd.cost.total + 1e-6);
  });

  it('justify fills each non-final segment exactly', () => {
    const lay = flowText(bodies, widths, { ...opts, align: 'justify' });
    const bySeg = new Map<number, typeof lay.words>();
    for (const w of lay.words) bySeg.set(w.segment, [...(bySeg.get(w.segment) ?? []), w]);
    const lastSeg = lay.words[lay.words.length - 1].segment;
    for (const [k, ws] of bySeg) {
      if (k === lastSeg || ws.length < 2) continue;
      const s = lay.segments[k];
      const end = ws[ws.length - 1].x + ws[ws.length - 1].width;
      expect(end).toBeCloseTo(s.x + s.width, 3);
    }
  });

  it('no obstacle: a normal paragraph', () => {
    const lay = flowText(bodies, widths, { ...opts, obstacles: [] });
    expect(new Set(lay.used.map((k) => lay.segments[k].side))).toEqual(new Set(['full']));
  });

  it('is fast enough for every frame of a drag', () => {
    const lay = flowText(bodies, widths, opts);
    expect(lay.ms).toBeLessThan(50);
  });
});
