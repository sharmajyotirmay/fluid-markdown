// Step 1 of the pipeline: parse CommonMark + GFM into a block model the layout rules understand.
import { Lexer, type Token, type Tokens } from 'marked';
import { imagesFromHtml, isCommentOnly, unescapeHtmlImages } from './htmlImages';
import { defaultInfer, inferStructure, type InferConfig, type InferenceResult, type InferredCard } from './infer';

export interface ImageRef {
  src: string;
  alt: string;
  title?: string;
  /** If the image is wrapped in a link: [![alt](img)](href) */
  href?: string;
  /** Size hints from HTML width/height attributes (px). Treated as the maximum display size. */
  hintWidth?: number;
  hintHeight?: number;
  /** Came from an HTML <img> tag (title is a tooltip, not a caption). */
  fromHtml?: boolean;
}

export interface TableCell {
  tokens: Token[];
  text: string;
}

export type Block =
  | { type: 'heading'; depth: number; tokens: Token[]; text: string }
  | { type: 'paragraph'; tokens: Token[]; text: string }
  | { type: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { type: 'blockquote'; blocks: Block[] }
  | { type: 'code'; lang: string; text: string }
  | { type: 'table'; header: TableCell[]; rows: TableCell[][]; align: (string | null)[] }
  | { type: 'hr' }
  | { type: 'html'; raw: string }
  /** Promoted: a paragraph holding only one image. */
  | { type: 'figure'; image: ImageRef }
  /** Promoted: a paragraph (or consecutive paragraphs) holding only images. */
  | { type: 'gallery'; images: ImageRef[] }
  /** Promoted: a figure followed by a paragraph. Layout decides side-by-side or stacked.
   *  `more`: for thumbnails, the short paragraphs that follow (title, badge, details) form one media object. */
  | { type: 'mediaText'; image: ImageRef; paragraph: { tokens: Token[]; text: string }; more: Block[] }
  /** Inferred from plain text (src/infer.ts): a group of place/item cards. */
  | { type: 'cards'; cards: CardBlock[] };

export interface CardBlock extends Omit<InferredCard, 'bodyMarkdown'> {
  titleTokens: Token[];
  body: Block[];
}

export interface ListItem {
  task: boolean;
  checked: boolean;
  blocks: Block[];
}

/** Plain text of inline tokens, used for measuring. */
export function plainText(tokens: Token[] | undefined): string {
  if (!tokens) return '';
  let out = '';
  for (const t of tokens as any[]) {
    if (t.type === 'image') out += t.text ?? '';
    else if (t.tokens) out += plainText(t.tokens);
    else if (t.type === 'br') out += '\n';
    else if (typeof t.text === 'string') out += t.text;
  }
  return out;
}

/** If a paragraph contains only images (optionally wrapped in links), return them. */
function imagesOnly(tokens: Token[]): ImageRef[] | null {
  const images: ImageRef[] = [];
  for (const t of tokens as any[]) {
    if (t.type === 'image') images.push({ src: t.href, alt: t.text ?? '', title: t.title ?? undefined });
    else if (t.type === 'link' && t.tokens?.length === 1 && t.tokens[0].type === 'image') {
      const img = t.tokens[0];
      images.push({ src: img.href, alt: img.text ?? '', title: img.title ?? undefined, href: t.href });
    } else if (t.type === 'html') {
      const imgs = imagesFromHtml(t.raw);
      if (imgs === null) return null;
      images.push(...imgs);
    } else if ((t.type === 'text' || t.type === 'space') && !String(t.raw).trim()) continue;
    else if (t.type === 'br') continue;
    else return null;
  }
  return images.length ? images : null;
}

function convert(tokens: Token[]): Block[] {
  const blocks: Block[] = [];
  for (const token of tokens as any[]) {
    switch (token.type) {
      case 'heading':
        blocks.push({ type: 'heading', depth: token.depth, tokens: token.tokens, text: plainText(token.tokens) });
        break;
      case 'paragraph':
      case 'text': {
        // "text" appears as a paragraph inside tight list items.
        const inline: Token[] = token.tokens ?? [{ type: 'text', raw: token.raw, text: token.text } as Token];
        const imgs = imagesOnly(inline);
        if (imgs && imgs.length === 1) blocks.push({ type: 'figure', image: imgs[0] });
        else if (imgs) blocks.push({ type: 'gallery', images: imgs });
        else blocks.push({ type: 'paragraph', tokens: inline, text: plainText(inline) });
        break;
      }
      case 'list':
        blocks.push({
          type: 'list',
          ordered: token.ordered,
          start: typeof token.start === 'number' ? token.start : 1,
          items: (token.items as Tokens.ListItem[]).map((item) => ({
            task: !!item.task,
            checked: !!item.checked,
            blocks: convert((item.tokens as any[]).filter((t) => t.type !== 'checkbox')),
          })),
        });
        break;
      case 'blockquote':
        blocks.push({ type: 'blockquote', blocks: convert(token.tokens) });
        break;
      case 'code':
        blocks.push({ type: 'code', lang: (token.lang ?? '').trim().split(/\s+/)[0].toLowerCase(), text: token.text });
        break;
      case 'table':
        blocks.push({
          type: 'table',
          header: token.header.map((c: any) => ({ tokens: c.tokens, text: plainText(c.tokens) })),
          rows: token.rows.map((r: any[]) => r.map((c) => ({ tokens: c.tokens, text: plainText(c.tokens) }))),
          align: token.align,
        });
        break;
      case 'hr':
        blocks.push({ type: 'hr' });
        break;
      case 'html': {
        if (isCommentOnly(token.raw)) break; // e.g. <!-- map:1 --> placeholders
        const imgs = imagesFromHtml(token.raw);
        if (imgs && imgs.length === 1) blocks.push({ type: 'figure', image: imgs[0] });
        else if (imgs && imgs.length > 1) blocks.push({ type: 'gallery', images: imgs });
        else blocks.push({ type: 'html', raw: token.raw });
        break;
      }
      // 'space' and 'def' (link reference definitions) are invisible.
    }
  }
  return promote(blocks);
}

/** Merge consecutive figures into galleries, and pair a figure with the paragraph after it. */
function promote(blocks: Block[]): Block[] {
  const merged: Block[] = [];
  for (const b of blocks) {
    const last = merged[merged.length - 1];
    if ((b.type === 'figure' || b.type === 'gallery') && last && (last.type === 'figure' || last.type === 'gallery')) {
      const prevImgs = last.type === 'figure' ? [last.image] : last.images;
      const nextImgs = b.type === 'figure' ? [b.image] : b.images;
      merged[merged.length - 1] = { type: 'gallery', images: [...prevImgs, ...nextImgs] };
    } else merged.push(b);
  }
  const out: Block[] = [];
  for (let i = 0; i < merged.length; i++) {
    const b = merged[i];
    const next = merged[i + 1];
    if (b.type === 'figure' && next?.type === 'paragraph') {
      // A thumbnail (small width hint) owns the run of short paragraphs after it: title, badge,
      // rating, address... like a card. A normal image pairs with one paragraph.
      const more: Block[] = [];
      if (isThumbnail(b.image)) {
        let j = i + 2;
        while (j < merged.length && more.length < 8) {
          const c = merged[j];
          if (c.type !== 'paragraph' || c.text.length > 320) break;
          more.push(c);
          j++;
        }
      }
      out.push({ type: 'mediaText', image: b.image, paragraph: { tokens: next.tokens, text: next.text }, more });
      i += 1 + more.length;
    } else out.push(b);
  }
  return out;
}

/** Images with a small width hint, e.g. width="104" thumbnails in AI answers. */
export const isThumbnail = (img: ImageRef) => img.hintWidth !== undefined && img.hintWidth <= 240;

export function parseMarkdown(markdown: string, infer: InferConfig = defaultInfer): Block[] {
  return parseDocument(markdown, infer).blocks;
}

const lex = (md: string) => convert(Lexer.lex(md, { gfm: true }));

/** Parse with structure inference; also returns what the inference decided. */
export function parseDocument(markdown: string, infer: InferConfig = defaultInfer): { blocks: Block[]; inference: InferenceResult } {
  const inference = inferStructure(unescapeHtmlImages(markdown), infer);
  const blocks: Block[] = [];
  for (const seg of inference.segments) {
    if (seg.kind === 'markdown') blocks.push(...lex(seg.text));
    else
      blocks.push({
        type: 'cards',
        cards: seg.cards.map(({ bodyMarkdown, ...c }) => ({ ...c, titleTokens: Lexer.lexInline(c.title), body: lex(bodyMarkdown) })),
      });
  }
  return { blocks, inference };
}
