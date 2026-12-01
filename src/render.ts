// Steps 6-7 of the pipeline: run the rules for every block and build the DOM.
import type { Token } from 'marked';
import type { FluidConfig } from './config';
import type { AreaInfo } from './area';
import type { Typography } from './typography';
import type { TextMeasurer } from './metrics';
import type { Block, ImageRef } from './model';
import { linearPartition, clamp } from './math';
import { chooseTableVariant, gravityWidths, measureTableColumns, squeezeWidths, type TableVariant } from './rules/table';
import { imageImportance, mediaCandidates, type MediaCandidate } from './rules/mediaGravity';
import { gridWidths, relationGap, snapToRhythm, viterbi, type Option } from './compose';
import { imagesFromHtml } from './htmlImages';
import { decideCode } from './rules/code';
import { decideMediaText, figureSize, type Size } from './rules/image';
import { mapUrl } from './infer';
import { computeMasses, documentStats, type DocStats, layoutParagraph, spacingFactor, wordsFromTokens, type Body } from './gravity';

export interface LayoutDecision {
  /** Position of the block, e.g. "3" or "5.list.1.0". */
  path: string;
  block: string;
  decision: string;
  reason: string;
}

export interface RenderContext {
  cfg: FluidConfig;
  area: AreaInfo;
  typo: Typography;
  m: TextMeasurer;
  /** Natural sizes of images that have loaded. */
  images: Map<string, Size>;
  /** Paths of blocks the reader expanded ("Show more"). */
  expanded: Set<string>;
  /** Called when an image loads or a block is expanded. */
  requestRelayout: () => void;
  decisions: LayoutDecision[];
  /** Average mass of top-level paragraphs (gravity spacing). */
  averageParagraphMass?: number;
  /** Live edits from dragging (see src/interactive.ts). */
  overrides?: Overrides;
  /** Mark words, images and columns as draggable objects. */
  interactive?: boolean;
  /** Composition plan: choices made jointly for the whole document, by block path. */
  plan?: Map<string, { media?: string; table?: TableVariant; note: string }>;
  /** Document word statistics for information weighting (idf). */
  docStats?: DocStats;
  /** Width available to text at the current nesting level (list indent, quote, card, cell...). Defaults to the measure. */
  width?: number;
}

/** Run fn with a narrower text width (nested containers), then restore it. */
function withWidth<T>(ctx: RenderContext, width: number, fn: () => T): T {
  const before = ctx.width;
  ctx.width = Math.max(40, width);
  try {
    return fn();
  } finally {
    ctx.width = before;
  }
}
const textWidth = (ctx: RenderContext) => ctx.width ?? ctx.typo.measure;

// ---------- live overrides (dragging) ----------

export interface Overrides {
  /** Mass multiplier per word, key "blockPath:wordIndex". */
  words: Map<string, number>;
  /** Per image+text block: mass multiplier and preferred placement. */
  images: Map<string, { mass?: number; place?: 'stack' | 'start' | 'end' }>;
  /** Mass multiplier per table column, key "blockPath:column". */
  columns: Map<string, number>;
}

export const emptyOverrides = (): Overrides => ({ words: new Map(), images: new Map(), columns: new Map() });

function applyWordOverrides(bodies: Body[], path: string, ctx: RenderContext): Body[] {
  const o = ctx.overrides?.words;
  if (!o || o.size === 0) return bodies;
  return bodies.map((b) => {
    const k = o.get(`${path}:${b.index}`);
    return k === undefined ? b : { ...b, mass: b.mass * k };
  });
}

// ---------- image size with HTML hints ----------

/** Natural size of a loaded image, capped by its width/height hint (an HTML width="104" means "show at most 104px"). */
export function sizeOf(ref: ImageRef, ctx: RenderContext): Size | undefined {
  const n = ctx.images.get(ref.src);
  if (!n) return undefined;
  const a = n.w / n.h;
  let w = n.w;
  if (ref.hintWidth) w = Math.min(w, ref.hintWidth);
  if (ref.hintHeight) w = Math.min(w, ref.hintHeight * a);
  return { w, h: w / a };
}

/** All text of an image+text block (first paragraph plus the media object's extra paragraphs). */
function mediaTokens(block: Extract<Block, { type: 'mediaText' }>): Token[] {
  const out: Token[] = [...block.paragraph.tokens];
  for (const b of block.more) if (b.type === 'paragraph') out.push({ type: 'text', raw: ' ', text: ' ' } as Token, ...b.tokens);
  return out;
}

/** Text column of an image+text block: first paragraph plus the extra paragraphs of a media object. */
function mediaTextColumn(block: Extract<Block, { type: 'mediaText' }>, p: HTMLElement, path: string, ctx: RenderContext): HTMLElement {
  const col = el('div', 'fmd-media-text');
  col.appendChild(p);
  block.more.forEach((b, k) => {
    const node = renderBlock(b, `${path}.m${k}`, ctx, 1);
    if (node) {
      node.style.margin = `${px(0.3 * ctx.typo.lineHeightPx)} 0 0`;
      col.appendChild(node);
    }
  });
  return col;
}

// ---------- helpers ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function safeUrl(url: string): string {
  const trimmed = url.trim();
  return /^(javascript|vbscript|data:text\/html)/i.test(trimmed) ? '#' : trimmed;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, style?: Partial<CSSStyleDeclaration>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (style) Object.assign(e.style, style);
  return e;
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;

function shortenUrl(url: string): string {
  try {
    const u = new URL(url);
    const rest = u.pathname + u.search;
    return rest.length > 1 ? `${u.hostname}/…` : u.hostname;
  } catch {
    return url.length > 30 ? url.slice(0, 27) + '…' : url;
  }
}

function inlineHTML(tokens: Token[] | undefined, ctx: RenderContext): string {
  if (!tokens) return '';
  const small = ctx.area.areaClass === 'XS' || ctx.area.areaClass === 'S';
  return (tokens as any[])
    .map((t) => {
      switch (t.type) {
        case 'text':
          return t.tokens ? inlineHTML(t.tokens, ctx) : esc(t.text);
        case 'escape':
          return esc(t.text);
        case 'strong':
          return `<strong>${inlineHTML(t.tokens, ctx)}</strong>`;
        case 'em':
          return `<em>${inlineHTML(t.tokens, ctx)}</em>`;
        case 'del':
          return `<del>${inlineHTML(t.tokens, ctx)}</del>`;
        case 'codespan':
          return `<code class="fmd-code-inline">${esc(t.text)}</code>`;
        case 'br':
          return '<br>';
        case 'link': {
          const href = safeUrl(t.href);
          const isBare = t.text === t.href || t.text === t.href.replace(/^mailto:/, '');
          const label = isBare && small && t.href.length > 30 ? esc(shortenUrl(t.href)) : inlineHTML(t.tokens, ctx);
          const title = t.title ? ` title="${esc(t.title)}"` : isBare ? ` title="${esc(t.href)}"` : '';
          return `<a class="fmd-link" href="${esc(href)}"${title} target="_blank" rel="noopener noreferrer">${label}</a>`;
        }
        case 'image':
          return `<img class="fmd-img-inline" src="${esc(safeUrl(t.href))}" alt="${esc(t.text ?? '')}" loading="lazy">`;
        case 'html': {
          // Inline <img> tags become real images (only src/alt/title/size are read); comments vanish;
          // any other raw HTML is shown as text, never executed.
          const imgs = imagesFromHtml(t.raw);
          if (imgs === null) return esc(t.raw);
          return imgs
            .map((i) => `<img class="fmd-img-inline" src="${esc(safeUrl(i.src))}" alt="${esc(i.alt)}"${i.title ? ` title="${esc(i.title)}"` : ''}${i.hintWidth ? ` width="${i.hintWidth}"` : ''} loading="lazy">`)
            .join('');
        }
        case 'checkbox':
          return '';
        default:
          return esc(t.raw ?? '');
      }
    })
    .join('');
}

function setInline(target: HTMLElement, tokens: Token[], ctx: RenderContext) {
  target.innerHTML = inlineHTML(tokens, ctx);
  // Inline images also report their size so badges can be laid out later.
  target.querySelectorAll('img').forEach((img) => trackImage(img as HTMLImageElement, ctx));
}

function trackImage(img: HTMLImageElement, ctx: RenderContext) {
  const src = img.getAttribute('src') ?? '';
  if (ctx.images.has(src)) return;
  const record = () => {
    if (!img.naturalWidth || ctx.images.has(src)) return;
    ctx.images.set(src, { w: img.naturalWidth, h: img.naturalHeight });
    ctx.requestRelayout();
  };
  if (img.complete) queueMicrotask(record);
  else img.addEventListener('load', record, { once: true });
}

function imageElement(ref: ImageRef, ctx: RenderContext, size?: Size): HTMLElement {
  const img = el('img', 'fmd-img');
  img.src = safeUrl(ref.src);
  img.alt = ref.alt;
  img.loading = 'lazy';
  if (ref.title) img.title = ref.title;
  if (size) {
    img.width = Math.round(size.w);
    img.height = Math.round(size.h);
    Object.assign(img.style, { width: px(size.w), height: px(size.h) });
  } else {
    Object.assign(img.style, { maxWidth: '100%', maxHeight: px(ctx.cfg.images.maxHeightShare * ctx.area.height) });
  }
  trackImage(img, ctx);
  if (ref.href) {
    const a = el('a');
    a.href = safeUrl(ref.href);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.appendChild(img);
    return a;
  }
  return img;
}

function collapseToggle(path: string, label: string, ctx: RenderContext): HTMLButtonElement {
  const btn = el('button', 'fmd-toggle');
  btn.type = 'button';
  btn.textContent = ctx.expanded.has(path) ? 'Show less' : label;
  btn.addEventListener('click', () => {
    if (ctx.expanded.has(path)) ctx.expanded.delete(path);
    else ctx.expanded.add(path);
    ctx.requestRelayout();
  });
  return btn;
}

// ---------- blocks ----------

function renderBlock(block: Block, path: string, ctx: RenderContext, depth: number): HTMLElement | null {
  const { typo, cfg, area } = ctx;
  const s = typo.lineHeightPx;
  const note = (decision: string, reason: string) => ctx.decisions.push({ path, block: block.type, decision, reason });

  switch (block.type) {
    case 'heading': {
      const h = el(`h${block.depth}` as 'h1', `fmd-h fmd-h${block.depth}`, {
        fontSize: px(typo.headingSizes[block.depth - 1]),
        marginTop: px(cfg.headings.spaceAbove * s),
        marginBottom: px(cfg.headings.spaceBelow * s),
      });
      setInline(h, block.tokens, ctx);
      return h;
    }
    case 'paragraph': {
      const p = el('p', 'fmd-p', { marginBottom: px(cfg.text.paragraphGap * s) });
      // A paragraph that is only a short `code span` is a label/badge (e.g. `Worth shortlisting`).
      const only = (block.tokens as any[]).filter((t) => !(t.type === 'text' && !t.raw.trim()));
      if (only.length === 1 && only[0].type === 'codespan' && only[0].text.length <= 40 && /\s/.test(only[0].text)) {
        p.innerHTML = `<span class="fmd-badge">${esc(only[0].text)}</span>`;
        note('badge', 'paragraph is a single short code span with spaces: shown as a label');
        return p;
      }
      // Gravity for every paragraph, at the width of its container (top level, list item, quote, card...).
      if (cfg.gravity.enabled) renderGravityParagraph(p, block.tokens, path, ctx);
      else setInline(p, block.tokens, ctx);
      return p;
    }
    case 'hr':
      return el('hr', 'fmd-hr', { margin: px(1.5 * s) + ' 0' });
    case 'html':
      note('removed', 'raw HTML is not rendered (unsafe)');
      return null;
    case 'blockquote': {
      const q = el('blockquote', 'fmd-quote', {
        paddingLeft: area.areaClass === 'XS' ? '0.5em' : '1em',
        marginBottom: px(cfg.text.paragraphGap * s),
      });
      const quotePad = (area.areaClass === 'XS' ? 0.5 : 1) * typo.fontSize + 3;
      withWidth(ctx, textWidth(ctx) - quotePad, () =>
        block.blocks.forEach((b, i) => {
          const child = renderBlock(b, `${path}.${i}`, ctx, depth);
          if (child) q.appendChild(child);
        }),
      );
      return q;
    }
    case 'list': {
      const list = el(block.ordered ? 'ol' : 'ul', 'fmd-list');
      if (block.ordered && block.start !== 1) (list as HTMLOListElement).start = block.start;
      const flatten = area.areaClass === 'XS' && depth >= cfg.lists.flattenDepthOnXS;
      const indent = flatten ? 0 : Math.min(cfg.lists.indentEm * typo.fontSize, (cfg.lists.maxIndentShare * textWidth(ctx)) / Math.max(1, depth + 1));
      Object.assign(list.style, { paddingLeft: px(indent), marginBottom: px(cfg.text.paragraphGap * s) });
      if (flatten) {
        list.style.listStyle = 'none';
        list.classList.add('fmd-list-flat');
        note('flattened', `XS area: nesting deeper than ${cfg.lists.flattenDepthOnXS} stops indenting`);
      }
      // Gravity: every item has a mass (sum of its words); heavier items get a little more room above them.
      const gravityOn = cfg.gravity.enabled;
      const itemMass = gravityOn ? block.items.map((it, i) => it.blocks.reduce((a, b, j) => a + blockMass(b, `${path}.${i}.${j}`, ctx), 0)) : [];
      const avgItem = itemMass.length ? itemMass.reduce((a, b) => a + b, 0) / itemMass.length : 0;
      if (gravityOn && block.items.length > 1) {
        const heaviest = itemMass.indexOf(Math.max(...itemMass));
        note(`${block.items.length} items`, `item masses ${itemMass.map((x) => x.toFixed(0)).join('/')}; heaviest item ${heaviest + 1}; gap above item = ${cfg.lists.itemGap} lh × clamp(0.8, √(m/avg), 1.4); text width ${Math.round(textWidth(ctx) - indent)}px`);
      }
      const itemWidth = textWidth(ctx) - indent;
      block.items.forEach((item, i) => {
        const li = el('li', 'fmd-li');
        if (gravityOn && i > 0 && avgItem > 0) li.style.marginTop = px(cfg.lists.itemGap * s * spacingFactor(itemMass[i], avgItem));
        if (gravityOn) li.dataset.m = itemMass[i].toFixed(3);
        if (item.task) {
          li.classList.add('fmd-task');
          const box = el('input');
          box.type = 'checkbox';
          box.checked = item.checked;
          box.disabled = true;
          li.appendChild(box);
        }
        withWidth(ctx, itemWidth - (item.task ? 1.4 * typo.fontSize : 0), () =>
          item.blocks.forEach((b, j) => {
            const child = renderBlock(b, `${path}.${i}.${j}`, ctx, b.type === 'list' ? depth + 1 : depth);
            if (child) {
              if (child.tagName === 'P') child.style.marginBottom = '0';
              li.appendChild(child);
            }
          }),
        );
        list.appendChild(li);
      });
      return list;
    }
    case 'code': {
      const d = decideCode(block.text, block.lang, typo.measure - typo.fontSize * 2, typo.fontSize, ctx.m.monoCharWidthEm, typo.visibleLines, cfg);
      const open = ctx.expanded.has(path);
      note(d.overflow === 'none' ? 'fits' : d.overflow, d.reason + (d.collapsed ? `; collapsed to ${d.visibleLines} lines` : ''));
      const wrap = el('div', 'fmd-code-wrap', { marginBottom: px(cfg.text.paragraphGap * s) });
      const pre = el('pre', 'fmd-code', {
        fontSize: px(d.fontSize),
        whiteSpace: d.overflow === 'wrap' ? 'pre-wrap' : 'pre',
        overflowX: d.overflow === 'scroll' ? 'auto' : 'hidden',
      });
      if (d.collapsed && !open) {
        pre.style.maxHeight = `calc(${d.visibleLines} * 1.5em + 1.5em)`;
        pre.classList.add('fmd-collapsed');
      }
      const code = el('code');
      if (block.lang) code.dataset.lang = block.lang;
      code.textContent = block.text;
      pre.appendChild(code);
      wrap.appendChild(pre);
      if (d.collapsed) wrap.appendChild(collapseToggle(path, `Show all ${block.text.split('\n').length} lines`, ctx));
      return wrap;
    }
    case 'table':
      return renderTable(block, path, ctx);
    case 'figure': {
      if (!block.image.alt && cfg.images.hideDecorativeOn.includes(area.areaClass)) {
        note('hidden', `decorative image (empty alt) on ${area.areaClass} area`);
        return null;
      }
      const natural = sizeOf(block.image, ctx);
      const fig = el('figure', 'fmd-figure', { marginBottom: px(cfg.text.paragraphGap * s) });
      if (natural && natural.h <= cfg.images.inlineMaxHeight) {
        note('inline', `small image (${natural.h}px tall) kept inline`);
        fig.appendChild(imageElement(block.image, ctx, natural));
        return fig;
      }
      // Gravity: an image's mass scales its size budget. Drag up = bigger (up to 0.9 of the screen height), down = smaller.
      const k = ctx.overrides?.images.get(path)?.mass ?? 1;
      const avail = textWidth(ctx) * (cfg.gravity.enabled ? Math.min(1, Math.sqrt(k)) : 1);
      const share = cfg.gravity.enabled ? clamp(0.2, cfg.images.maxHeightShare * Math.sqrt(k), 0.9) : cfg.images.maxHeightShare;
      let size = natural ? figureSize(natural, avail, area.height, { ...cfg, images: { ...cfg.images, maxHeightShare: share } }) : undefined;
      if (size && cfg.compose.enabled && cfg.compose.rhythm) size = snapToRhythm(size.w, size.w / size.h, typo.lineHeightPx, 0.06, Math.min(typo.measure, natural!.w));
      note(size ? `${Math.round(size.w)}x${Math.round(size.h)}` : 'pending', size ? (size.w < natural!.w ? 'scaled down to fit width / height cap' : 'natural size (never upscaled)') : 'waiting for image to load');
      if (cfg.gravity.enabled) {
        fig.dataset.fmdImage = path;
        const q = imageImportance({ natural: natural ?? { w: 1, h: 1 }, alt: block.image.alt, title: block.image.title, href: block.image.href }) * k;
        fig.dataset.m = (size ? q * ((size.w * size.h) / (s * s)) * cfg.gravity.media.imageDensity : q).toFixed(3);
        if (k !== 1) note('mass', `drag multiplier ×${k.toFixed(2)}: width budget ×${Math.min(1, Math.sqrt(k)).toFixed(2)}, height cap ${(share * 100).toFixed(0)}% of the screen`);
      }
      fig.appendChild(imageElement(block.image, ctx, size));
      if (block.image.title && !block.image.fromHtml) {
        const cap = el('figcaption', 'fmd-caption');
        cap.textContent = block.image.title;
        fig.appendChild(cap);
      }
      return fig;
    }
    case 'gallery':
      return renderGallery(block.images, path, ctx);
    case 'mediaText': {
      const natural = sizeOf(block.image, ctx);
      if (cfg.gravity.enabled && natural && cfg.images.float !== 'never') return renderMediaGravity(block, natural, path, ctx);
      const allText = [block.paragraph.text, ...block.more.map((b) => (b.type === 'paragraph' ? b.text : ''))].join(' ');
      const d = decideMediaText(natural, allText, typo, area.height, ctx.m, cfg);
      note(d.mode, d.reason);
      const box = el('div', `fmd-media fmd-media-${d.mode}`, { marginBottom: px(cfg.text.paragraphGap * s) });
      const media = el('div', 'fmd-media-img');
      media.appendChild(imageElement(block.image, ctx, natural ? { w: d.imageWidth, h: d.imageHeight } : undefined));
      const p = el('p', 'fmd-p', { margin: '0' });
      setInline(p, block.paragraph.tokens, ctx);
      const textCol = mediaTextColumn(block, p, path, ctx);
      if (d.mode === 'side') {
        Object.assign(box.style, { display: 'flex', gap: px(cfg.images.sideGapEm * typo.fontSize), alignItems: 'flex-start' });
        media.style.flex = `0 0 ${px(d.imageWidth)}`;
        textCol.style.flex = '1 1 0';
      } else {
        media.style.marginBottom = px(0.5 * s);
      }
      box.append(media, textCol);
      return box;
    }
    case 'cards':
      return renderCards(block, path, ctx);
  }
}

/**
 * Cards inferred from plain text. Column count k: as many columns as fit cards of at least
 * cfg.cards.minChars characters, then the k (<= that) that leaves the fewest empty slots in the last row
 * (4 cards -> 2 x 2, not 3 + 1); ties go to more columns.
 */
export function cardColumns(n: number, measurePx: number, charPx: number, gapPx: number, padPx: number, minChars: number, maxColumns: number): { k: number; kmax: number } {
  const cardMin = minChars * charPx + 2 * padPx;
  const kmax = Math.max(1, Math.min(maxColumns, n, Math.floor((measurePx + gapPx) / (cardMin + gapPx))));
  let k = 1;
  let best = Infinity;
  for (let c = 1; c <= kmax; c++) {
    const empty = (Math.ceil(n / c) * c - n) / c; // empty share of the last row
    const cost = empty - 0.01 * c;
    if (cost < best) {
      best = cost;
      k = c;
    }
  }
  return { k, kmax };
}

function renderCards(block: Extract<Block, { type: 'cards' }>, path: string, ctx: RenderContext): HTMLElement {
  const { typo, cfg } = ctx;
  const s = typo.lineHeightPx;
  const charPx = typo.measure / Math.max(1, typo.charsPerLine);
  const gap = 0.75 * s;
  const pad = 0.75 * typo.fontSize;
  const { k, kmax } = cardColumns(block.cards.length, textWidth(ctx), charPx, gap, pad, cfg.cards.minChars, cfg.cards.maxColumns);
  ctx.decisions.push({
    path,
    block: 'cards',
    decision: `${block.cards.length} cards in ${k} column${k > 1 ? 's' : ''}`,
    reason: `${kmax} column${kmax > 1 ? 's' : ''} fit at ≥ ${cfg.cards.minChars} characters each; ${k} leaves the fewest empty slots`,
  });
  const grid = el('div', 'fmd-cards', { display: 'grid', gridTemplateColumns: `repeat(${k}, minmax(0, 1fr))`, gap: px(gap), marginBottom: px(cfg.text.paragraphGap * s) });
  block.cards.forEach((c, ci) => {
    const card = el('div', 'fmd-pcard', { padding: px(pad) });
    const title = el('div', 'fmd-card-title', { fontSize: px(typo.headingSizes[3]), marginBottom: px(0.25 * s) });
    setInline(title, c.titleTokens, ctx);
    card.appendChild(title);
    const meta = el('div', 'fmd-card-meta', { marginBottom: px(0.35 * s) });
    const chips: string[] = [];
    if (c.rating) chips.push(`<span class="fmd-rating">★ ${c.rating.value.toFixed(1)}${c.rating.count ? ` <span class="fmd-muted">(${esc(c.rating.count)})</span>` : ''}</span>`);
    for (const t of c.tags) chips.push(`<span class="fmd-chip">${esc(t)}</span>`);
    if (c.status) chips.push(`<span class="fmd-status ${/^open/i.test(c.status) ? 'is-open' : 'is-closed'}">${esc(c.status)}</span>`);
    meta.innerHTML = chips.join('');
    if (chips.length) card.appendChild(meta);
    if (c.address || c.geo) {
      const addr = el('div', 'fmd-card-address fmd-muted', { marginBottom: px(0.35 * s) });
      addr.innerHTML = `${c.address ? esc(c.address) : ''}${c.geo ? ` <a class="fmd-map" href="${esc(mapUrl(c.geo))}" target="_blank" rel="noopener">Map ↗</a>` : ''}`;
      card.appendChild(addr);
    }
    const inner = (textWidth(ctx) - gap * (k - 1)) / k - 2 * pad - 2;
    withWidth(ctx, inner, () =>
      c.body.forEach((b, j) => {
        const node = renderBlock(b, `${path}.c${ci}.${j}`, ctx, 1);
        if (node) {
          node.style.marginTop = '0';
          node.style.marginBottom = px(0.3 * s);
          card.appendChild(node);
        }
      }),
    );
    grid.appendChild(card);
  });
  return grid;
}

function wordHTML(b: Body): string {
  let h = esc(b.text);
  if (b.marks.code) h = `<code class="fmd-code-inline">${h}</code>`;
  if (b.marks.del) h = `<del>${h}</del>`;
  if (b.marks.em) h = `<em>${h}</em>`;
  if (b.marks.strong) h = `<strong>${h}</strong>`;
  return h;
}

/** One line of words; consecutive words with the same link target share one <a>. */
function lineHTML(words: Body[], path?: string): string {
  let out = '';
  for (let k = 0; k < words.length; k++) {
    const b = words[k];
    const prevHref = words[k - 1]?.href;
    if (b.href && b.href !== prevHref) out += `${k ? ' ' : ''}<a class="fmd-link" href="${esc(safeUrl(b.href))}" target="_blank" rel="noopener noreferrer">`;
    else if (k) out += ' ';
    // Each word is an addressable object: its key and current mass are on the span.
    out += path !== undefined ? `<span class="fmd-w" data-fmd-word="${path}:${b.index}" data-m="${b.mass.toFixed(3)}">${wordHTML(b)}</span>` : wordHTML(b);
    if (b.href && words[k + 1]?.href !== b.href) out += '</a>';
  }
  return out;
}

/** Text as draggable word objects whose lines the browser decides (wrapped text, table cards, headers of cards). Returns the mass. */
function renderWords(target: HTMLElement, tokens: Token[], path: string, ctx: RenderContext): number {
  const words = wordsFromTokens(tokens);
  if (!words.length || (tokens as any[]).some((t) => t.type === 'image' || t.type === 'br')) {
    setInline(target, tokens, ctx);
    return 0;
  }
  const bodies = applyWordOverrides(computeMasses(words, ctx.cfg.gravity, ctx.docStats), path, ctx);
  target.innerHTML = lineHTML(bodies, path);
  target.classList.add('fmd-words');
  return bodies.reduce((a, b) => a + b.mass, 0);
}

/** Mass of a block's own text (paragraphs, nested lists), with drag overrides. */
function blockMass(b: Block, path: string, ctx: RenderContext): number {
  const g = ctx.cfg.gravity;
  const m = (tokens: Token[], p: string) => applyWordOverrides(computeMasses(wordsFromTokens(tokens), g, ctx.docStats), p, ctx).reduce((a, x) => a + x.mass, 0);
  if (b.type === 'paragraph' || b.type === 'heading') return m(b.tokens, path);
  if (b.type === 'list') return b.items.reduce((a, it, i) => a + it.blocks.reduce((x, c, j) => x + blockMass(c, `${path}.${i}.${j}`, ctx), 0), 0);
  if (b.type === 'blockquote') return b.blocks.reduce((a, c, i) => a + blockMass(c, `${path}.${i}`, ctx), 0);
  return 0;
}

/** Paragraph laid out with gravity line breaking: each computed line is its own block span. */
function renderGravityParagraph(p: HTMLElement, tokens: Token[], path: string, ctx: RenderContext) {
  const { cfg, typo } = ctx;
  const words = wordsFromTokens(tokens);
  const hasImage = (tokens as any[]).some((t) => t.type === 'image' || t.type === 'br');
  if (hasImage) {
    setInline(p, tokens, ctx);
    return;
  }
  // Very short text: still word objects with mass, but no line breaking to optimise.
  if (words.length < 4) {
    renderWords(p, tokens, path, ctx);
    return;
  }
  const bodies = applyWordOverrides(computeMasses(words, cfg.gravity, ctx.docStats), path, ctx);
  // 3% tolerance so tiny measurement differences never cause an extra browser wrap.
  const width = textWidth(ctx) * 0.97;
  const lay = layoutParagraph(bodies, width, typo.fontSize, typo.lineHeight, ctx.m, cfg.gravity, 'gravity');
  const greedy = layoutParagraph(bodies, width, typo.fontSize, typo.lineHeight, ctx.m, cfg.gravity, 'greedy');
  p.classList.add('fmd-gravity');
  p.innerHTML = lay.lines.map((line) => `<span class="fmd-line">${lineHTML(line.map((i) => bodies[i]), path)}</span>`).join('');
  const total = (c: typeof lay.cost) => c.ragged + c.bonds + c.widow + c.lines;
  if (cfg.gravity.spacing && ctx.averageParagraphMass && !path.includes('.')) {
    const f = spacingFactor(lay.totalMass, ctx.averageParagraphMass);
    p.style.marginBottom = px(cfg.text.paragraphGap * typo.lineHeightPx * f);
  }
  ctx.decisions.push({
    path,
    block: 'paragraph',
    decision: `gravity ${lay.lines.length} lines${ctx.width ? ` at ${Math.round(ctx.width)}px` : ''}`,
    reason: `origin near "${bodies[lay.anchor].text}", mass ${lay.totalMass.toFixed(1)}; cost ${total(lay.cost).toFixed(1)} vs greedy ${total(greedy.cost).toFixed(1)} (bonds ${lay.cost.bonds.toFixed(1)} vs ${greedy.cost.bonds.toFixed(1)})`,
  });
}

/** Image + text placed by the gravity cost model (stack / side / wrap, start / end). */
const mediaKey = (c: MediaCandidate) => (c.mode === 'stack' ? 'stack' : `${c.mode}-${c.side}`);

function mediaOptions(block: Extract<Block, { type: 'mediaText' }>, natural: Size, ctx: RenderContext, path: string): MediaCandidate[] {
  const { cfg, typo, area } = ctx;
  const bodies = applyWordOverrides(computeMasses(wordsFromTokens(mediaTokens(block)), cfg.gravity, ctx.docStats), path, ctx);
  const compose = cfg.compose.enabled;
  return mediaCandidates({
    image: { natural, alt: block.image.alt, title: block.image.title, href: block.image.href },
    imageMassScale: ctx.overrides?.images.get(path)?.mass,
    bodies,
    typo,
    screenHeight: area.height,
    m: ctx.m,
    minSideImagePx: cfg.images.minSideImagePx,
    minSideTextChars: natural.w <= cfg.images.thumbnailMaxPx ? cfg.images.minThumbTextChars : cfg.images.minSideTextChars,
    maxHeightShare: cfg.images.maxHeightShare,
    gapEm: cfg.images.sideGapEm,
    direction: cfg.gravity.direction,
    // Text beside a thumbnail is short metadata: narrower lines are comfortable there.
    weights: natural.w <= cfg.images.thumbnailMaxPx ? { ...cfg.gravity.media, comfortableChars: Math.min(cfg.gravity.media.comfortableChars, cfg.images.minThumbTextChars + 10) } : cfg.gravity.media,
    gridWidths: compose && cfg.compose.gridFractions.length ? (min, max) => gridWidths(typo.measure, min, max, cfg.compose.gridFractions) : undefined,
    rhythm: compose && cfg.compose.rhythm,
  });
}

function renderMediaGravity(block: Extract<Block, { type: 'mediaText' }>, natural: Size, path: string, ctx: RenderContext): HTMLElement {
  const { cfg, typo } = ctx;
  const all = mediaOptions(block, natural, ctx, path);
  const planned = ctx.plan?.get(path);
  // The reader's drag wins over the composition plan, which wins over the block's local best.
  const place = ctx.overrides?.images.get(path)?.place;
  const dragged = place && all.find((c) => c.feasible && (place === 'stack' ? c.mode === 'stack' : c.mode !== 'stack' && c.side === place));
  const best = dragged || (planned?.media && all.find((c) => c.feasible && mediaKey(c) === planned.media)) || all[0];
  const runnerUp = all.find((c) => c.feasible && (c.mode !== best.mode || c.side !== best.side));
  const c = best.cost;
  ctx.decisions.push({
    path,
    block: 'image+text',
    decision: `${best.mode}${best.mode === 'stack' ? '' : '-' + best.side} ${Math.round(best.imageWidth)}px`,
    reason:
      `cost ${c.total.toFixed(1)} = read ${c.read.toFixed(1)} + space ${c.space.toFixed(1)} + jump ${c.jump.toFixed(1)} + balance ${c.balance.toFixed(1)} + height ${c.height.toFixed(1)} + size ${c.size.toFixed(1)}; ` +
      `image mass ${best.imageMass.toFixed(1)} vs text ${best.textMass.toFixed(1)}` +
      (runnerUp ? `; next best ${runnerUp.mode}${runnerUp.mode === 'stack' ? '' : '-' + runnerUp.side} (${runnerUp.cost.total.toFixed(1)})` : '') +
      (planned ? `; composition: ${planned.note}` : ''),
  });

  const gap = cfg.images.sideGapEm * typo.fontSize;
  const s = typo.lineHeightPx;
  const box = el('div', `fmd-media fmd-media-${best.mode}`, { marginBottom: px(cfg.text.paragraphGap * s) });
  const media = el('div', 'fmd-media-img');
  media.dataset.fmdImage = path;
  media.dataset.m = best.imageMass.toFixed(3);
  media.appendChild(imageElement(block.image, ctx, { w: best.imageWidth, h: best.imageHeight }));
  const p = el('p', 'fmd-p', { margin: '0' });
  // Text beside the image has a known width (side: column minus image; stack: full column): use gravity lines there.
  // Wrapped text changes width mid-paragraph, so the browser flows the word objects around the float.
  const colWidth = best.mode === 'side' ? textWidth(ctx) - best.imageWidth - gap : textWidth(ctx);
  const textCol = withWidth(ctx, colWidth, () => {
    if (best.mode === 'wrap') renderWords(p, block.paragraph.tokens, path, ctx);
    else renderGravityParagraph(p, block.paragraph.tokens, path, ctx);
    return mediaTextColumn(block, p, path, ctx);
  });
  const rtl = cfg.gravity.direction === 'rtl';
  const left = (best.side === 'start') !== rtl;
  if (best.mode === 'stack') {
    Object.assign(media.style, { display: 'flex', justifyContent: 'center', marginBottom: px(0.5 * s) });
    box.append(media, textCol);
  } else if (best.mode === 'side') {
    Object.assign(box.style, { display: 'flex', gap: px(gap), alignItems: 'flex-start', flexDirection: left ? 'row' : 'row-reverse' });
    media.style.flex = `0 0 ${px(best.imageWidth)}`;
    textCol.style.flex = '1 1 0';
    box.append(media, textCol);
  } else {
    box.style.display = 'flow-root';
    Object.assign(media.style, {
      float: left ? 'left' : 'right',
      width: px(best.imageWidth),
      [left ? 'marginRight' : 'marginLeft']: px(gap),
      marginBottom: px(0.25 * s),
    });
    box.append(media, textCol);
  }
  return box;
}

function columnMasses(block: Extract<Block, { type: 'table' }>, ctx: RenderContext, path: string): number[] {
  const g = ctx.cfg.gravity;
  // Every cell word is a body; drag overrides on cell words (key "table.r<row>.<col>:<word>") change their column's mass.
  const cellMass = (tokens: Token[], p: string) => applyWordOverrides(computeMasses(wordsFromTokens(tokens), g, ctx.docStats), p, ctx).reduce((a, b) => a + b.mass, 0);
  const n = block.header.length;
  const mass = block.header.map((h, j) => g.tables.headerWeight * cellMass(h.tokens, `${path}.h.${j}`));
  block.rows.forEach((row, i) => {
    for (let j = 0; j < n; j++) mass[j] += row[j] ? cellMass(row[j].tokens, `${path}.r${i}.${j}`) : 0;
  });
  return mass.map((x, j) => x * (ctx.overrides?.columns.get(`${path}:${j}`) ?? 1));
}

/**
 * Card title: a short column (at most 4 words per cell on average) with the highest mass per word.
 * Long text columns are heavy in total but make poor titles; a dense short column (a name, a bold label) identifies the row.
 */
function cardTitleColumn(block: Extract<Block, { type: 'table' }>, ctx: RenderContext): number {
  const g = ctx.cfg.gravity;
  // A column whose cells are bold or links (a name linking to its page) identifies the row: use it.
  for (let j = 0; j < block.header.length; j++) {
    const marked = block.rows.filter((row) => {
      const w = row[j] ? wordsFromTokens(row[j].tokens) : [];
      return w.length > 0 && w.every((x) => x.marks.strong || x.marks.link);
    }).length;
    if (block.rows.length && marked / block.rows.length >= 0.6) return j;
  }
  let best = -1;
  let bestScore = 0;
  block.header.forEach((_, j) => {
    let mass = 0;
    let words = 0;
    let values = 0;
    for (const row of block.rows) {
      const b = row[j] ? computeMasses(wordsFromTokens(row[j].tokens), g, ctx.docStats) : [];
      mass += b.reduce((a, x) => a + x.mass, 0);
      words += b.length;
      values += b.filter((x) => x.parts.entity).length;
    }
    // A title names the row; a column of prices or numbers is a value, not a name.
    if (words && values / words >= 0.5) return;
    const avgWords = words / Math.max(1, block.rows.length);
    const score = words ? mass / words : 0;
    if (avgWords <= 4 && score > bestScore) {
      bestScore = score;
      best = j;
    }
  });
  return best;
}

function renderTable(block: Extract<Block, { type: 'table' }>, path: string, ctx: RenderContext): HTMLElement {
  const { typo, cfg, area } = ctx;
  const padding = typo.fontSize; // 0.5em each side
  const cells = [block.header.map((c) => c.text), ...block.rows.map((r) => r.map((c) => c.text))];
  const cols = measureTableColumns(cells, typo.fontSize, ctx.m, padding);
  const d = chooseTableVariant(cols, typo.measure, typo.fontSize, ctx.m.charWidthEm, cfg);
  const planned = ctx.plan?.get(path);
  if (planned?.table && planned.table !== d.variant) {
    d.variant = planned.table;
    d.widths = planned.table === 'squeezed' ? squeezeWidths(cols.min, cols.max, typo.measure) : [...cols.max];
    d.reason = `composition: ${planned.note}`;
  }
  const gravityOn = cfg.gravity.enabled;
  const mass = gravityOn ? columnMasses(block, ctx, path) : [];
  let gravityNote = '';
  if (gravityOn && d.variant === 'squeezed') {
    d.widths = gravityWidths(cols.min, cols.max, mass, typo.measure, cfg.gravity.tables.exponent);
    gravityNote = `; gravity widths ${d.widths.map((w) => Math.round(w)).join('/')}px from column mass ${mass.map((x) => x.toFixed(0)).join('/')}`;
  }
  const titleCol = gravityOn && cfg.gravity.tables.cardTitle && mass.length ? cardTitleColumn(block, ctx) : -1;
  const limit = area.areaClass === 'XS' || area.areaClass === 'S' ? cfg.tables.collapseRowsSmall : cfg.tables.collapseRowsLarge;
  const open = ctx.expanded.has(path);
  const collapsed = block.rows.length > limit && !open;
  const rows = collapsed ? block.rows.slice(0, limit) : block.rows;
  const costs = Object.entries(d.costs).map(([k, v]) => `${k}=${Number.isFinite(v) ? v.toFixed(2) : '∞'}`).join(', ');
  ctx.decisions.push({ path, block: 'table', decision: d.variant, reason: `${d.reason}${gravityNote}${d.variant === 'cards' && titleCol >= 0 ? `; card title = column "${block.header[titleCol].text}"` : ''} [costs: ${costs}]${block.rows.length > limit ? `; ${block.rows.length} rows, first ${limit} shown` : ''}` });

  const wrap = el('div', `fmd-table-wrap fmd-table-${d.variant}`, { marginBottom: px(cfg.text.paragraphGap * typo.lineHeightPx) });

  if (d.variant === 'cards') {
    rows.forEach((row, i) => {
      const card = el('dl', 'fmd-card');
      if (titleCol >= 0 && row[titleCol]) {
        const title = el('div', 'fmd-card-title');
        if (gravityOn) renderWords(title, row[titleCol].tokens, `${path}.r${i}.${titleCol}`, ctx);
        else setInline(title, row[titleCol].tokens, ctx);
        card.appendChild(title);
      }
      row.forEach((cell, j) => {
        if (j === titleCol) return;
        const dt = el('dt');
        setInline(dt, block.header[j]?.tokens ?? [], ctx);
        const dd = el('dd');
        if (gravityOn) renderWords(dd, cell.tokens, `${path}.r${i}.${j}`, ctx);
        else setInline(dd, cell.tokens, ctx);
        card.append(dt, dd);
      });
      wrap.appendChild(card);
    });
  } else {
    const table = el('table', 'fmd-table');
    if (d.variant === 'scroll') wrap.style.overflowX = 'auto';
    const colgroup = el('colgroup');
    d.widths.forEach((w) => colgroup.appendChild(el('col', undefined, { width: px(w) })));
    table.appendChild(colgroup);
    table.style.width = px(d.widths.reduce((a, b) => a + b, 0));
    const thead = el('thead');
    const htr = el('tr');
    block.header.forEach((c, j) => {
      const th = el('th');
      if (gravityOn) {
        th.dataset.fmdCol = `${path}:${j}`;
        th.dataset.m = mass[j].toFixed(3);
      }
      if (block.align[j]) th.style.textAlign = block.align[j]!;
      setInline(th, c.tokens, ctx);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    const tbody = el('tbody');
    rows.forEach((r, i) => {
      const tr = el('tr');
      r.forEach((c, j) => {
        const td = el('td');
        if (block.align[j]) td.style.textAlign = block.align[j]!;
        // Gravity: each cell is a small paragraph at its column's width (minus padding).
        if (gravityOn) withWidth(ctx, (d.widths[j] ?? 0) - padding - 1, () => renderCell(td, c.tokens, `${path}.r${i}.${j}`, ctx));
        else setInline(td, c.tokens, ctx);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.append(thead, tbody);
    wrap.appendChild(table);
  }
  if (block.rows.length > limit) wrap.appendChild(collapseToggle(path, `Show all ${block.rows.length} rows`, ctx));
  return wrap;
}

/** A table cell: gravity lines when the cell text is long enough to wrap, else word objects. */
function renderCell(td: HTMLElement, tokens: Token[], path: string, ctx: RenderContext) {
  const words = wordsFromTokens(tokens);
  const w = ctx.m.width(words.map((x) => x.text).join(' '), ctx.typo.fontSize);
  if (words.length >= 4 && w > textWidth(ctx)) {
    const decisions = ctx.decisions.length;
    renderGravityParagraph(td, tokens, path, ctx);
    ctx.decisions.length = decisions; // one log line per table is enough
  } else renderWords(td, tokens, path, ctx);
}

function renderGallery(images: ImageRef[], path: string, ctx: RenderContext): HTMLElement | null {
  const { typo, cfg, area } = ctx;
  let visible = images;
  if (cfg.images.hideDecorativeOn.includes(area.areaClass)) visible = images.filter((i) => i.alt);
  if (visible.length === 0) return null;
  const sizes = visible.map((i) => sizeOf(i, ctx));
  const wrap = el('div', 'fmd-gallery', { marginBottom: px(cfg.text.paragraphGap * typo.lineHeightPx) });

  // Badges: every image loaded and small -> keep them inline in one wrapping row.
  if (sizes.every((s) => s && s.h <= cfg.images.inlineMaxHeight)) {
    ctx.decisions.push({ path, block: 'gallery', decision: 'badges', reason: `${visible.length} small images kept as one inline row` });
    wrap.classList.add('fmd-badges');
    visible.forEach((ref, i) => wrap.appendChild(imageElement(ref, ctx, sizes[i])));
    return wrap;
  }

  const gap = 8;
  // Target row height, also kept below 3/4 of the column width so narrow screens get several images per row.
  const target = Math.min(clamp(cfg.images.galleryRowMin, area.height * cfg.images.galleryRowShare, cfg.images.galleryRowMax), 0.75 * typo.measure);
  const aspects = sizes.map((s) => (s ? s.w / s.h : 1.5));
  // Gravity: each image's mass multiplier; a row with a heavy image wants to be taller (fewer images share it).
  const ks = visible.map((_, i) => (cfg.gravity.enabled ? ctx.overrides?.images.get(`${path}.g${i}`)?.mass ?? 1 : 1));
  const rows = linearPartition(aspects, textWidth(ctx), target, gap, 6, ks);
  ctx.decisions.push({ path, block: 'gallery', decision: `${rows.length} rows`, reason: `justified rows, target height ${Math.round(target)}px, row heights ${rows.map((r) => Math.round(r.height)).join('/')}px` });
  rows.forEach((row) => {
    const r = el('div', 'fmd-gallery-row', { display: 'flex', gap: px(gap), marginBottom: px(gap) });
    row.items.forEach((i) => {
      const w = aspects[i] * row.height;
      const node = imageElement(visible[i], ctx, { w, h: row.height });
      if (cfg.gravity.enabled) {
        node.dataset.fmdImage = `${path}.g${i}`;
        node.dataset.m = (imageImportance({ natural: { w, h: row.height }, alt: visible[i].alt, title: visible[i].title, href: visible[i].href }) * ks[i] * ((w * row.height) / (typo.lineHeightPx ** 2)) * cfg.gravity.media.imageDensity).toFixed(3);
      }
      const img = (node.tagName === 'IMG' ? node : node.querySelector('img')) as HTMLImageElement;
      img.style.objectFit = 'cover';
      r.appendChild(node);
    });
    wrap.appendChild(r);
  });
  return wrap;
}

export function renderDocument(blocks: Block[], ctx: RenderContext): HTMLElement {
  ctx.docStats = documentStats(blocks);
  if (ctx.cfg.gravity.enabled) {
    const masses = blocks
      .filter((b): b is Extract<Block, { type: 'paragraph' }> => b.type === 'paragraph')
      .map((b) => computeMasses(wordsFromTokens(b.tokens), ctx.cfg.gravity, ctx.docStats).reduce((s, w) => s + w.mass, 0));
    ctx.averageParagraphMass = masses.length ? masses.reduce((a, b) => a + b, 0) / masses.length : undefined;
  }
  if (ctx.cfg.compose.enabled) planComposition(blocks, ctx);
  const column = el('div', 'fmd-column', { maxWidth: px(ctx.typo.measure) });
  let prev: Block | null = null;
  blocks.forEach((b, i) => {
    const node = renderBlock(b, String(i), ctx, 0);
    if (!node) return;
    if (ctx.cfg.compose.enabled) {
      // Relational spacing: one gap between each pair of neighbours, set on the later block.
      node.style.marginBottom = '0';
      if (prev) {
        const gap = relationGap(prev, b, ctx.cfg.compose);
        const pressureVar = gap.kind === 'section' ? 'var(--fmd-pressure-soft, 1)' : 'var(--fmd-pressure, 1)';
        node.style.marginTop = `calc(${px(gap.lines * ctx.typo.lineHeightPx)} * ${pressureVar})`;
        node.dataset.compose = `${gap.lines} lh · ${gap.reason}`;
      } else node.style.marginTop = '0';
    }
    column.appendChild(node);
    prev = b;
  });
  // Trim the top margin of the first element so content starts flush.
  const first = column.firstElementChild as HTMLElement | null;
  if (first) first.style.marginTop = '0';
  return column;
}

/**
 * Joint choice over the document (Viterbi). Chain = top-level image+text and table blocks.
 * Pair costs: same-side floats (zig-zag preferred), different table variants (consistency),
 * scaled by e^(-(blocks between)/2) so far-apart blocks barely interact.
 */
function planComposition(blocks: Block[], ctx: RenderContext) {
  const { cfg, typo } = ctx;
  type Item = { path: string; index: number; kind: 'media' | 'table'; key: string; thumb?: boolean };
  const chain: Option<Item>[][] = [];
  blocks.forEach((b, i) => {
    const path = String(i);
    if (b.type === 'mediaText' && cfg.gravity.enabled && cfg.images.float !== 'never') {
      const natural = sizeOf(b.image, ctx);
      if (!natural) return;
      const best = new Map<string, MediaCandidate>();
      for (const c of mediaOptions(b, natural, ctx, path)) if (c.feasible && !best.has(mediaKey(c))) best.set(mediaKey(c), c);
      const thumb = natural.w <= cfg.images.thumbnailMaxPx;
      chain.push([...best.entries()].map(([key, c]) => ({ value: { path, index: i, kind: 'media', key, thumb }, local: c.cost.total })));
    } else if (b.type === 'table' && cfg.tables.variant === 'auto') {
      const cells = [b.header.map((c) => c.text), ...b.rows.map((r) => r.map((c) => c.text))];
      const cols = measureTableColumns(cells, typo.fontSize, ctx.m, typo.fontSize);
      const d = chooseTableVariant(cols, typo.measure, typo.fontSize, ctx.m.charWidthEm, cfg);
      const opts = (Object.entries(d.costs) as [TableVariant, number][]).filter(([, c]) => Number.isFinite(c));
      chain.push(opts.map(([key, c]) => ({ value: { path, index: i, kind: 'table', key }, local: c })));
    }
  });
  const plan = new Map<string, { media?: string; table?: TableVariant; note: string }>();
  ctx.plan = plan;
  if (chain.length === 0) return;
  const C = cfg.compose;
  const side = (key: string) => (key === 'stack' ? null : key.split('-')[1]);
  const pair = (_i: number, a: Item, _j: number, b: Item) => {
    const decay = Math.exp(-(b.index - a.index - 1) / 2);
    // Repeated thumbnails read as a list of cards: keep them identical (same side, same mode).
    if (a.kind === 'media' && b.kind === 'media' && a.thumb && b.thumb) return a.key !== b.key ? C.alternateSides * decay : 0;
    // Large images inside prose: alternate sides (zig-zag) so the page stays balanced.
    if (a.kind === 'media' && b.kind === 'media' && side(a.key) && side(a.key) === side(b.key)) return C.alternateSides * decay;
    // natural / squeezed / scroll all look like a grid of columns; only cards look different.
    const family = (k: string) => (k === 'cards' ? 'cards' : 'columns');
    if (a.kind === 'table' && b.kind === 'table' && family(a.key) !== family(b.key)) return C.tableConsistency * decay;
    return 0;
  };
  const r = viterbi(chain, pair);
  r.chosen.forEach((item, k) => {
    const localBest = chain[k].reduce((x, o) => (o.local < x.local ? o : x), chain[k][0]);
    const changed = localBest.value.key !== item.key;
    const note = changed
      ? `chose ${item.key} instead of local best ${localBest.value.key} (document cost ${r.total.toFixed(1)} vs ${r.greedyTotal.toFixed(1)} if every block chose alone)`
      : `kept local best ${item.key}`;
    plan.set(item.path, item.kind === 'media' ? { media: item.key, note } : { table: item.key as TableVariant, note });
  });
  ctx.decisions.push({ path: '-', block: 'document', decision: 'composition', reason: `${chain.length} linked choices; document cost ${r.total.toFixed(1)} vs ${r.greedyTotal.toFixed(1)} greedy` });
}
