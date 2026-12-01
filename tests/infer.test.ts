import { describe, expect, it } from 'vitest';
import plain from '../fixtures/ai-answer-plain-text.md?raw';
import htmlSample from '../fixtures/ai-answer-html-images.md?raw';
import { classifyLine, inferStructure, markdownShare, defaultInfer } from '../src/infer';
import { parseDocument, parseMarkdown, type Block } from '../src/model';
import { bond, computeMasses, documentStats, wordsFromTokens } from '../src/gravity';
import { cardColumns } from '../src/render';
import { Lexer } from 'marked';

const types = (bs: Block[]) => bs.map((b) => (b.type === 'heading' ? `h${b.depth}` : b.type));

describe('line classification', () => {
  it('recognises each kind of line', () => {
    expect(classifyLine('(10.111111, 20.222222)').role).toBe('coord');
    expect(classifyLine('4.9 (84.6K) · Studio · Open · 12 Lorem Street').role).toBe('meta');
    expect(classifyLine('Notes: Offers a short visit and a longer walk.').role).toBe('kv');
    expect(classifyLine('Coverage Notes. Most lorem policies in this demo treat the visit as optional.').role).toBe('lead');
    expect(classifyLine('Top Places in Lorem').role).toBe('headingLike');
    expect(classifyLine('a\tb\tc').role).toBe('tabRow');
    expect(classifyLine('    indented\tcode').role).not.toBe('tabRow');
    expect(classifyLine('This is an ordinary sentence that ends with a full stop.').role).toBe('prose');
    expect(classifyLine('## Heading').role).toBe('markdown');
  });

  it('a URL is not a label', () => {
    expect(classifyLine('https: //example.com is down').role).not.toBe('kv');
  });
});

describe('plain-text AI answer fixture', () => {
  const { blocks, inference } = parseDocument(plain);

  it('switches to line mode because the text has no markdown', () => {
    expect(markdownShare(plain)).toBe(0);
    expect(inference.lineMode).toBe(true);
  });

  it('recovers the document outline', () => {
    expect(types(blocks)).toEqual(['paragraph', 'h2', 'paragraph', 'h3', 'cards', 'h2', 'paragraph', 'table', 'h2', 'paragraph', 'paragraph', 'paragraph']);
    const hs = blocks.filter((b): b is Extract<Block, { type: 'heading' }> => b.type === 'heading').map((h) => h.text);
    expect(hs).toEqual(['Top Places in Lorem', 'Place Cards', 'Common Samples & Estimated Notes', 'Eligibility & Practical Considerations']);
  });

  it('builds place cards with rating, status, address and paired map points', () => {
    const cards = blocks.find((b) => b.type === 'cards') as Extract<Block, { type: 'cards' }>;
    expect(cards.cards).toHaveLength(4);
    const c = cards.cards[0];
    expect(c.title).toBe('Alpha Ipsum Studio');
    expect(c.rating).toEqual({ value: 4.9, count: '84.6K' });
    expect(c.tags).toEqual(['Studio']);
    expect(c.status).toBe('Open');
    expect(c.address).toBe('12 Lorem Street, near Ipsum Park');
    expect(c.geo).toEqual({ lat: 10.111111, lon: 20.222222 });
    expect(cards.cards[3].tags).toEqual(['Sample Center']);
    expect(cards.cards[3].geo?.lon).toBeCloseTo(23.222222);
    expect(types(c.body)).toEqual(['list']);
    const list = c.body[0] as Extract<Block, { type: 'list' }>;
    expect(list.items).toHaveLength(2);
  });

  it('turns tab-separated lines into a table', () => {
    const t = blocks.find((b) => b.type === 'table') as Extract<Block, { type: 'table' }>;
    expect(t.header.map((h) => h.text)).toEqual(['Item', 'Key Detail', 'Best Suited For', 'Approx. Note']);
    expect(t.rows).toHaveLength(6);
    expect(t.rows[3][1].text).toContain('(<4 mm)');
  });

  it('bolds lead phrases and tidies spaces left by removed citations', () => {
    const last = blocks.filter((b) => b.type === 'paragraph').slice(-3) as Extract<Block, { type: 'paragraph' }>[];
    expect((last[0].tokens[0] as any).type).toBe('strong');
    expect(last[0].text.startsWith('Basic Sample Requirements.')).toBe(true);
    expect(last[0].text).toContain('18 years old,');
    expect((blocks[0] as any).text).toContain('and amet. Total');
  });

  it('logs every inference', () => {
    const roles = inference.decisions.map((d) => d.role);
    expect(roles).toEqual(expect.arrayContaining(['document', 'heading', 'coord', 'card', 'tabRow', 'lead']));
  });
});

describe('pasted variants of the same answer', () => {
  const table = (md: string) => parseMarkdown(md).find((b) => b.type === 'table') as Extract<Block, { type: 'table' }> | undefined;
  const expected = types(parseMarkdown(plain));

  it('tabs written as &#x9; entities (and &amp; for &)', () => {
    const md = plain.replace(/\t/g, '&#x9;').replace(/&(?!#x9;)/g, '&amp;');
    expect(types(parseMarkdown(md))).toEqual(expected);
    expect(table(md)!.rows).toHaveLength(6);
    expect(parseMarkdown(md).some((b) => b.type === 'heading' && b.text === 'Common Samples & Estimated Notes')).toBe(true);
  });

  it('double-escaped &amp;#x9;', () => {
    expect(table(plain.replace(/\t/g, '&amp;#x9;'))!.header).toHaveLength(4);
  });

  it('tabs turned into runs of spaces by copy-paste', () => {
    const md = plain.replace(/\t/g, '   ');
    expect(types(parseMarkdown(md))).toEqual(expected);
    expect(table(md)!.rows[5][3].text).toBe('six to seven plus');
  });

  it('tabs turned into non-breaking spaces', () => {
    expect(table(plain.replace(/\t/g, '\u00a0'))!.rows).toHaveLength(6);
  });

  it('ordinary prose with a double space is not a table', () => {
    const md = 'Intro line one.  Then more text here.\nSecond line follows here.\n\nHeading Here\nBody text that follows the heading.';
    expect(types(parseMarkdown(md))).not.toContain('table');
  });
});

describe('markdown is left alone', () => {
  it('does not use line mode for real markdown', () => {
    const md = '# Title\n\nSome text\nthat wraps.\n\n- a\n- b\n';
    const r = inferStructure(md);
    expect(r.lineMode).toBe(false);
    expect(types(parseMarkdown(md))).toEqual(['h1', 'paragraph', 'list']);
  });

  it('the v0.6 HTML-image fixture still parses the same way', () => {
    expect(inferStructure(htmlSample).lineMode).toBe(false);
    expect(types(parseMarkdown(htmlSample))).toEqual(types(parseMarkdown(htmlSample, { ...defaultInfer, mode: 'never' })));
  });

  it('still fixes tab tables inside markdown', () => {
    const md = '# T\n\nIntro with **bold**.\n\nA\tB\n1\t2\n';
    expect(types(parseMarkdown(md))).toEqual(['h1', 'paragraph', 'table']);
  });
});

describe('weights: information and entities', () => {
  const masses = (s: string, stats?: ReturnType<typeof documentStats>) => computeMasses(wordsFromTokens(Lexer.lexInline(s)), undefined, stats);

  it('money weighs more than a plain word and keeps ranges together', () => {
    const b = masses('costs ₹30,000 – ₹60,000 today');
    expect(b[1].parts.entity).toBe('money');
    expect(b[1].mass).toBeGreaterThan(b[4].mass);
    expect(b[2].parts.entity).toBe('range');
    expect(bond(b[1], b[2])).toBeGreaterThan(3 * b[1].mass * b[2].mass);
  });

  it('a number binds to its unit', () => {
    const b = masses('wait 6 to 12 months before surgery');
    expect(b[1].joinNext).toBeGreaterThan(1);
    expect(b[3].joinNext).toBeGreaterThan(1);
    expect(b[4].parts.entity).toBe('unit');
  });

  it('words rare in the document weigh more than words that are everywhere', () => {
    const { blocks } = parseDocument(plain);
    const stats = documentStats(blocks);
    const b = masses('lorem quixotic', stats);
    // same idea: "lorem" appears in many units, "quixotic" in one
    expect(b[1].parts.info!).toBeGreaterThan(b[0].parts.info!);
  });

  it('no statistics means no change', () => {
    expect(masses('LASIK keratoconus').every((x) => x.parts.info === 1)).toBe(true);
  });
});

describe('card columns', () => {
  it('4 cards: 2 x 2 rather than 3 + 1, one column on a phone', () => {
    expect(cardColumns(4, 700, 8, 18, 12, 28, 3).k).toBe(2);
    expect(cardColumns(4, 1100, 8, 18, 12, 28, 3).kmax).toBe(3);
    expect(cardColumns(4, 1100, 8, 18, 12, 28, 3).k).toBe(2);
    expect(cardColumns(6, 1100, 8, 18, 12, 28, 3).k).toBe(3);
    expect(cardColumns(4, 340, 8, 18, 12, 28, 3).k).toBe(1);
  });
});
