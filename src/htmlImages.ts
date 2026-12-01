// Images that arrive as HTML instead of markdown, e.g. from AI chat answers or scrapers:
//   <img src="..." alt="" title="..." width="104" height="auto" style="...">
// and the same tag entity-escaped: &lt;img src=&quot;...&quot; ... /&gt;
//
// We never inject the HTML. We read only src, alt, title, width and height, and build the image
// ourselves, so scripts, event handlers and inline styles in the tag are ignored.
import type { ImageRef } from './model';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Parse the attributes of one tag's inner text: name="v" | name='v' | name=v | name */
export function parseAttributes(inner: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner))) attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return attrs;
}

const IMG_TAG = /<img\b([^>]*?)\/?>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;

/** A pixel size from an HTML width/height attribute ("104", "104px"); undefined for "auto", "50%". */
function px(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$/i.exec(v);
  return m ? Number(m[1]) : undefined;
}

export function imageFromAttributes(attrs: Record<string, string>): ImageRef | null {
  const src = (attrs.src ?? '').trim();
  if (!src) return null;
  const title = attrs.title?.trim() || undefined;
  return {
    src,
    // Many generated answers leave alt empty but put a description in title: use it so the image
    // is not treated as decorative and screen readers still get a label.
    alt: (attrs.alt ?? '').trim() || title || '',
    title,
    hintWidth: px(attrs.width),
    hintHeight: px(attrs.height),
    fromHtml: true,
  };
}

/**
 * If `html` holds only <img> tags (plus whitespace and comments), return the images.
 * Returns [] for comment-only HTML, null for anything else.
 */
export function imagesFromHtml(html: string): ImageRef[] | null {
  const rest = html.replace(COMMENT, '').replace(IMG_TAG, '').trim();
  if (rest) return null;
  const out: ImageRef[] = [];
  for (const m of html.replace(COMMENT, '').matchAll(IMG_TAG)) {
    const img = imageFromAttributes(parseAttributes(m[1]));
    if (img) out.push(img);
  }
  return out;
}

export const isCommentOnly = (html: string) => !html.replace(COMMENT, '').trim();

/**
 * Turn entity-escaped img tags and comments back into real ones before parsing, outside code fences.
 * &lt;img src=&quot;a.png&quot; /&gt;  ->  <img src="a.png" />
 */
export function unescapeHtmlImages(markdown: string): string {
  if (!/&lt;(img\b|!--)/i.test(markdown)) return markdown;
  let inFence = false;
  return markdown
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line
        .replace(/&lt;!--[\s\S]*?--&gt;/g, '')
        .replace(/&lt;img\b([\s\S]*?)\/?&gt;/gi, (_m, inner: string) => `<img${inner.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")} />`);
    })
    .join('\n');
}
