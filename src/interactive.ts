// Gravity editing: drag any word, image or table column and watch the layout react live.
//
//   word          drag up = heavier, down = lighter (×2 per 80 px). Line breaks, the paragraph
//                 origin, image placement beside it and paragraph spacing all update while you drag.
//   image         drag up/down = heavier/lighter; drag sideways and let go over the left third,
//                 middle or right third of the column to place it first / above / last.
//   table header  drag up/down = column heavier/lighter, so it wins more or less of the width.
//   double-click  any edited object to reset it.
//
// Edits are stored as overrides (multipliers), so the engine still does all the layout math.
import { potentialAt, defaultGravity, type PlacedBody } from './gravity';
import type { Overrides } from './render';

export interface EditorHost {
  /** The element that holds the rendered document (kept across re-layouts). */
  root: HTMLElement;
  overrides: Overrides;
  /** Re-run the layout on the next frame. */
  relayout(): void;
}

export interface EditorOptions {
  /** Draw each paragraph's gravity field and origin behind the text. */
  overlay?: boolean;
  /** Called after every edit (e.g. to persist or display). */
  onEdit?: (overrides: Overrides) => void;
}

type Kind = 'word' | 'image' | 'column';
interface Drag {
  kind: Kind;
  key: string;
  x0: number;
  y0: number;
  m0: number;
  baseMass: number;
  label: string;
  moved: boolean;
}

const SELECTOR = '[data-fmd-word],[data-fmd-image],[data-fmd-col]';
const clamp = (a: number, v: number, b: number) => Math.min(b, Math.max(a, v));

function identify(el: HTMLElement): { kind: Kind; key: string } {
  if (el.dataset.fmdWord) return { kind: 'word', key: el.dataset.fmdWord };
  if (el.dataset.fmdImage) return { kind: 'image', key: el.dataset.fmdImage };
  return { kind: 'column', key: el.dataset.fmdCol! };
}

function currentMultiplier(o: Overrides, kind: Kind, key: string): number {
  if (kind === 'word') return o.words.get(key) ?? 1;
  if (kind === 'column') return o.columns.get(key) ?? 1;
  return o.images.get(key)?.mass ?? 1;
}

export function createGravityEditor(host: EditorHost, options: EditorOptions = {}) {
  let overlay = !!options.overlay;
  let drag: Drag | null = null;
  let suppressClick = false;
  const tip = document.createElement('div');
  Object.assign(tip.style, {
    position: 'fixed',
    zIndex: '9999',
    pointerEvents: 'none',
    font: '12px/1.3 system-ui, sans-serif',
    background: '#1f2328',
    color: '#fff',
    padding: '4px 8px',
    borderRadius: '6px',
    display: 'none',
    whiteSpace: 'nowrap',
  });
  document.body.appendChild(tip);
  host.root.classList.add('fmd-interactive');

  const find = (kind: Kind, key: string) => {
    const attr = kind === 'word' ? 'data-fmd-word' : kind === 'image' ? 'data-fmd-image' : 'data-fmd-col';
    return host.root.querySelector<HTMLElement>(`[${attr}="${CSS.escape(key)}"]`);
  };

  function showTip(x: number, y: number) {
    if (!drag) return;
    const k = currentMultiplier(host.overrides, drag.kind, drag.key);
    const place = drag.kind === 'image' ? host.overrides.images.get(drag.key)?.place : undefined;
    tip.textContent = `${drag.label} · mass ${drag.baseMass.toFixed(2)} → ${(drag.baseMass * k).toFixed(2)} (×${k.toFixed(2)})${place ? ` · ${place === 'stack' ? 'above text' : place === 'start' ? 'first' : 'last'}` : ''}`;
    tip.style.left = `${x + 14}px`;
    tip.style.top = `${y + 14}px`;
    tip.style.display = 'block';
  }

  function onDown(e: PointerEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>(SELECTOR);
    if (!el || !host.root.contains(el) || e.button !== 0) return;
    e.preventDefault();
    const { kind, key } = identify(el);
    const m0 = currentMultiplier(host.overrides, kind, key);
    const shown = Number(el.dataset.m ?? '1');
    drag = {
      kind,
      key,
      x0: e.clientX,
      y0: e.clientY,
      m0,
      baseMass: shown / m0,
      label: kind === 'word' ? `“${el.textContent?.trim()}”` : kind === 'image' ? 'image' : `column “${el.textContent?.trim()}”`,
      moved: false,
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    showTip(e.clientX, e.clientY);
  }

  function onMove(e: PointerEvent) {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    const k = clamp(0.1, drag.m0 * Math.pow(2, -dy / 80), 12);
    const o = host.overrides;
    if (drag.kind === 'word') o.words.set(drag.key, k);
    else if (drag.kind === 'column') o.columns.set(drag.key, k);
    else {
      const cur = o.images.get(drag.key) ?? {};
      let place = cur.place;
      if (Math.abs(dx) > 40) {
        const col = host.root.querySelector<HTMLElement>('.fmd-column')!.getBoundingClientRect();
        const t = (e.clientX - col.left) / col.width;
        const ltr = getComputedStyle(host.root).direction !== 'rtl';
        place = t < 1 / 3 ? (ltr ? 'start' : 'end') : t > 2 / 3 ? (ltr ? 'end' : 'start') : 'stack';
      }
      o.images.set(drag.key, { ...cur, mass: k, place });
    }
    showTip(e.clientX, e.clientY);
    host.relayout();
    options.onEdit?.(o);
  }

  function onUp() {
    window.removeEventListener('pointermove', onMove);
    suppressClick = !!drag?.moved;
    drag = null;
    tip.style.display = 'none';
    host.relayout();
  }

  function onClick(e: MouseEvent) {
    if (suppressClick) {
      e.preventDefault();
      e.stopPropagation();
      suppressClick = false;
    }
  }

  function onDblClick(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>(SELECTOR);
    if (!el) return;
    e.preventDefault();
    const { kind, key } = identify(el);
    if (kind === 'word') host.overrides.words.delete(key);
    else if (kind === 'column') host.overrides.columns.delete(key);
    else host.overrides.images.delete(key);
    host.relayout();
    options.onEdit?.(host.overrides);
  }

  host.root.addEventListener('pointerdown', onDown);
  host.root.addEventListener('click', onClick, true);
  host.root.addEventListener('dblclick', onDblClick);

  /** Called after every layout: mark edited objects and redraw the field overlay. */
  function afterLayout() {
    const o = host.overrides;
    for (const [key] of o.words) find('word', key)?.classList.add('fmd-edited');
    for (const [key] of o.columns) find('column', key)?.classList.add('fmd-edited');
    for (const [key] of o.images) find('image', key)?.classList.add('fmd-edited');
    if (drag) find(drag.kind, drag.key)?.classList.add('fmd-active');
    if (overlay) drawFields(host.root);
  }

  return {
    afterLayout,
    setOverlay(on: boolean) {
      overlay = on;
      host.relayout();
    },
    destroy() {
      host.root.removeEventListener('pointerdown', onDown);
      host.root.removeEventListener('click', onClick, true);
      host.root.removeEventListener('dblclick', onDblClick);
      window.removeEventListener('pointermove', onMove);
      host.root.classList.remove('fmd-interactive');
      host.root.querySelectorAll('.fmd-field').forEach((c) => c.remove());
      tip.remove();
    },
  };
}

export type GravityEditor = ReturnType<typeof createGravityEditor>;

/** Draw the gravity field of each paragraph behind its text, from the real positions of its words. */
export function drawFields(root: HTMLElement) {
  const paragraphs = new Set<HTMLElement>();
  root.querySelectorAll<HTMLElement>('[data-fmd-word]').forEach((w) => {
    // Any text container: paragraph, table cell, table-card value, card title.
    const p = w.closest<HTMLElement>('p, td, th, dd, .fmd-card-title');
    if (p) paragraphs.add(p);
  });
  for (const p of paragraphs) {
    const box = p.getBoundingClientRect();
    if (box.width === 0) continue;
    const fontSize = parseFloat(getComputedStyle(p).fontSize) || 16;
    const pad = fontSize;
    const bodies: PlacedBody[] = [];
    p.querySelectorAll<HTMLElement>('[data-fmd-word]').forEach((w, i) => {
      for (const r of Array.from(w.getClientRects())) {
        bodies.push({
          text: w.textContent ?? '',
          index: i,
          marks: { strong: false, em: false, code: false, link: false },
          sentenceEnd: false,
          mass: Number(w.dataset.m ?? 1) / w.getClientRects().length,
          parts: { lexical: 1, emphasis: 1, position: 1, repeat: 1 },
          x: r.left - box.left + pad,
          y: r.top - box.top + r.height / 2 + pad,
          width: r.width,
          line: 0,
        });
      }
    });
    if (!bodies.length) continue;
    const W = box.width + pad * 2;
    const H = box.height + pad * 2;
    const step = 4;
    const cols = Math.ceil(W / step);
    const rows = Math.ceil(H / step);
    const field = new Float32Array(cols * rows);
    let max = 0;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const v = potentialAt(c * step, r * step, bodies, fontSize, defaultGravity);
        field[r * cols + c] = v;
        if (v > max) max = v;
      }
    const canvas = document.createElement('canvas');
    canvas.className = 'fmd-field';
    canvas.width = cols;
    canvas.height = rows;
    Object.assign(canvas.style, { position: 'absolute', left: `${-pad}px`, top: `${-pad}px`, width: `${W}px`, height: `${H}px`, zIndex: '-1', pointerEvents: 'none' });
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(cols, rows);
    for (let k = 0; k < field.length; k++) {
      const t = Math.sqrt(field[k] / (max || 1));
      // cream -> amber -> purple, transparent where the field is weak
      img.data[k * 4] = 255 - 130 * t;
      img.data[k * 4 + 1] = 230 - 196 * t;
      img.data[k * 4 + 2] = 160 + 46 * t;
      img.data[k * 4 + 3] = 150 * t;
    }
    ctx.putImageData(img, 0, 0);
    // Origin: centre of mass of the paragraph.
    let mx = 0;
    let my = 0;
    let mt = 0;
    for (const b of bodies) {
      mx += b.mass * (b.x + b.width / 2);
      my += b.mass * b.y;
      mt += b.mass;
    }
    const ox = mx / mt;
    const oy = my / mt;
    const marker = document.createElement('div');
    marker.className = 'fmd-field fmd-origin';
    marker.title = 'paragraph origin (centre of mass)';
    Object.assign(marker.style, { position: 'absolute', left: `${ox - pad - 9}px`, top: `${oy - pad - 9}px` });
    Object.assign(p.style, { position: 'relative', isolation: 'isolate' });
    p.append(canvas, marker);
  }
}
