import { Lexer } from 'marked';
import { canvasMeasurer } from '../src/metrics';
import { computeMasses, defaultGravity, layoutParagraph, potentialAt, wordsFromTokens, type GravityConfig, type GravityLayout, type PlacedBody } from '../src/gravity';

const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const LINE_HEIGHT = 1.6;
const PAD = 24; // canvas padding so the field is visible around the text

const SAMPLE =
  'Markdown from a **language model** often arrives as one dense paragraph. In this model every word is a *planet*: ' +
  'its mass comes from what it is, how the author marked it, and where it sits in the reading order. ' +
  'Heavy words such as `clamp()`, **Knuth-Plass** or New Delhi bend the space around them, and the centre of mass becomes the origin of the paragraph. ' +
  'Line breaks then avoid cutting the strongest bonds between neighbouring words.';

const SLIDERS: [keyof GravityConfig, string, number, number, number][] = [
  ['stopWordMass', 'stop word mass', 0, 1, 0.05],
  ['lengthGain', 'length gain / char', 0, 0.5, 0.01],
  ['maxLexical', 'max lexical', 1, 5, 0.1],
  ['properNoun', 'proper noun ×', 1, 3, 0.1],
  ['number', 'number ×', 1, 3, 0.1],
  ['repeatGain', 'repeat gain', 0, 1, 0.05],
  ['strong', 'bold ×', 1, 4, 0.1],
  ['em', 'italic ×', 1, 4, 0.1],
  ['code', 'code ×', 1, 4, 0.1],
  ['link', 'link ×', 1, 4, 0.1],
  ['primacy', 'primacy α', 0, 2, 0.05],
  ['primacyTau', 'primacy τ (words)', 1, 60, 1],
  ['sentenceStart', 'sentence start ×', 1, 3, 0.05],
  ['directionBias', 'direction bias', 0, 3, 0.05],
  ['softeningEm', 'softening ε (em)', 0.3, 4, 0.1],
  ['raggedWeight', 'ragged weight', 0, 1000, 10],
  ['bondWeight', 'bond weight', 0, 200, 1],
  ['widowWeight', 'widow weight', 0, 200, 1],
  ['linePenalty', 'cost per line', 0, 100, 1],
];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const text = $<HTMLTextAreaElement>('text');
text.value = localStorage.getItem('fmd.gravity.text') ?? SAMPLE;

let g: GravityConfig = { ...defaultGravity, ...JSON.parse(localStorage.getItem('fmd.gravity.cfg') ?? '{}') };

function buildSliders() {
  const box = $('sliders');
  box.innerHTML = '';
  for (const [key, label, min, max, step] of SLIDERS) {
    const name = document.createElement('span');
    name.textContent = label;
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min, max, step, value: String(g[key]) });
    const val = document.createElement('span');
    val.textContent = String(g[key]);
    input.oninput = () => {
      (g as any)[key] = Number(input.value);
      val.textContent = input.value;
      localStorage.setItem('fmd.gravity.cfg', JSON.stringify(g));
      schedule();
    };
    box.append(name, input, val);
  }
}
buildSliders();
$('reset').onclick = () => {
  g = { ...defaultGravity };
  localStorage.removeItem('fmd.gravity.cfg');
  buildSliders();
  schedule();
};

// Colour map: cream -> yellow -> orange -> red -> purple
const STOPS = [
  [255, 253, 245],
  [253, 230, 138],
  [245, 158, 11],
  [220, 38, 38],
  [126, 34, 206],
];
function color(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(t));
  const f = t - i;
  const a = STOPS[i];
  const b = STOPS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Split word bodies into character bodies (same total mass) for the "each character" view. */
function toChars(bodies: PlacedBody[], fontSize: number, measure: (s: string, mono: boolean, bold: boolean) => number): PlacedBody[] {
  const out: PlacedBody[] = [];
  for (const b of bodies) {
    let x = b.x;
    const chars = [...b.text];
    for (const ch of chars) {
      const w = measure(ch, b.marks.code, b.marks.strong);
      out.push({ ...b, text: ch, x, width: w, mass: b.mass / chars.length });
      x += w;
    }
  }
  void fontSize;
  return out;
}

function draw(canvas: HTMLCanvasElement, lay: GravityLayout, fontSize: number, fieldBodies: PlacedBody[], maxP: number, opts: { contours: boolean; labels: boolean }) {
  const W = lay.width + PAD * 2;
  const H = lay.height + PAD * 2;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Heat map of the potential field.
  const step = 3;
  const cols = Math.ceil(W / step);
  const rows = Math.ceil(H / step);
  const levels = new Uint8Array(cols * rows);
  const img = ctx.createImageData(cols, rows);
  const field = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) field[r * cols + c] = potentialAt(c * step - PAD, r * step - PAD, fieldBodies, fontSize, g);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = field[r * cols + c] / maxP;
      const [R, G, B] = color(Math.sqrt(p));
      const k = (r * cols + c) * 4;
      img.data[k] = R;
      img.data[k + 1] = G;
      img.data[k + 2] = B;
      img.data[k + 3] = 255;
      levels[r * cols + c] = Math.min(9, Math.floor(Math.sqrt(p) * 10));
    }
  }
  const off = new OffscreenCanvas(cols, rows);
  off.getContext('2d')!.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(off, 0, 0, cols * step, rows * step);

  if (opts.contours) {
    ctx.fillStyle = 'rgba(60,20,80,0.35)';
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const l = levels[r * cols + c];
        if (l !== levels[r * cols + c + 1] || l !== levels[(r + 1) * cols + c]) ctx.fillRect(c * step + 1, r * step + 1, 1.2, 1.2);
      }
    }
  }

  // Words.
  ctx.textBaseline = 'middle';
  const maxMass = Math.max(...lay.bodies.map((b) => b.mass));
  for (const b of lay.bodies) {
    ctx.font = `${b.marks.strong ? '700 ' : ''}${b.marks.em ? 'italic ' : ''}${fontSize}px ${b.marks.code ? MONO : FONT}`;
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.strokeText(b.text, b.x + PAD, b.y + PAD);
    ctx.fillStyle = b.marks.link ? '#0550ae' : '#111';
    ctx.fillText(b.text, b.x + PAD, b.y + PAD);
    if (opts.labels && b.mass / maxMass > 0.35) {
      ctx.font = `10px ${FONT}`;
      ctx.fillStyle = '#5b21b6';
      ctx.fillText(b.mass.toFixed(1), b.x + PAD, b.y + PAD - fontSize * 0.75);
    }
  }

  // Anchor word.
  const a = lay.bodies.find((b) => b.index === lay.anchor);
  if (a) {
    ctx.strokeStyle = '#0969da';
    ctx.lineWidth = 2;
    ctx.strokeRect(a.x + PAD - 3, a.y + PAD - lay.lineHeightPx / 2 + 2, a.width + 6, lay.lineHeightPx - 4);
  }
  // Origin (centre of mass).
  const ox = lay.origin.x + PAD;
  const oy = lay.origin.y + PAD;
  ctx.strokeStyle = '#0969da';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ox, oy, 9, 0, Math.PI * 2);
  ctx.moveTo(ox - 14, oy);
  ctx.lineTo(ox + 14, oy);
  ctx.moveTo(ox, oy - 14);
  ctx.lineTo(ox, oy + 14);
  ctx.stroke();

  // Line-end markers: where breaks cut a bond, show the bond strength.
  ctx.font = `10px ${FONT}`;
  ctx.fillStyle = '#0969da';
  lay.lines.forEach((line, li) => {
    if (li === lay.lines.length - 1) return;
    const last = lay.bodies.find((b) => b.index === line[line.length - 1])!;
    ctx.fillText('↵', lay.width + PAD + 4, last.y + PAD);
  });
}

let frame = 0;
function schedule() {
  if (!frame) frame = requestAnimationFrame(render);
}

function render() {
  frame = 0;
  localStorage.setItem('fmd.gravity.text', text.value);
  const width = Number($<HTMLInputElement>('width').value);
  const fontSize = Number($<HTMLInputElement>('font').value);
  $('width-v').textContent = `${width}px`;
  $('font-v').textContent = `${fontSize}px`;
  g.direction = $<HTMLSelectElement>('dir').value as 'ltr' | 'rtl';
  g.falloff = $<HTMLSelectElement>('falloff').value as 'inverse' | 'inverseSquare';
  const gran = $<HTMLSelectElement>('gran').value;
  const opts = { contours: $<HTMLInputElement>('contours').checked, labels: $<HTMLInputElement>('labels').checked };

  const m = canvasMeasurer(FONT, MONO);
  const tokens = (Lexer.lex(text.value.trim()) as any[]).flatMap((t) => t.tokens ?? []);
  const bodies = computeMasses(wordsFromTokens(tokens), g);
  if (bodies.length === 0) return;

  const greedy = layoutParagraph(bodies, width, fontSize, LINE_HEIGHT, m, g, 'greedy');
  const gravity = layoutParagraph(bodies, width, fontSize, LINE_HEIGHT, m, g, 'gravity');
  const fieldOf = (lay: GravityLayout) => (gran === 'char' ? toChars(lay.bodies, fontSize, (s, mono, bold) => m.width(s, fontSize, mono, bold)) : lay.bodies);

  // Shared colour scale: the highest potential at any word centre in either layout.
  const peak = (lay: GravityLayout, fb: PlacedBody[]) => {
    let mx = 0;
    for (let y = 0; y <= lay.height; y += 6) for (let x = 0; x <= lay.width; x += 6) mx = Math.max(mx, potentialAt(x, y, fb, fontSize, g));
    return mx;
  };
  const fg = fieldOf(greedy);
  const fv = fieldOf(gravity);
  const maxP = Math.max(peak(greedy, fg), peak(gravity, fv));
  draw($<HTMLCanvasElement>('c-greedy'), greedy, fontSize, fg, maxP, opts);
  draw($<HTMLCanvasElement>('c-gravity'), gravity, fontSize, fv, maxP, opts);

  const costHTML = (lay: GravityLayout) => {
    const c = lay.cost;
    return `lines <b>${lay.lines.length}</b> · total cost <b>${(c.ragged + c.bonds + c.widow + c.lines).toFixed(1)}</b> = ragged ${c.ragged.toFixed(1)} + bonds cut ${c.bonds.toFixed(1)} + widow ${c.widow.toFixed(1)} + lines ${c.lines.toFixed(0)} · anchor “${bodies[lay.anchor].text}”`;
  };
  $('cost-greedy').innerHTML = costHTML(greedy);
  $('cost-gravity').innerHTML = costHTML(gravity);

  const top = [...bodies].sort((a, b) => b.mass - a.mass).slice(0, 15);
  const maxMass = top[0]?.mass ?? 1;
  $('table').innerHTML =
    '<table><tr><th>word</th><th>mass</th><th></th><th>lexical</th><th>emphasis</th><th>position</th><th>repeat</th><th>#</th></tr>' +
    top
      .map(
        (b) =>
          `<tr><td>${b.text.replace(/</g, '&lt;')}</td><td><b>${b.mass.toFixed(2)}</b></td><td><span class="bar-cell" style="width:${(80 * b.mass) / maxMass}px"></span></td>` +
          `<td>${b.parts.lexical.toFixed(2)}</td><td>${b.parts.emphasis.toFixed(2)}</td><td>${b.parts.position.toFixed(2)}</td><td>${b.parts.repeat.toFixed(2)}</td><td>${b.index}</td></tr>`,
      )
      .join('') +
    '</table>';
}

for (const id of ['text', 'width', 'font', 'gran', 'dir', 'falloff', 'contours', 'labels']) $(id).addEventListener('input', schedule);
document.fonts?.ready.then(schedule);
render();
