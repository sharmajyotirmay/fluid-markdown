// Airflow demo: drag images into a paragraph; words re-flow around them every frame.
import { Lexer } from 'marked';
import { computeMasses, defaultGravity, wordsFromTokens, type Body } from '../src/gravity';
import { canvasMeasurer } from '../src/metrics';
import { alphaRows, blockedInterval, flowText, halfWidthAt, freeSegments, type Obstacle, type ObstacleShape } from '../src/flow';

const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif';
const MONO = 'ui-monospace, Menlo, monospace';
const m = canvasMeasurer(FONT, MONO);
const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as unknown as T;

const SAMPLE = `Text should behave like air around an obstacle. When you drop an **image** into the middle of a paragraph, every line becomes a band, the image grown by a small *margin* blocks part of that band, and the words fill whatever space is left on the left and on the right. Nothing here uses CSS floats or shape-outside: the free segments of each line come from the geometry of the shape, and the words are placed by the same \`gravity\` line breaker that the rest of the engine uses. Heavy words such as **important names** or numbers like ₹30,000 – ₹60,000 bind to their neighbours, so the breaker avoids splitting them across the gap. Narrow slivers next to the image stay empty, because two words squeezed against an edge read worse than a little white space. Try a circle, a rounded box, or the outline of a transparent picture, change the margin, and drag slowly through the paragraph to watch the flow move around it. When the image sits in the middle, each line is read left part first and then right part, which is how magazines handle a centred picture, and it is also where this kind of layout starts to feel harder to read on narrow screens.`;

// ---------- images ----------

function photo(): string {
  const c = document.createElement('canvas');
  c.width = 400;
  c.height = 300;
  const g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, 300);
  sky.addColorStop(0, '#7fb2e5');
  sky.addColorStop(1, '#f3d9b1');
  g.fillStyle = sky;
  g.fillRect(0, 0, 400, 300);
  g.fillStyle = '#f7e27e';
  g.beginPath();
  g.arc(300, 80, 34, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#3b6e4f';
  g.beginPath();
  g.moveTo(0, 300);
  g.lineTo(0, 210);
  g.lineTo(110, 120);
  g.lineTo(190, 200);
  g.lineTo(260, 150);
  g.lineTo(400, 230);
  g.lineTo(400, 300);
  g.fill();
  return c.toDataURL();
}

/** A blob with a transparent background, so its outline can steer the text. */
function blob(): string {
  const c = document.createElement('canvas');
  c.width = 400;
  c.height = 400;
  const g = c.getContext('2d')!;
  g.translate(200, 200);
  const grad = g.createRadialGradient(-40, -40, 20, 0, 0, 200);
  grad.addColorStop(0, '#c08bf5');
  grad.addColorStop(1, '#6a3fb5');
  g.fillStyle = grad;
  g.beginPath();
  for (let k = 0; k <= 200; k++) {
    const a = (k / 200) * Math.PI * 2;
    const r = 150 + 32 * Math.sin(3 * a) + 18 * Math.cos(5 * a + 1);
    const x = r * Math.cos(a);
    const y = r * Math.sin(a) * 0.92;
    if (k === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.fill();
  return c.toDataURL();
}

interface Item {
  el: HTMLDivElement;
  img: HTMLImageElement;
  /** Centre position as a fraction of the stage, so resizing the stage keeps it in place. */
  fx: number;
  y: number;
  aspect: number;
  rows: ([number, number] | null)[] | null;
  src: string;
}

const stage = $<HTMLDivElement>('stage');
const wordsEl = $<HTMLDivElement>('words');
const overlay = $<HTMLCanvasElement>('overlay');
const items: Item[] = [];

async function loadRows(src: string): Promise<{ rows: ([number, number] | null)[]; aspect: number }> {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = 200;
  const h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  let rows: ([number, number] | null)[];
  try {
    rows = alphaRows(g.getImageData(0, 0, w, h).data, w, h);
  } catch {
    rows = Array.from({ length: h }, () => [0, 1] as [number, number]); // cross-origin: treat as a box
  }
  return { rows, aspect: img.naturalWidth / img.naturalHeight };
}

async function addItem(src: string, fx: number, y: number) {
  const el = document.createElement('div');
  el.className = 'obstacle';
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  el.appendChild(img);
  stage.appendChild(el);
  const { rows, aspect } = await loadRows(src);
  const item: Item = { el, img, fx, y, aspect, rows, src };
  items.push(item);
  makeDraggable(item);
  schedule();
  return item;
}

function makeDraggable(it: Item) {
  it.el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    it.el.setPointerCapture(e.pointerId);
    it.el.classList.add('dragging');
    const box = stage.getBoundingClientRect();
    const o = obstacleOf(it);
    const dx = e.clientX - box.left - (o.x + o.w / 2);
    const dy = e.clientY - box.top - o.y;
    const move = (ev: PointerEvent) => {
      const b = stage.getBoundingClientRect();
      it.fx = (ev.clientX - b.left - dx) / b.width;
      it.y = Math.max(0, ev.clientY - b.top - dy);
      schedule();
    };
    const up = () => {
      it.el.classList.remove('dragging');
      it.el.removeEventListener('pointermove', move);
      schedule();
    };
    it.el.addEventListener('pointermove', move);
    it.el.addEventListener('pointerup', up, { once: true });
  });
}

// ---------- state ----------

const text = $<HTMLTextAreaElement>('text');
text.value = SAMPLE;
const num = (id: string) => Number($(id).value);
const val = (id: string) => $<HTMLSelectElement>(id).value;
let bodies: Body[] = [];
let html: string[] = [];
let tokensKey = '';

function prepare() {
  if (tokensKey === text.value) return;
  tokensKey = text.value;
  const tokens = Lexer.lexInline(text.value.replace(/\s+/g, ' ').trim());
  bodies = computeMasses(wordsFromTokens(tokens), defaultGravity);
  html = bodies.map((b) => {
    let s = esc(b.text);
    if (b.marks.code) s = `<code>${s.replace(/`/g, '')}</code>`;
    if (b.marks.strong) s = `<b>${s}</b>`;
    if (b.marks.em) s = `<i>${s}</i>`;
    if (b.href) s = `<a href="${esc(b.href)}">${s}</a>`;
    return s;
  });
  wordsEl.innerHTML = html.map((h, i) => `<span class="w" data-i="${i}">${h}</span>`).join('');
}
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function obstacleOf(it: Item): Obstacle {
  const W = num('width');
  const size = num('size');
  const shape = val('shape') as ObstacleShape;
  const w = size;
  const h = size / it.aspect;
  return { shape, x: it.fx * W - w / 2, y: it.y, w, h, radius: Math.min(w, h) * 0.18, rows: it.rows ?? undefined };
}

// ---------- layout ----------

let frame = 0;
let laidOut = false; // no glide on the very first layout
function schedule() {
  if (!frame) frame = requestAnimationFrame(() => {
    frame = 0;
    layout();
  });
}

function layout() {
  prepare();
  const W = num('width');
  const f = num('font');
  const lh = f * 1.6;
  const margin = num('margin');
  const minSeg = num('minseg') * m.charWidthEm * f;
  const shape = val('shape') as ObstacleShape;
  stage.classList.toggle('smooth', $('smooth').checked && laidOut);
  stage.style.width = `${W}px`;
  stage.style.fontSize = `${f}px`;
  stage.style.lineHeight = `${lh}px`;
  for (const id of ['width', 'font', 'size', 'margin']) $(`${id}-v`).textContent = `${num(id)}px`;
  $('minseg-v').textContent = `${num('minseg')} ch`;

  const obstacles = items.map(obstacleOf);
  const widths = bodies.map((b) => m.width(b.text, f, b.marks.code, b.marks.strong));
  const space = m.width(' ', f);
  const lay = flowText(bodies, widths, {
    width: W,
    lineHeight: lh,
    space,
    obstacles,
    margin,
    minSegment: minSeg,
    mode: val('mode') as 'greedy' | 'gravity',
    align: val('align') as 'start' | 'justify' | 'hug',
  });

  // Words: move each span to its place (CSS transition makes them glide).
  const spans = wordsEl.children as HTMLCollectionOf<HTMLElement>;
  const placed = new Set<number>();
  for (const p of lay.words) {
    const s = spans[p.index];
    if (!s) continue;
    s.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    s.style.opacity = '1';
    placed.add(p.index);
  }
  for (let i = 0; i < spans.length; i++) if (!placed.has(i)) spans[i].style.opacity = '0';

  // Images.
  items.forEach((it, k) => {
    const o = obstacles[k];
    Object.assign(it.el.style, { left: `${o.x}px`, top: `${o.y}px`, width: `${o.w}px`, height: `${o.h}px` });
    it.img.style.objectFit = 'cover';
    it.img.style.borderRadius = shape === 'ellipse' ? '50%' : shape === 'rounded' ? `${o.radius}px` : '0';
  });
  const H = Math.max(lay.height, ...obstacles.map((o) => o.y + o.h)) + 4;
  stage.style.height = `${H}px`;
  drawMath(W, H, lh, obstacles, margin, minSeg, lay.used.map((k) => lay.segments[k]).filter(Boolean));

  $('stats').textContent =
    `${bodies.length} words · ${lay.lines} lines · ${lay.used.length} segments used\n` +
    `cost ${lay.cost.total.toFixed(1)} = ragged ${lay.cost.ragged.toFixed(1)} + bonds ${lay.cost.bonds.toFixed(1)} + widow ${lay.cost.widow.toFixed(1)} + segments ${lay.cost.segments.toFixed(1)}\n` +
    `layout ${lay.ms.toFixed(2)} ms per frame (${val('mode')})`;
  laidOut = true;
}

function drawMath(W: number, H: number, lh: number, obstacles: Obstacle[], margin: number, minSeg: number, used: { x: number; y: number; width: number }[]) {
  const dpr = window.devicePixelRatio || 1;
  overlay.width = Math.ceil(W * dpr);
  overlay.height = Math.ceil(H * dpr);
  overlay.style.width = `${W}px`;
  overlay.style.height = `${H}px`;
  const g = overlay.getContext('2d')!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!$('math').checked) return;
  const lines = Math.ceil(H / lh);
  for (let line = 0; line < lines; line++) {
    const y = line * lh;
    // blocked intervals (red), slivers too narrow to use (amber), used segments (green)
    for (const o of obstacles) {
      const b = blockedInterval(o, margin, y, y + lh);
      if (b) {
        g.fillStyle = 'rgba(207, 34, 46, 0.10)';
        g.fillRect(b[0], y + 1, b[1] - b[0], lh - 2);
      }
    }
    for (const s of freeSegments(line, y, lh, W, obstacles, margin, 0)) {
      if (s.width < minSeg) {
        g.fillStyle = 'rgba(191, 135, 0, 0.18)';
        g.fillRect(s.x, y + 1, s.width, lh - 2);
      }
    }
  }
  g.fillStyle = 'rgba(26, 127, 55, 0.07)';
  g.strokeStyle = 'rgba(26, 127, 55, 0.35)';
  for (const s of used) {
    g.fillRect(s.x, s.y + 1, s.width, lh - 2);
    g.strokeRect(s.x + 0.5, s.y + 1.5, s.width - 1, lh - 3);
  }
  // the shape grown by the margin (the "streamline" the text follows)
  g.strokeStyle = 'rgba(130, 80, 223, 0.8)';
  g.setLineDash([4, 3]);
  for (const o of obstacles) {
    const left: [number, number][] = [];
    const right: [number, number][] = [];
    for (let y = o.y - margin; y <= o.y + o.h + margin; y += 2) {
      const b = o.shape === 'alpha' ? blockedInterval(o, margin, y, y + 1) : (() => {
        const hw = halfWidthAt(o, y - (o.y + o.h / 2), margin);
        return hw < 0 ? null : ([o.x + o.w / 2 - hw, o.x + o.w / 2 + hw] as [number, number]);
      })();
      if (b) {
        left.push([b[0], y]);
        right.push([b[1], y]);
      }
    }
    if (!left.length) continue;
    g.beginPath();
    left.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    right.reverse().forEach(([x, y]) => g.lineTo(x, y));
    g.closePath();
    g.stroke();
  }
  g.setLineDash([]);
}

// ---------- wiring ----------

const PHOTO = photo();
const BLOB = blob();
for (const id of ['width', 'font', 'size', 'margin', 'minseg', 'shape', 'mode', 'align', 'math', 'smooth']) $(id).addEventListener('input', schedule);
text.addEventListener('input', schedule);
$('shape').addEventListener('change', async () => {
  // The outline mode is most fun with the transparent blob; boxes and circles with the photo.
  const want = val('shape') === 'alpha' ? BLOB : PHOTO;
  const first = items[0];
  if (first && first.src !== want && (first.src === BLOB || first.src === PHOTO)) {
    const { rows, aspect } = await loadRows(want);
    Object.assign(first, { src: want, rows, aspect });
    first.img.src = want;
  }
  schedule();
});
$('second').addEventListener('change', async () => {
  if ($('second').checked && items.length < 2) await addItem(val('shape') === 'alpha' ? BLOB : PHOTO, 0.8, 260);
  else if (!$('second').checked && items.length > 1) {
    items.pop()!.el.remove();
    schedule();
  }
});
$('file').addEventListener('change', () => {
  const file = $('file').files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    const src = String(reader.result);
    const { rows, aspect } = await loadRows(src);
    const first = items[0];
    Object.assign(first, { src, rows, aspect });
    first.img.src = src;
    schedule();
  };
  reader.readAsDataURL(file);
});
window.addEventListener('resize', schedule);
document.fonts?.ready.then(schedule);

addItem(BLOB, 0.5, 70);
// Expose for automated checks.
(window as any).__flow = { items, schedule, layout };
