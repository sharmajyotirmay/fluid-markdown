import { describe, expect, it } from 'vitest';
import { defaultConfig, mergeConfig } from '../src/config';
import { approximateMeasurer } from '../src/metrics';
import { chooseTableVariant, measureTableColumns, squeezeWidths } from '../src/rules/table';
import { decideCode } from '../src/rules/code';
import { decideMediaText, figureSize } from '../src/rules/image';
import { classifyArea } from '../src/area';
import { solveTypography } from '../src/typography';
import { parseMarkdown } from '../src/model';

const m = approximateMeasurer(0.5, 0.6);
const typoFor = (W: number, H = 900) => solveTypography(classifyArea(W, H, 16, 0.5, defaultConfig), 16, 0.5, defaultConfig);

describe('tables', () => {
  const small = [['Name', 'Age'], ['Ana', '31'], ['Bo', '27']];
  const wide = [
    ['Feature', 'Description', 'Status', 'Owner', 'Notes'],
    ['Fluid type', 'Body size follows container width and a target line length', 'Done', 'Core team', 'Uses clamp math'],
    ['Tables', 'Picks natural, squeezed, cards or scroll by computing a cost', 'In progress', 'Layout team', 'Needs more tests'],
  ];
  it('small table fits naturally', () => {
    const cols = measureTableColumns(small, 16, m, 16);
    expect(chooseTableVariant(cols, 600, 16, 0.5, defaultConfig).variant).toBe('natural');
  });
  it('wide table squeezes on a laptop and becomes cards on a phone', () => {
    const cols = measureTableColumns(wide, 16, m, 16);
    expect(chooseTableVariant(cols, 700, 16, 0.5, defaultConfig).variant).toBe('squeezed');
    expect(chooseTableVariant(cols, 340, 16, 0.5, defaultConfig).variant).toBe('cards');
  });
  it('too many columns for cards -> scroll', () => {
    const many = [Array.from({ length: 10 }, (_, i) => `Column${i}`), Array.from({ length: 10 }, () => 'averyveryverylongvalue')];
    const cols = measureTableColumns(many, 16, m, 16);
    expect(chooseTableVariant(cols, 340, 16, 0.5, defaultConfig).variant).toBe('scroll');
  });
  it('squeezed widths sum to the available width', () => {
    const w = squeezeWidths([50, 50, 50], [200, 100, 300], 400);
    expect(w.reduce((a, b) => a + b)).toBeCloseTo(400);
    expect(w[2]).toBeGreaterThan(w[0]);
  });
  it('config can force a variant', () => {
    const cols = measureTableColumns(small, 16, m, 16);
    const cfg = mergeConfig(defaultConfig, { tables: { variant: 'cards' } });
    expect(chooseTableVariant(cols, 600, 16, 0.5, cfg).variant).toBe('cards');
  });
});

describe('code', () => {
  const longLine = 'const result = someFunction(argumentNumberOne, argumentNumberTwo, argumentNumberThree);';
  it('fits short code', () => {
    expect(decideCode('let x = 1;', 'js', 600, 16, 0.6, 30, defaultConfig).overflow).toBe('none');
  });
  it('scrolls long JS on a phone, wraps long shell output', () => {
    expect(decideCode(longLine, 'js', 300, 16, 0.6, 30, defaultConfig).overflow).toBe('scroll');
    expect(decideCode(longLine, 'bash', 300, 16, 0.6, 30, defaultConfig).overflow).toBe('wrap');
  });
  it('shrinks code slightly, never below 0.8x body', () => {
    const d = decideCode(longLine, 'js', 300, 16, 0.6, 30, defaultConfig);
    expect(d.fontSize).toBeCloseTo(12.8);
  });
  it('collapses very long code', () => {
    const code = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n');
    const d = decideCode(code, 'js', 600, 16, 0.6, 30, defaultConfig);
    expect(d.collapsed).toBe(true);
    expect(d.visibleLines).toBe(18);
  });
});

describe('images', () => {
  it('never upscales and respects the height cap', () => {
    expect(figureSize({ w: 300, h: 200 }, 700, 900, defaultConfig)).toEqual({ w: 300, h: 200 });
    const tall = figureSize({ w: 1000, h: 2000 }, 700, 800, defaultConfig);
    expect(tall.h).toBeCloseTo(480);
  });
  const text = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(8);
  it('stacks on a phone (text would drop below 45 chars)', () => {
    expect(decideMediaText({ w: 600, h: 800 }, text, typoFor(375), 800, m, defaultConfig).mode).toBe('stack');
  });
  it('puts a portrait image beside text on a laptop', () => {
    const d = decideMediaText({ w: 600, h: 800 }, text, typoFor(1200), 900, m, defaultConfig);
    expect(d.mode).toBe('side');
    expect(d.imageWidth).toBeGreaterThanOrEqual(200);
  });
  it('stacks wide landscape images', () => {
    expect(decideMediaText({ w: 1600, h: 600 }, text, typoFor(1200), 900, m, defaultConfig).mode).toBe('stack');
  });
});

describe('markdown model', () => {
  it('promotes image-only paragraphs to figures, galleries and media+text', () => {
    const blocks = parseMarkdown(['![a](a.png)', '', 'Some text.', '', '![b](b.png)', '', '![c](c.png)', '', '# Title'].join('\n'));
    expect(blocks.map((b) => b.type)).toEqual(['mediaText', 'gallery', 'heading']);
  });
  it('parses GFM tables and task lists', () => {
    const blocks = parseMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo');
    expect(blocks[0].type).toBe('table');
    const list = blocks[1] as any;
    expect(list.items.map((i: any) => [i.task, i.checked])).toEqual([[true, true], [true, false]]);
  });
});
