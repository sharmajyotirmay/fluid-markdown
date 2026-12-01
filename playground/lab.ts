import { Lexer } from 'marked';
import { canvasMeasurer } from '../src/metrics';
import { computeMasses, wordsFromTokens, defaultGravity } from '../src/gravity';
import { classifyArea } from '../src/area';
import { solveTypography, type Typography } from '../src/typography';
import { defaultConfig, mergeConfig } from '../src/config';
import { mediaCandidates, defaultMediaWeights, type MediaCandidate, type MediaWeights } from '../src/rules/mediaGravity';
import { gravityWidths, measureTableColumns, squeezeWidths, chooseTableVariant } from '../src/rules/table';
import { createFluidMarkdown, type FluidMarkdown } from '../src/mount';

const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (id: string) => Number($<HTMLInputElement>(id).value);

const P_SAMPLE =
  'The **layout engine** was designed to read any markdown and decide, with simple physics, where each element belongs. ' +
  'In this photo the engineer is reviewing the first prototype on a small phone screen, where tables turned into cards and images moved above the text. ' +
  'The same rules later ran on a 4K monitor without any change.';

const T_SAMPLE = `| ID | Name | Description | Status | Owner |
|---|---|---|---|---|
| 1 | **Fluid type** | Body size follows container width and a target line length | Done | Asha Rao |
| 2 | **Tables** | Picks natural, squeezed, cards or scroll by computing a cost | In progress | Layout team |
| 3 | **Images** | Side by side, wrapped or stacked depending on the space left for text | Done | Ravi Kumar |`;

$<HTMLTextAreaElement>('ptext').value = localStorage.getItem('fmd.lab.p') ?? P_SAMPLE;
$<HTMLTextAreaElement>('tmd').value = localStorage.getItem('fmd.lab.t') ?? T_SAMPLE;

// ---------------------------------------------------------------- sliders for media weights
let W: MediaWeights = { ...defaultMediaWeights, ...JSON.parse(localStorage.getItem('fmd.lab.w') ?? '{}') };
const MS: [keyof MediaWeights, string, number, number, number][] = [
  ['imageDensity', 'image mass per area', 0, 1, 0.01],
  ['read', 'read (narrow/ragged)', 0, 20, 0.5],
  ['space', 'empty space', 0, 10, 0.1],
  ['jump', 'line-length jump', 0, 20, 0.5],
  ['balance', 'balance (gravity)', 0, 5, 0.05],
  ['height', 'height vs screen', 0, 10, 0.1],
  ['size', 'image too small', 0, 10, 0.1],
  ['comfortableChars', 'comfortable chars', 30, 80, 1],
  ['widthSteps', 'widths tried', 1, 30, 1],
];
function buildSliders() {
  const box = $('msliders');
  box.innerHTML = '';
  for (const [key, label, min, max, step] of MS) {
    const name = document.createElement('span');
    name.textContent = label;
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min, max, step, value: String(W[key]) });
    const val = document.createElement('span');
    val.textContent = String(W[key]);
    input.oninput = () => {
      (W as any)[key] = Number(input.value);
      val.textContent = input.value;
      localStorage.setItem('fmd.lab.w', JSON.stringify(W));
      schedule();
    };
    box.append(name, input, val);
  }
}
buildSliders();
$('mreset').onclick = () => {
  W = { ...defaultMediaWeights };
  localStorage.removeItem('fmd.lab.w');
  buildSliders();
  schedule();
};

const COST_COLORS: Record<string, string> = { read: '#7c3aed', space: '#9ca3af', jump: '#f59e0b', balance: '#0969da', height: '#16a34a', size: '#dc2626' };

// ---------------------------------------------------------------- drawing
function drawCandidate(canvas: HTMLCanvasElement, c: MediaCandidate, typo: Typography, bodies: ReturnType<typeof computeMasses>, scale: number, rtl: boolean) {
  const m = canvasMeasurer(FONT, MONO);
  const M = typo.measure;
  const H = c.totalHeight;
  const pad = 10;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = (M * scale + pad * 2) * dpr;
  canvas.height = (H * scale + pad * 2) * dpr;
  canvas.style.width = `${M * scale + pad * 2}px`;
  canvas.style.height = `${H * scale + pad * 2}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, pad * dpr, pad * dpr);
  ctx.fillStyle = '#fff';
  ctx.fillRect(-pad / scale, -pad / scale, M + (2 * pad) / scale, H + (2 * pad) / scale);
  ctx.strokeStyle = '#d1d9e0';
  ctx.lineWidth = 1 / scale;
  ctx.strokeRect(0, 0, M, H);

  // image
  const imgX = c.imageCenter.x - c.imageWidth / 2;
  const imgY = c.imageCenter.y - c.imageHeight / 2;
  const grad = ctx.createLinearGradient(imgX, imgY, imgX + c.imageWidth, imgY + c.imageHeight);
  grad.addColorStop(0, '#fcd34d');
  grad.addColorStop(1, '#d97706');
  ctx.fillStyle = grad;
  ctx.fillRect(imgX, imgY, c.imageWidth, c.imageHeight);
  ctx.fillStyle = '#fff';
  ctx.font = `${14 / Math.max(scale, 0.35)}px ${FONT}`;
  ctx.textBaseline = 'top';
  ctx.fillText(`image ${Math.round(c.imageWidth)}×${Math.round(c.imageHeight)} · mass ${c.imageMass.toFixed(1)}`, imgX + 6, imgY + 6);

  // words, shaded by mass
  const f = typo.fontSize;
  const space = m.width(' ', f);
  const maxMass = Math.max(...bodies.map((b) => b.mass));
  ctx.textBaseline = 'middle';
  for (const l of c.lines) {
    let x = 0;
    for (const i of l.words) {
      const b = bodies[i];
      const w = m.width(b.text, f, b.marks.code, b.marks.strong);
      const xx = rtl ? l.x + l.width - x - w : l.x + x;
      const t = b.mass / maxMass;
      ctx.fillStyle = `rgba(124,58,237,${0.12 + 0.75 * t})`;
      ctx.fillRect(xx, l.y + typo.lineHeightPx * 0.2, w, typo.lineHeightPx * 0.6);
      if (scale >= 0.6) {
        ctx.fillStyle = t > 0.55 ? '#fff' : '#1f2328';
        ctx.font = `${b.marks.strong ? '700 ' : ''}${f}px ${FONT}`;
        ctx.fillText(b.text, xx, l.y + typo.lineHeightPx / 2);
      }
      x += w + space;
    }
  }

  // column centre and centres of mass
  ctx.setLineDash([6 / scale, 6 / scale]);
  ctx.strokeStyle = '#94a3b8';
  ctx.beginPath();
  ctx.moveTo(M / 2, 0);
  ctx.lineTo(M / 2, H);
  ctx.stroke();
  ctx.setLineDash([]);
  const mark = (p: { x: number; y: number }, color: string, r: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5 / scale;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r / scale, 0, Math.PI * 2);
    ctx.moveTo(p.x - (r + 6) / scale, p.y);
    ctx.lineTo(p.x + (r + 6) / scale, p.y);
    ctx.moveTo(p.x, p.y - (r + 6) / scale);
    ctx.lineTo(p.x, p.y + (r + 6) / scale);
    ctx.stroke();
  };
  mark(c.imageCenter, '#d97706', 6);
  mark(c.textCenter, '#7c3aed', 6);
  mark(c.center, '#0969da', 9);
}

const label = (c: MediaCandidate) => (c.mode === 'stack' ? 'stack (image above)' : `${c.mode} · image ${c.side === 'start' ? 'first' : 'last'}`);

function costBar(c: MediaCandidate) {
  const parts = (['read', 'space', 'jump', 'balance', 'height', 'size'] as const).map((k) => [k, c.cost[k]] as const);
  const total = parts.reduce((s, [, v]) => s + v, 0) || 1;
  return `<div class="stack-bar">${parts.map(([k, v]) => `<span title="${k} ${v.toFixed(2)}" style="width:${(100 * v) / total}%;background:${COST_COLORS[k]}"></span>`).join('')}</div>` +
    parts.map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' · ');
}

function renderMedia() {
  const mw = num('mw');
  const sh = num('sh');
  const aspect = num('aspect');
  const nw = num('nw');
  $('mw-v').textContent = `${mw}px`;
  $('sh-v').textContent = `${sh}px`;
  $('aspect-v').textContent = aspect.toFixed(2);
  $('nw-v').textContent = `${nw}px`;
  localStorage.setItem('fmd.lab.p', $<HTMLTextAreaElement>('ptext').value);
  const rtl = $<HTMLInputElement>('rtl').checked;

  const m = canvasMeasurer(FONT, MONO);
  const area = classifyArea(mw, sh, 16, m.charWidthEm, defaultConfig);
  const typo = solveTypography(area, 16, m.charWidthEm, defaultConfig);
  const tokens = (Lexer.lex($<HTMLTextAreaElement>('ptext').value) as any[]).flatMap((t) => t.tokens ?? []);
  const bodies = computeMasses(wordsFromTokens(tokens), defaultGravity);
  const all = mediaCandidates({
    image: { natural: { w: nw, h: nw / aspect }, alt: $<HTMLInputElement>('alt').value, title: $<HTMLInputElement>('title').checked ? 'caption' : undefined },
    bodies,
    typo,
    screenHeight: sh,
    m,
    minSideImagePx: defaultConfig.images.minSideImagePx,
    minSideTextChars: defaultConfig.images.minSideTextChars,
    maxHeightShare: defaultConfig.images.maxHeightShare,
    gapEm: defaultConfig.images.sideGapEm,
    direction: rtl ? 'rtl' : 'ltr',
    weights: W,
  });
  const best = all[0];
  $('winner').innerHTML = `<b>${label(best)}</b>, image ${Math.round(best.imageWidth)}px, total cost <b>${best.cost.total.toFixed(1)}</b> · column ${Math.round(typo.measure)}px at ${typo.fontSize.toFixed(1)}px font · ${costBar(best)}`;
  drawCandidate($<HTMLCanvasElement>('best'), best, typo, bodies, Math.min(1, 900 / typo.measure), rtl);

  // best candidate per (mode, side)
  const seen = new Map<string, MediaCandidate>();
  for (const c of all) {
    const k = `${c.mode}-${c.side}`;
    if (!seen.has(k) || (c.feasible && !seen.get(k)!.feasible)) seen.set(k, c);
  }
  const box = $('cands');
  box.innerHTML = `<div class="keys" style="grid-column:1/-1">${Object.entries(COST_COLORS).map(([k, c]) => `<span><i style="background:${c}"></i>${k}</span>`).join('')}</div>`;
  [...seen.values()]
    .sort((a, b) => (a.feasible === b.feasible ? a.cost.total - b.cost.total : a.feasible ? -1 : 1))
    .forEach((c) => {
      const div = document.createElement('div');
      div.className = `cand${c === best ? ' win' : ''}${c.feasible ? '' : ' bad'}`;
      div.innerHTML = `<b>${label(c)}</b> · ${Math.round(c.imageWidth)}px · cost <b>${c.feasible ? c.cost.total.toFixed(1) : 'not allowed'}</b><br>${c.feasible ? costBar(c) : c.reason}`;
      const canvas = document.createElement('canvas');
      div.prepend(canvas);
      box.appendChild(div);
      drawCandidate(canvas, c, typo, bodies, 210 / typo.measure, rtl);
    });
}

// ---------------------------------------------------------------- tables
let classicView: FluidMarkdown | null = null;
let gravityView: FluidMarkdown | null = null;

function renderTables() {
  const tw = num('tw');
  const exp = num('texp');
  const hw = num('thw');
  $('tw-v').textContent = `${tw}px`;
  $('texp-v').textContent = exp.toFixed(1);
  $('thw-v').textContent = hw.toFixed(1);
  const md = $<HTMLTextAreaElement>('tmd').value;
  localStorage.setItem('fmd.lab.t', md);

  const token = (Lexer.lex(md) as any[]).find((t) => t.type === 'table');
  if (!token) {
    $('tbars').textContent = 'No table found in the markdown.';
    return;
  }
  const m = canvasMeasurer(FONT, MONO);
  const cfg = mergeConfig(defaultConfig, { gravity: { enabled: true, tables: { exponent: exp, headerWeight: hw, cardTitle: true } } });
  const area = classifyArea(tw, 900, 16, m.charWidthEm, cfg);
  const typo = solveTypography(area, 16, m.charWidthEm, cfg);
  const f = typo.fontSize;
  const header = token.header.map((c: any) => c.tokens);
  const rows = token.rows.map((r: any[]) => r.map((c) => c.tokens));
  const text = (ts: any[]) => wordsFromTokens(ts).map((w) => w.text).join(' ');
  const cells = [header.map(text), ...rows.map((r: any[]) => r.map(text))];
  const cols = measureTableColumns(cells, f, m, f);
  const mass = header.map((h: any[]) => hw * computeMasses(wordsFromTokens(h)).reduce((s, b) => s + b.mass, 0));
  for (const r of rows) r.forEach((ts: any[], j: number) => (mass[j] += computeMasses(wordsFromTokens(ts)).reduce((s, b) => s + b.mass, 0)));
  const avail = typo.measure;
  const classic = squeezeWidths(cols.min, cols.max, avail);
  const grav = gravityWidths(cols.min, cols.max, mass, avail, exp);
  const variant = chooseTableVariant(cols, avail, f, m.charWidthEm, cfg).variant;
  const maxW = Math.max(...cols.max, ...grav);
  const pct = (v: number) => `${(100 * v) / maxW}%`;
  const heaviest = mass.indexOf(Math.max(...mass));
  $('tbars').innerHTML =
    `<div class="keys"><span><i style="background:#d1d5db"></i>min-content</span><span><i style="background:#fde68a"></i>max-content (what it wants)</span><span><i style="background:#0969da"></i>classic width</span><span><i style="background:#d97706"></i>gravity width</span></div>` +
    `<p class="lbl">Available ${Math.round(avail)}px at ${f.toFixed(1)}px font · variant chosen: <b>${variant}</b>${variant !== 'squeezed' ? ' (gravity widths apply to the squeezed variant; cards use the densest short column as title)' : ''} · heaviest column: <b>${cells[0][heaviest]}</b></p>` +
    cells[0]
      .map(
        (name: string, j: number) => `<div class="colbar"><span>${name} · mass ${mass[j].toFixed(1)}</span><div class="track">
          <span style="left:0;width:${pct(cols.max[j])};background:#fde68a"></span>
          <span style="left:0;width:${pct(cols.min[j])};background:#d1d5db"></span>
          <span style="left:0;width:${pct(classic[j])};top:2px;height:5px;background:#0969da"></span>
          <span style="left:0;width:${pct(grav[j])};top:10px;height:5px;background:#d97706"></span></div>
          <span>${Math.round(classic[j])} → <b>${Math.round(grav[j])}</b>px</span></div>`,
      )
      .join('');

  for (const id of ['tclassic', 'tgravity']) $(id).style.width = `${tw}px`;
  if (!classicView) {
    classicView = createFluidMarkdown($('tclassic'), md, { config: { gravity: { enabled: false } } });
    gravityView = createFluidMarkdown($('tgravity'), md, { config: { gravity: { enabled: true } } });
  }
  classicView.update(md);
  gravityView!.setConfig({ gravity: { enabled: true, tables: { exponent: exp, headerWeight: hw, cardTitle: true } } });
  gravityView!.update(md);
}

let frame = 0;
function schedule() {
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderMedia();
      renderTables();
    });
}
document.querySelectorAll('input, textarea').forEach((e) => e.addEventListener('input', schedule));
document.fonts?.ready.then(schedule);
schedule();
