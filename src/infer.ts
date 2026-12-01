// Step 0 of the pipeline: infer structure from text that has little or no markdown.
//
// Many AI answers and scraped pages arrive as "visual plain text": one block per line, headings as
// short lines, tables as tab-separated rows, place cards as a name line plus a "4.9 (84.6K) · Hospital ·
// Open · address" line, "Label: value" lines, and paragraphs that open with a short "Lead phrase." sentence.
// Markdown joins consecutive lines into one paragraph, so all of that collapses into a few big blobs.
//
// This pass classifies every line with simple, explainable features, then reads the lines as a
// sequence (a line's role depends on its neighbours: a short line followed by a meta line is a card
// title, followed by prose it is a heading). It returns segments: markdown text for the normal
// pipeline, and card groups, which markdown cannot express.
//
// Every decision is logged with its score, so a wrong guess can be traced and tuned.

export type LineRole = 'blank' | 'coord' | 'tabRow' | 'meta' | 'kv' | 'lead' | 'headingLike' | 'prose' | 'markdown';

export interface LineInfo {
  text: string;
  role: LineRole;
  /** 0..1 confidence of the heading reading (headingLike only). */
  headingScore?: number;
}

export interface InferredCard {
  title: string;
  rating?: { value: number; count?: string };
  /** Meta parts that are not rating, status or address: e.g. "Hospital". */
  tags: string[];
  /** e.g. "Open", "Closed", "Open 24 hours". */
  status?: string;
  address?: string;
  geo?: { lat: number; lon: number };
  /** Card body as markdown (label lines become a list). */
  bodyMarkdown: string;
}

export type Segment = { kind: 'markdown'; text: string } | { kind: 'cards'; cards: InferredCard[] };

export interface InferenceDecision {
  line: number;
  role: string;
  decision: string;
  reason: string;
}

export interface InferenceResult {
  /** True when the text was read line by line as plain text. */
  lineMode: boolean;
  /** Share of non-blank lines that use markdown syntax. */
  markdownShare: number;
  segments: Segment[];
  decisions: InferenceDecision[];
}

export interface InferConfig {
  /** "auto": read line by line only when the text has (almost) no markdown. */
  mode: 'auto' | 'always' | 'never';
  /** auto mode: at most this share of lines may use markdown syntax. */
  maxMarkdownShare: number;
  /** A heading-like line becomes a heading at or above this score. */
  headingThreshold: number;
  /** Longest line that can be a heading or card title (characters). */
  maxHeadingChars: number;
  /** Longest "Label" in "Label: value" and "Lead phrase. Text" (words). */
  maxLabelWords: number;
  /** Remove spaces before punctuation left behind by stripped citations ("ICL ." -> "ICL."). */
  tidySpaces: boolean;
}

export const defaultInfer: InferConfig = {
  mode: 'auto',
  maxMarkdownShare: 0.15,
  headingThreshold: 0.55,
  maxHeadingChars: 80,
  maxLabelWords: 5,
  tidySpaces: true,
};

const MD_LINE = /^\s{0,3}(#{1,6}\s|[-*+]\s+\S|\d{1,3}[.)]\s+\S|>|\|.*\||```|~~~|!\[|\[[^\]]+\]:)/;
const MD_INLINE = /\*\*[^*]+\*\*|__[^_]+__|\[[^\]]+\]\([^)]+\)|`[^`]+`/;
const COORD = /^\(?\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})\s*\)?$/;
const RATING = /^(\d(?:\.\d)?)\s*(?:★|stars?)?\s*(?:\(([\d.,]+\s*[KkMm]?)\))?$/;
const STATUS = /^(open( now| 24 hours)?|closed( now)?|opens? .+|closes? .+|temporarily closed)$/i;
const KV = /^([\p{Lu}\p{N}][\p{L}\p{N} &/()'+-]{0,40}?):\s+(\S.*)$/u;
const LEAD = /^([\p{Lu}][^.!?:\t]{2,60}?)\.\s+(\p{Lu}.{20,})$/u;
const SMALL = new Set('a an the and or of in on at to by for with from vs via & per'.split(' '));

import { decodeEntities } from './htmlImages';

/** Tab entities from copy-paste or JSON/HTML escaping: &#x9; &#9; &Tab; (also double-escaped &amp;#x9;). */
const TAB_ENTITY = /&(?:amp;)?(?:#x0*9|#0*9|Tab);/gi;

/**
 * Pasted tables often lose their tabs: each tab becomes a run of 2+ spaces (or a non-breaking space).
 * A run of consecutive lines that split into the same number of cells (>= 3 columns, or 2 columns
 * over >= 3 lines) is read as a table: those gaps are turned back into tabs.
 */
export function restoreSpaceTables(lines: string[]): { lines: string[]; runs: { start: number; rows: number; cols: number }[] } {
  const SPLIT = /\s*\u00a0\s*|\s{2,}/;
  const cellsOf = (l: string) => (/^\s/.test(l) || l.includes('\t') || !l.trim() ? 1 : l.trim().split(SPLIT).filter(Boolean).length);
  const out = [...lines];
  const runs: { start: number; rows: number; cols: number }[] = [];
  let i = 0;
  while (i < lines.length) {
    const n = cellsOf(lines[i]);
    if (n < 2) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < lines.length && cellsOf(lines[j]) === n) j++;
    const rows = j - i;
    if (rows >= 2 && (n >= 3 || rows >= 3)) {
      for (let k = i; k < j; k++) out[k] = lines[k].trim().split(SPLIT).filter(Boolean).join('\t');
      runs.push({ start: i, rows, cols: n });
    }
    i = j;
  }
  return { lines: out, runs };
}

const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** Share of words (ignoring small words) that start with a capital letter or digit. */
export function titleCaseRatio(s: string): number {
  const ws = words(s.replace(/[(),/:–-]/g, ' ')).filter((w) => !SMALL.has(w.toLowerCase()));
  if (!ws.length) return 0;
  return ws.filter((w) => /^[\p{Lu}\p{N}₹$€£]/u.test(w)).length / ws.length;
}

const metaParts = (s: string) => s.split(/\s+·\s+/).map((p) => p.trim()).filter(Boolean);

function isMeta(s: string): boolean {
  const parts = metaParts(s);
  return parts.length >= 3 || (parts.length >= 2 && RATING.test(parts[0]));
}

function isLabel(label: string, maxWords: number): boolean {
  const n = words(label).length;
  return n >= 1 && n <= maxWords && !/^https?$/i.test(label) && titleCaseRatio(label) >= 0.5;
}

export function classifyLine(raw: string, cfg: InferConfig = defaultInfer): LineInfo {
  const text = raw.replace(/\s+$/, '');
  const t = text.trim();
  if (!t) return { text, role: 'blank' };
  if (!/^(\t| {4})/.test(text) && text.includes('\t') && text.split('\t').filter((c) => c.trim()).length >= 2) return { text, role: 'tabRow' };
  if (MD_LINE.test(text)) return { text, role: 'markdown' };
  if (COORD.test(t)) return { text, role: 'coord' };
  if (isMeta(t)) return { text, role: 'meta' };
  const kv = KV.exec(t);
  if (kv && isLabel(kv[1], cfg.maxLabelWords)) return { text, role: 'kv' };
  const lead = LEAD.exec(t);
  if (lead && words(lead[1]).length >= 2 && words(lead[1]).length <= cfg.maxLabelWords + 1 && titleCaseRatio(lead[1]) >= 0.75) return { text, role: 'lead' };
  if (t.length <= cfg.maxHeadingChars && words(t).length <= 12 && !/[.!?;,:]$/.test(t) && /^[\p{Lu}\p{N}]/u.test(t)) {
    // Shorter and more Title Case reads more like a heading.
    const score = 0.55 * titleCaseRatio(t) + 0.45 * (1 - t.length / cfg.maxHeadingChars);
    return { text, role: 'headingLike', headingScore: score };
  }
  return { text, role: 'prose' };
}

/** Share of non-blank lines (outside code fences) that use markdown syntax. */
export function markdownShare(md: string): number {
  let fence = false;
  let total = 0;
  let marked = 0;
  for (const line of md.split('\n')) {
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      fence = !fence;
      marked++;
      total++;
      continue;
    }
    if (fence || !line.trim()) continue;
    total++;
    if (MD_LINE.test(line) || MD_INLINE.test(line)) marked++;
  }
  return total ? marked / total : 0;
}

const tidy = (s: string, cfg: InferConfig) => (cfg.tidySpaces ? s.replace(/\s+([.,;:!?])(?=\s|$)/g, '$1') : s);
const cell = (s: string) => s.trim().replace(/\|/g, '\\|');

function parseMeta(s: string): Omit<InferredCard, 'title' | 'bodyMarkdown' | 'geo'> {
  const parts = metaParts(s);
  const out: Omit<InferredCard, 'title' | 'bodyMarkdown' | 'geo'> = { tags: [] };
  const r = RATING.exec(parts[0] ?? '');
  if (r) {
    out.rating = { value: Number(r[1]), count: r[2]?.replace(/\s+/g, '') };
    parts.shift();
  }
  // The address is the last part when it holds a digit, a comma or a road word, or is the last of 3+ parts.
  const last = parts[parts.length - 1];
  if (last && parts.length >= 2 && !STATUS.test(last)) out.address = parts.pop();
  for (const p of parts) {
    if (!out.status && STATUS.test(p)) out.status = p;
    else out.tags.push(p);
  }
  return out;
}

/**
 * Infer structure. Returns markdown segments (fed to the normal parser) and card groups.
 * In line mode every line is its own block; otherwise only safe local fixes are made
 * (tab-separated tables and coordinate lists), and markdown is left untouched.
 */
export function inferStructure(source: string, cfg: InferConfig = defaultInfer): InferenceResult {
  source = source.replace(TAB_ENTITY, '\t');
  const share = markdownShare(source);
  let lines = source.replace(/\r\n?/g, '\n').split('\n');
  const nonBlank = lines.filter((l) => l.trim()).length;
  const lineMode = cfg.mode === 'always' || (cfg.mode === 'auto' && nonBlank >= 3 && share <= cfg.maxMarkdownShare);
  const decisions: InferenceDecision[] = [];
  const segments: Segment[] = [];
  if (cfg.mode === 'never') return { lineMode: false, markdownShare: share, segments: [{ kind: 'markdown', text: source }], decisions };
  if (lineMode) decisions.push({ line: 0, role: 'document', decision: 'read line by line', reason: `${Math.round(share * 100)}% of lines use markdown (≤ ${Math.round(cfg.maxMarkdownShare * 100)}%): each line is its own block` });

  if (lineMode) {
    // Pasted plain text: decode HTML entities (&amp; &nbsp; &lt;...) and recover tables whose tabs became spaces.
    lines = lines.map((l) => decodeEntities(l));
    const restored = restoreSpaceTables(lines);
    lines = restored.lines;
    for (const r of restored.runs)
      decisions.push({ line: r.start + 1, role: 'tabRow', decision: `spaces → table cells (${r.cols} columns)`, reason: `${r.rows} consecutive lines split into the same ${r.cols} cells at runs of 2+ spaces: tabs lost in copy-paste` });
  }
  const info: LineInfo[] = [];
  let fence = false;
  for (const l of lines) {
    if (/^\s{0,3}(```|~~~)/.test(l)) fence = !fence;
    info.push(fence || /^\s{0,3}(```|~~~)/.test(l) ? { text: l, role: 'markdown' } : classifyLine(l, cfg));
  }

  let md: string[] = [];
  const flush = () => {
    if (md.length) segments.push({ kind: 'markdown', text: md.join('\n') });
    md = [];
  };
  const nextNonBlank = (i: number) => {
    let j = i;
    while (j < info.length && info[j].role === 'blank') j++;
    return j;
  };
  /** A card starts at i when a short line is followed (blank lines allowed) by a meta line. */
  const cardAt = (i: number) => {
    const r = info[i]?.role;
    if (r !== 'headingLike' && r !== 'prose') return false;
    if (info[i].text.trim().length > cfg.maxHeadingChars) return false;
    return info[nextNonBlank(i + 1)]?.role === 'meta';
  };
  const countCards = (i: number) => {
    let n = 0;
    for (let j = i; j < info.length; j++) if (cardAt(j)) n++;
    else if (info[j].role === 'headingLike' && !cardAt(j) && n > 0 && isHeadingAt(j)) break;
    return n;
  };
  const isHeadingAt = (j: number) => {
    const l = info[j];
    if (l.role !== 'headingLike' || cardAt(j)) return false;
    const k = nextNonBlank(j + 1);
    if (k >= info.length) return false;
    return (l.headingScore ?? 0) >= cfg.headingThreshold;
  };

  let pendingGeo: { lat: number; lon: number }[] | null = null;
  let seenH2 = false;
  let i = 0;
  while (i < info.length) {
    const l = info[i];
    const t = tidy(l.text.trim(), cfg);

    // Tab-separated rows -> GFM table (also outside line mode: it is never valid markdown otherwise).
    if (l.role === 'tabRow') {
      const rows: string[][] = [];
      while (i < info.length && info[i].role === 'tabRow') rows.push(info[i++].text.split('\t').map((c) => tidy(c, cfg)));
      if (rows.length >= 2) {
        const n = Math.max(...rows.map((r) => r.length));
        const pad = (r: string[]) => [...r, ...Array(n - r.length).fill('')].map(cell);
        md.push('', `| ${pad(rows[0]).join(' | ')} |`, `|${' --- |'.repeat(n)}`, ...rows.slice(1).map((r) => `| ${pad(r).join(' | ')} |`), '');
        decisions.push({ line: i - rows.length + 1, role: 'tabRow', decision: `table ${n} columns × ${rows.length - 1} rows`, reason: `${rows.length} consecutive tab-separated lines; the first is the header` });
      } else md.push(rows[0].join(' '));
      continue;
    }

    // Coordinates -> attach to the cards that follow when the counts match, else a list of map links.
    if (l.role === 'coord') {
      const pts: { lat: number; lon: number }[] = [];
      const start = i;
      while (i < info.length && info[i].role === 'coord') {
        const m = COORD.exec(info[i++].text.trim())!;
        pts.push({ lat: Number(m[1]), lon: Number(m[2]) });
      }
      const cards = countCards(i);
      if (cards === pts.length) {
        pendingGeo = pts;
        decisions.push({ line: start + 1, role: 'coord', decision: `${pts.length} map points → the ${cards} cards below`, reason: 'same count as the place cards that follow, so they are paired in order' });
      } else {
        md.push('', ...pts.map((p, k) => `- [Location ${k + 1}](${mapUrl(p)})`), '');
        decisions.push({ line: start + 1, role: 'coord', decision: `${pts.length} map points → list of map links`, reason: `${cards} cards follow, so they cannot be paired` });
      }
      continue;
    }

    if (lineMode && cardAt(i)) {
      flush();
      const cards: InferredCard[] = [];
      const start = i;
      while (i < info.length && cardAt(i)) {
        const title = tidy(info[i].text.trim(), cfg);
        const mi = nextNonBlank(i + 1);
        const meta = parseMeta(info[mi].text.trim());
        i = mi + 1;
        const body: string[] = [];
        let kvRun = 0;
        while (i < info.length) {
          const r = info[i];
          if (r.role === 'blank') {
            i++;
            continue;
          }
          if (cardAt(i) || isHeadingAt(i) || r.role === 'tabRow' || r.role === 'coord' || r.role === 'markdown') break;
          const bt = tidy(r.text.trim(), cfg);
          if (r.role === 'kv') {
            const m = KV.exec(bt)!;
            body.push(`- **${m[1]}:** ${m[2]}`);
            kvRun++;
          } else {
            body.push('', bt, '');
            kvRun = 0;
          }
          i++;
        }
        const geo = pendingGeo?.[cards.length];
        cards.push({ title, ...meta, geo, bodyMarkdown: body.join('\n') });
      }
      pendingGeo = null;
      segments.push({ kind: 'cards', cards });
      decisions.push({ line: start + 1, role: 'card', decision: `${cards.length} place cards`, reason: 'each is a short name line followed by a "·"-separated meta line (rating · type · status · address); label lines below belong to the card' });
      continue;
    }

    if (!lineMode) {
      md.push(l.text);
      i++;
      continue;
    }

    switch (l.role) {
      case 'blank':
        break;
      case 'markdown':
        md.push(l.text);
        break;
      case 'headingLike': {
        if (isHeadingAt(i)) {
          const k = nextNonBlank(i + 1);
          const nextRole = info[k].role;
          // A heading that opens straight into structure (map points, cards) under an h2 is a subsection.
          const sub = seenH2 && (nextRole === 'coord' || cardAt(k));
          const depth = sub ? 3 : 2;
          if (depth === 2) seenH2 = true;
          md.push('', `${'#'.repeat(depth)} ${t}`, '');
          decisions.push({ line: i + 1, role: 'heading', decision: `h${depth}: "${t}"`, reason: `short Title Case line (score ${l.headingScore!.toFixed(2)} ≥ ${cfg.headingThreshold})${sub ? ', opens into structure below a section heading' : ''}` });
        } else {
          md.push('', t, '');
          decisions.push({ line: i + 1, role: 'prose', decision: 'paragraph', reason: `heading score ${(l.headingScore ?? 0).toFixed(2)} below ${cfg.headingThreshold}, or nothing follows` });
        }
        break;
      }
      case 'kv': {
        // A run of 2+ label lines is a list; a single one is a paragraph with a bold label.
        const run: string[] = [];
        while (i < info.length && info[i].role === 'kv') {
          const m = KV.exec(tidy(info[i].text.trim(), cfg))!;
          run.push(`**${m[1]}:** ${m[2]}`);
          i++;
        }
        md.push('', ...(run.length > 1 ? run.map((r) => `- ${r}`) : run), '');
        decisions.push({ line: i - run.length + 1, role: 'kv', decision: run.length > 1 ? `${run.length} label lines → list` : 'label line → bold label', reason: '"Label: value" with a short Title Case label' });
        continue;
      }
      case 'lead': {
        const m = LEAD.exec(t);
        if (m) {
          md.push('', `**${m[1]}.** ${m[2]}`, '');
          decisions.push({ line: i + 1, role: 'lead', decision: `bold lead "${m[1]}."`, reason: 'paragraph opens with a short Title Case phrase ending in a full stop' });
        } else md.push('', t, '');
        break;
      }
      case 'meta':
        md.push('', metaParts(t).join(' · '), '');
        break;
      default:
        md.push('', t, '');
    }
    i++;
  }
  flush();
  return { lineMode, markdownShare: share, segments, decisions };
}

export function mapUrl(p: { lat: number; lon: number }): string {
  return `https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=16/${p.lat}/${p.lon}`;
}
