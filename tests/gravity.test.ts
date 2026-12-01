import { describe, expect, it } from 'vitest';
import { Lexer } from 'marked';
import { bond, computeMasses, layoutParagraph, potentialAt, spacingFactor, wordsFromTokens, defaultGravity } from '../src/gravity';
import { approximateMeasurer } from '../src/metrics';

const words = (md: string) => wordsFromTokens((Lexer.lex(md) as any[]).flatMap((t) => t.tokens ?? []));
const m = approximateMeasurer(0.5, 0.6);

describe('words from markdown', () => {
  it('keeps emphasis and link targets', () => {
    const w = words('A **bold word** and *it* with `code` and [a link](https://x.y).');
    const find = (t: string) => w.find((x) => x.text.startsWith(t))!;
    expect(find('bold').marks.strong).toBe(true);
    expect(find('it').marks.em).toBe(true);
    expect(find('code').marks.code).toBe(true);
    expect(find('link').href).toBe('https://x.y');
  });
  it('glues emphasis inside a word', () => {
    expect(words('un**believ**able day').map((x) => x.text)).toEqual(['unbelievable', 'day']);
  });
});

describe('mass', () => {
  it('stop words are light, emphasised and long words are heavy', () => {
    const b = computeMasses(words('Later on the **architecture** of the system matters.'));
    const mass = (t: string) => b.find((x) => x.text.startsWith(t))!.mass;
    expect(mass('the')).toBeLessThan(mass('system'));
    expect(mass('architecture')).toBeGreaterThan(mass('system') * 2);
  });
  it('earlier words weigh more than the same word later (primacy)', () => {
    const b = computeMasses(words('Planet one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen Planet'));
    expect(b[0].parts.position).toBeGreaterThan(b[b.length - 1].parts.position);
  });
  it('repeated topic words gain mass', () => {
    const b = computeMasses(words('Gravity is everywhere. Gravity shapes orbits.'));
    expect(b[0].parts.repeat).toBeGreaterThan(1);
  });
  it('proper nouns weigh more than ordinary words', () => {
    const b = computeMasses(words('We flew to Delhi and then home.'));
    expect(b.find((x) => x.text.startsWith('Delhi'))!.parts.lexical).toBeGreaterThan(b.find((x) => x.text === 'home.')!.parts.lexical);
  });
});

describe('layout', () => {
  const text = 'Markdown from a **language model** often arrives as one dense paragraph and the layout engine must decide where each **line break** belongs.';
  const bodies = computeMasses(words(text));
  it('gravity layout never costs more than greedy (same objective)', () => {
    for (const W of [180, 240, 320, 400, 520]) {
      const total = (c: { ragged: number; bonds: number; widow: number; lines: number }) => c.ragged + c.bonds + c.widow + c.lines;
      const gr = layoutParagraph(bodies, W, 16, 1.5, m, defaultGravity, 'greedy');
      const gv = layoutParagraph(bodies, W, 16, 1.5, m, defaultGravity, 'gravity');
      expect(total(gv.cost)).toBeLessThanOrEqual(total(gr.cost) + 1e-9);
      for (const line of gv.lines) {
        const width = line.reduce((s, i) => s + m.width(bodies[i].text, 16, bodies[i].marks.code, bodies[i].marks.strong), 0) + (line.length - 1) * m.width(' ', 16);
        if (line.length > 1) expect(width).toBeLessThanOrEqual(W + 1e-6);
      }
    }
  });
  it('origin is inside the paragraph box and keeps all words', () => {
    const lay = layoutParagraph(bodies, 300, 16, 1.5, m);
    expect(lay.bodies).toHaveLength(bodies.length);
    expect(lay.origin.x).toBeGreaterThan(0);
    expect(lay.origin.x).toBeLessThan(300);
    expect(lay.origin.y).toBeLessThan(lay.height);
  });
  it('bonds are weak across punctuation', () => {
    const b = computeMasses(words('Alpha, Beta Gamma'));
    expect(bond(b[0], b[1])).toBeLessThan(bond(b[1], b[2]));
  });
  it('field pulls further forward than backward', () => {
    const lay = layoutParagraph(computeMasses(words('**Heavy**')), 300, 16, 1.5, m);
    const c = lay.bodies[0].x + lay.bodies[0].width / 2;
    const y = lay.bodies[0].y;
    expect(potentialAt(c + 60, y, lay.bodies, 16)).toBeGreaterThan(potentialAt(c - 60, y, lay.bodies, 16));
  });
  it('spacing factor is bounded', () => {
    expect(spacingFactor(100, 10)).toBe(1.4);
    expect(spacingFactor(1, 10)).toBe(0.8);
  });
});
