// Paragraph gravity model.
//
// Every word (or character) is a body with a mass. Mass combines three things:
//   importance  - what the word is (stop word, long/rare word, proper noun, number)
//   emphasis    - how the author marked it (bold, italic, code, link)
//   position    - where it sits in reading order (first words and sentence starts weigh more)
// Masses create a potential field over the paragraph. The field is directional:
// a word pulls further forward along the reading direction than backward.
// The centre of mass is the paragraph's "origin". The same masses drive layout:
// line breaks avoid splitting strongly bound neighbours, and spacing grows with mass.
//
// This is an exploratory model: the weights are tunable defaults, not measured values.
import type { Token } from 'marked';
import type { TextMeasurer } from './metrics';

export interface GravityConfig {
  /** Mass of a stop word (the, of, and...) relative to a content word. */
  stopWordMass: number;
  /** Extra mass per character beyond 3 letters (longer words carry more meaning). */
  lengthGain: number;
  /** Cap on the lexical part of the mass. */
  maxLexical: number;
  /** Multipliers for proper nouns (capitalised, not at sentence start) and numbers. */
  properNoun: number;
  number: number;
  /** Words repeated in the paragraph are topic words: mass grows by this per extra occurrence. */
  repeatGain: number;
  /** Emphasis multipliers. */
  strong: number;
  em: number;
  code: number;
  link: number;
  /** Position: primacy boost alpha * e^(-index / tau). */
  primacy: number;
  primacyTau: number;
  /** Extra multiplier for the first content word of each sentence. */
  sentenceStart: number;
  /** Field: how much further a body pulls forward along the reading direction (0 = symmetric). */
  directionBias: number;
  /** Field: softening distance in em, avoids infinite potential at the word itself. */
  softeningEm: number;
  /** Reading direction. */
  direction: 'ltr' | 'rtl';
  /** Line breaking: weight of the bond energy between the words on both sides of a break. */
  bondWeight: number;
  /** Line breaking: penalty for a short last line, scaled by its mass. */
  widowWeight: number;
  /** Line breaking: weight of raggedness, cost = raggedWeight * (empty share of the line)^2. */
  raggedWeight: number;
  /** Line breaking: fixed cost per line, so gravity does not add lines lightly. */
  linePenalty: number;
  /** Field shape: "inverse" (potential, long reach) or "inverseSquare" (field strength, local hot spots). */
  falloff: 'inverse' | 'inverseSquare';
  /** Information weighting: exponent on (idf / mean idf) over the document's blocks. 0 = off. */
  infoWeight: number;
  /** Clamp for the information factor. */
  infoMin: number;
  infoMax: number;
  /** Multiplier for money amounts (₹30,000, $5) and percentages; replaces the plain number boost. */
  money: number;
  /** Bond multiplier inside an entity (18 years, 6 to 12 months, ₹30,000 – ₹60,000): avoid breaking it. */
  entityBond: number;
}

export const defaultGravity: GravityConfig = {
  stopWordMass: 0.2,
  lengthGain: 0.15,
  maxLexical: 2.5,
  properNoun: 1.5,
  number: 1.4,
  repeatGain: 0.3,
  strong: 2,
  em: 1.5,
  code: 1.5,
  link: 1.3,
  primacy: 0.6,
  primacyTau: 12,
  sentenceStart: 1.25,
  directionBias: 0.6,
  softeningEm: 1.2,
  direction: 'ltr',
  bondWeight: 12,
  widowWeight: 60,
  linePenalty: 15,
  raggedWeight: 300,
  falloff: 'inverseSquare',
  infoWeight: 1,
  infoMin: 0.7,
  infoMax: 1.6,
  money: 1.7,
  entityBond: 4,
};

const STOP = new Set(
  ('a an the and or but nor so yet for of in on at to by from with without into onto over under about as is are was were be been being ' +
    'it its this that these those he she they we you i me my our your their his her them us not no do does did have has had will would ' +
    'can could should may might must than then there here which who whom whose what when where why how all any each few more most some ' +
    'such only own same too very just also if because while until both either neither one').split(' '),
);

export interface MassParts {
  lexical: number;
  emphasis: number;
  position: number;
  repeat: number;
  /** Information factor from document statistics (1 when no statistics are given). */
  info?: number;
  /** Entity kind, if the word is part of one. */
  entity?: 'money' | 'percent' | 'number' | 'unit' | 'range';
}

export interface Body {
  /** Word text as displayed. */
  text: string;
  /** Index in reading order. */
  index: number;
  marks: { strong: boolean; em: boolean; code: boolean; link: boolean; del?: boolean };
  href?: string;
  /** True if this word ends a sentence. */
  sentenceEnd: boolean;
  mass: number;
  parts: MassParts;
  /** Extra bond to the next word (entities such as "18 years" should stay on one line). */
  joinNext?: number;
}

/** Flatten inline markdown tokens into words that remember their emphasis. */
export interface Word {
  text: string;
  marks: Body['marks'];
  /** Link target when the word is inside a link. */
  href?: string;
}

export function wordsFromTokens(tokens: Token[]): Word[] {
  const out: Word[] = [];
  let glue = false; // true when the previous chunk ended mid-word (e.g. **bold**text)
  const walk = (ts: Token[], marks: Body['marks'], href?: string) => {
    for (const t of ts as any[]) {
      const m = { ...marks };
      const h = t.type === 'link' ? t.href : href;
      if (t.type === 'strong') m.strong = true;
      if (t.type === 'em') m.em = true;
      if (t.type === 'link') m.link = true;
      if (t.type === 'codespan') m.code = true;
      if (t.type === 'del') m.del = true;
      if (t.tokens && t.type !== 'codespan') {
        walk(t.tokens, m, h);
        continue;
      }
      const raw: string = t.type === 'codespan' || t.type === 'escape' || t.type === 'text' ? t.text : t.type === 'image' ? t.text : '';
      if (!raw) continue;
      const parts = raw.split(/(\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
          glue = false;
          continue;
        }
        if (glue && out.length) {
          const prev = out[out.length - 1];
          prev.text += part;
          prev.marks = { strong: prev.marks.strong || m.strong, em: prev.marks.em || m.em, code: prev.marks.code || m.code, link: prev.marks.link || m.link, del: prev.marks.del || m.del };
        } else out.push({ text: part, marks: m, href: h });
        glue = true;
      }
      glue = !/\s$/.test(raw);
    }
  };
  walk(tokens, { strong: false, em: false, code: false, link: false });
  return out;
}

const bare = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

// ---------------------------------------------------------------------------
// Document statistics: information weighting (tf-idf over the document's blocks)
// ---------------------------------------------------------------------------

export interface DocStats {
  /** Number of text units (blocks, list items, table rows, cards). */
  units: number;
  /** In how many units each (bare, lower-case) word appears. */
  df: Map<string, number>;
  /** Mean idf over the vocabulary, used to normalise. */
  meanIdf: number;
}

/** Collect plain-text units from parsed blocks (any object tree with text/tokens). */
function unitTexts(node: any, out: string[]) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return node.forEach((n) => unitTexts(n, out));
  switch (node.type) {
    case 'paragraph':
    case 'heading':
      out.push(node.text ?? '');
      return;
    case 'table':
      out.push(node.header.map((c: any) => c.text).join(' '));
      for (const r of node.rows) out.push(r.map((c: any) => c.text).join(' '));
      return;
    case 'mediaText':
      out.push(node.paragraph.text);
      return unitTexts(node.more, out);
    case 'cards':
      for (const c of node.cards) {
        const inner: string[] = [];
        unitTexts(c.body, inner);
        out.push([c.title, ...c.tags, c.address ?? '', ...inner].join(' '));
      }
      return;
    case 'list':
      for (const it of node.items) unitTexts(it.blocks, out);
      return;
    case 'blockquote':
      return unitTexts(node.blocks, out);
  }
}

export function documentStats(blocks: unknown[]): DocStats {
  const texts: string[] = [];
  unitTexts(blocks, texts);
  const df = new Map<string, number>();
  for (const t of texts) {
    const seen = new Set(t.split(/\s+/).map(bare).filter((w) => w && !STOP.has(w)));
    for (const w of seen) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const n = Math.max(1, texts.length);
  let sum = 0;
  for (const d of df.values()) sum += Math.log(1 + n / d);
  return { units: n, df, meanIdf: df.size ? sum / df.size : 1 };
}

/** Information factor of a word: (idf / mean idf)^weight, clamped. Rare-in-document words weigh more. */
export function infoFactor(word: string, stats: DocStats | undefined, g: GravityConfig = defaultGravity): number {
  if (!stats || !g.infoWeight || stats.units < 3) return 1;
  const d = stats.df.get(word) ?? 1;
  const idf = Math.log(1 + stats.units / d);
  return Math.min(g.infoMax, Math.max(g.infoMin, Math.pow(idf / stats.meanIdf, g.infoWeight)));
}

const MONEY = /^[(]?[₹$€£¥][\d.,]+[+]?|^[\d.,]+[+]?\s*(?:%|rs\.?|inr|usd|eur)$/i;
const PERCENT = /^[±~]?[\d.,]+%$/;
const NUM = /^[(]?[±~+-]?[\d][\d.,]*[+]?[KkMmDd]?[)]?[,.;:]?$/;
const UNIT = /^(years?|yrs?|months?|weeks?|days?|hours?|hrs?|minutes?|mins?|seconds?|mm|cm|km|m|kg|g|mg|ml|l|diopters?|dioptres?|eyes?|points?|steps?|times|x|people|patients|reviews?|stars?|lakh|crore|k|million|billion)[)\],.;:]*$/i;
const RANGE = /^(–|—|-|to)$/i;

/** Compute the mass of every word: m = lexical x info x emphasis x position x repeat. */
export function computeMasses(words: Word[], g: GravityConfig = defaultGravity, stats?: DocStats): Body[] {
  const counts = new Map<string, number>();
  for (const w of words) {
    const b = bare(w.text);
    if (b && !STOP.has(b)) counts.set(b, (counts.get(b) ?? 0) + 1);
  }
  let sentenceStart = true;
  const bodies = words.map((w, index) => {
    const b = bare(w.text);
    const stop = !b || STOP.has(b);
    let lexical = stop ? g.stopWordMass : Math.min(g.maxLexical, 1 + g.lengthGain * Math.max(0, b.length - 3));
    if (!stop && /^\p{Lu}/u.test(w.text.replace(/^[^\p{L}]+/u, '')) && !sentenceStart) lexical *= g.properNoun;
    const raw = w.text.replace(/[,.;:]$/, '');
    let entity: MassParts['entity'];
    if (MONEY.test(raw)) entity = 'money';
    else if (PERCENT.test(raw)) entity = 'percent';
    else if (NUM.test(w.text)) entity = 'number';
    if (entity === 'money' || entity === 'percent') lexical = Math.max(lexical, 1) * g.money;
    else if (/\d/.test(b)) lexical *= g.number;
    const info = stop || entity ? 1 : infoFactor(b, stats, g);
    lexical *= info;

    let emphasis = 1;
    if (w.marks.strong) emphasis *= g.strong;
    if (w.marks.em) emphasis *= g.em;
    if (w.marks.code) emphasis *= g.code;
    if (w.marks.link) emphasis *= g.link;

    let position = 1 + g.primacy * Math.exp(-index / g.primacyTau);
    if (sentenceStart && !stop) position *= g.sentenceStart;

    const repeat = stop ? 1 : 1 + g.repeatGain * ((counts.get(b) ?? 1) - 1);

    const sentenceEnd = /[.!?]["')\]]*$/.test(w.text);
    if (!stop || sentenceEnd) sentenceStart = sentenceEnd;
    return {
      text: w.text,
      index,
      marks: w.marks,
      href: w.href,
      sentenceEnd,
      mass: lexical * emphasis * position * repeat,
      parts: { lexical, emphasis, position, repeat, info, entity },
    } as Body;
  });
  // Entities: a number binds to its unit and to a range word between two numbers.
  const isNum = (b: Body) => b.parts.entity === 'money' || b.parts.entity === 'percent' || b.parts.entity === 'number';
  for (let i = 0; i + 1 < bodies.length; i++) {
    const a = bodies[i];
    const b = bodies[i + 1];
    const c = bodies[i + 2];
    if (a.sentenceEnd) continue;
    if (isNum(a) && UNIT.test(b.text)) {
      a.joinNext = g.entityBond;
      b.parts.entity ??= 'unit';
    } else if (isNum(a) && RANGE.test(b.text) && c && isNum(c)) {
      a.joinNext = g.entityBond;
      b.joinNext = g.entityBond;
      b.parts.entity = 'range';
    }
  }
  return bodies;
}

// ---------------------------------------------------------------------------
// Line breaking with gravity (Knuth-Plass style dynamic programming)
// ---------------------------------------------------------------------------

export interface PlacedBody extends Body {
  x: number;
  y: number;
  width: number;
  line: number;
}

export interface GravityLayout {
  bodies: PlacedBody[];
  lines: number[][];
  width: number;
  height: number;
  lineHeightPx: number;
  /** Centre of mass: the paragraph's origin. */
  origin: { x: number; y: number };
  /** The word nearest the origin, weighted by mass (the "anchor"). */
  anchor: number;
  totalMass: number;
  /** Total cost split into its parts, for display. */
  cost: { ragged: number; bonds: number; widow: number; lines: number };
}

/** Binding energy between two neighbouring words. Breaking a line between them costs this. */
export function bond(a: Body, b: Body): number {
  // Sentence ends are natural break points: almost no bond across them.
  const across = a.sentenceEnd || /[,;:]$/.test(a.text) ? 0.25 : 1;
  return a.mass * b.mass * across * (a.joinNext ?? 1);
}

/**
 * Break words into lines.
 * mode "greedy": fill each line as much as possible (what browsers do by default).
 * mode "gravity": minimise  sum(ragged^2) + bondWeight * sum(bond at each break) + widow penalty.
 */
export function layoutParagraph(
  bodies: Body[],
  maxWidth: number,
  fontSizePx: number,
  lineHeight: number,
  m: TextMeasurer,
  g: GravityConfig = defaultGravity,
  mode: 'greedy' | 'gravity' = 'gravity',
): GravityLayout {
  const n = bodies.length;
  const widths = bodies.map((b) => m.width(b.text, fontSizePx, b.marks.code, b.marks.strong));
  const space = m.width(' ', fontSizePx);
  const lineW = (i: number, j: number) => {
    // width of words i..j-1 on one line
    let w = 0;
    for (let k = i; k < j; k++) w += widths[k] + (k > i ? space : 0);
    return w;
  };
  const totalMass = bodies.reduce((s, b) => s + b.mass, 0) || 1;
  const avgMass = totalMass / Math.max(1, n);

  let breaks: number[] = [];
  let cost = { ragged: 0, bonds: 0, widow: 0, lines: 0 };
  if (mode === 'greedy' || n === 0) {
    let start = 0;
    for (let k = 1; k <= n; k++) {
      if (k > start + 1 && lineW(start, k) > maxWidth) {
        breaks.push(k - 1);
        start = k - 1;
      }
    }
    breaks.push(n);
  } else {
    const best = new Array<number>(n + 1).fill(Infinity);
    const prev = new Array<number>(n + 1).fill(-1);
    const parts = new Array<{ ragged: number; bonds: number; widow: number; lines: number }>(n + 1);
    best[0] = 0;
    parts[0] = { ragged: 0, bonds: 0, widow: 0, lines: 0 };
    for (let j = 1; j <= n; j++) {
      for (let i = j - 1; i >= 0; i--) {
        const w = lineW(i, j);
        if (w > maxWidth && j - i > 1) break;
        const last = j === n;
        const slack = (maxWidth - w) / maxWidth;
        // The last line may be short without raggedness cost (like TeX).
        const ragged = last ? 0 : g.raggedWeight * slack * slack;
        const bonds = last ? 0 : (g.bondWeight * bond(bodies[j - 1], bodies[j])) / (avgMass * avgMass);
        let widow = 0;
        if (last && i > 0) {
          const lineMass = bodies.slice(i, j).reduce((s, b) => s + b.mass, 0);
          const fill = w / maxWidth;
          if (fill < 1 / 3) widow = g.widowWeight * (1 / 3 - fill) * 3 * Math.min(2, lineMass / (avgMass * 2));
        }
        const c = best[i] + ragged + bonds + widow + g.linePenalty;
        if (c < best[j]) {
          best[j] = c;
          prev[j] = i;
          parts[j] = { ragged: parts[i].ragged + ragged, bonds: parts[i].bonds + bonds, widow: parts[i].widow + widow, lines: parts[i].lines + g.linePenalty };
        }
      }
    }
    let j = n;
    while (j > 0) {
      breaks.unshift(j);
      j = prev[j];
    }
    cost = parts[n];
  }
  if (mode === 'greedy') {
    // Score the greedy result with the same cost so the two can be compared.
    let i = 0;
    breaks.forEach((j) => {
      cost.lines += g.linePenalty;
      const last = j === n;
      const w = lineW(i, j);
      const slack = (maxWidth - w) / maxWidth;
      if (!last) {
        cost.ragged += g.raggedWeight * slack * slack;
        cost.bonds += (g.bondWeight * bond(bodies[j - 1], bodies[j])) / (avgMass * avgMass);
      } else if (i > 0 && w / maxWidth < 1 / 3) {
        const lineMass = bodies.slice(i, j).reduce((s, b) => s + b.mass, 0);
        cost.widow += g.widowWeight * (1 / 3 - w / maxWidth) * 3 * Math.min(2, lineMass / (avgMass * 2));
      }
      i = j;
    });
  }

  const lhPx = fontSizePx * lineHeight;
  const placed: PlacedBody[] = [];
  const lines: number[][] = [];
  let start = 0;
  breaks.forEach((end, line) => {
    const idx: number[] = [];
    let x = 0;
    for (let k = start; k < end; k++) {
      const xx = g.direction === 'rtl' ? maxWidth - x - widths[k] : x;
      placed.push({ ...bodies[k], x: xx, y: line * lhPx + lhPx / 2, width: widths[k], line });
      idx.push(k);
      x += widths[k] + space;
    }
    lines.push(idx);
    start = end;
  });

  let ox = 0;
  let oy = 0;
  for (const b of placed) {
    ox += b.mass * (b.x + b.width / 2);
    oy += b.mass * b.y;
  }
  ox /= totalMass;
  oy /= totalMass;
  let anchor = 0;
  let bestScore = -Infinity;
  for (const b of placed) {
    const d = Math.hypot(b.x + b.width / 2 - ox, b.y - oy) + fontSizePx;
    const score = b.mass / d;
    if (score > bestScore) {
      bestScore = score;
      anchor = b.index;
    }
  }
  return { bodies: placed, lines, width: maxWidth, height: lines.length * lhPx, lineHeightPx: lhPx, origin: { x: ox, y: oy }, anchor, totalMass, cost };
}

/**
 * Directional field at (x, y). Distance in front of a word (along the reading direction) is
 * shrunk by (1 + directionBias), so the pull extends forward.
 *   inverse:        sum of m * eps / sqrt(d^2 + eps^2)   (potential, long reach)
 *   inverseSquare:  sum of m * eps^2 / (d^2 + eps^2)     (field strength, local hot spots)
 * Both are normalised so a lone unit mass gives 1 at its own centre.
 */
export function potentialAt(x: number, y: number, bodies: PlacedBody[], fontSizePx: number, g: GravityConfig = defaultGravity): number {
  const eps = g.softeningEm * fontSizePx;
  const dir = g.direction === 'rtl' ? -1 : 1;
  let p = 0;
  for (const b of bodies) {
    let dx = x - (b.x + b.width / 2);
    const dy = y - b.y;
    if (dx * dir > 0) dx /= 1 + g.directionBias;
    const d2 = dx * dx + dy * dy + eps * eps;
    p += g.falloff === 'inverse' ? (b.mass * eps) / Math.sqrt(d2) : (b.mass * eps * eps) / d2;
  }
  return p;
}

/** Gravity-based spacing: a paragraph heavier than average gets a little more room after it. */
export function spacingFactor(blockMass: number, averageMass: number): number {
  if (averageMass <= 0) return 1;
  return Math.min(1.4, Math.max(0.8, Math.sqrt(blockMass / averageMass)));
}
