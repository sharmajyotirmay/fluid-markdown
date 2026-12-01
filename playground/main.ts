import { createFluidMarkdown, defaultConfig, mergeConfig, type LayoutInfo } from '../src/index';
import { SAMPLE } from './sample';
import AI_SAMPLE from '../fixtures/ai-answer-html-images.md?raw';
import PLAIN_SAMPLE from '../fixtures/ai-answer-plain-text.md?raw';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const frame = $('frame');
const mdInput = $<HTMLTextAreaElement>('md');
const cfgInput = $<HTMLTextAreaElement>('cfg');
const wInput = $<HTMLInputElement>('w');
const hInput = $<HTMLInputElement>('h');

const PRESETS: [string, number, number][] = [
  ['Watch', 240, 300],
  ['Phone', 375, 740],
  ['Phone landscape', 740, 340],
  ['Chat panel', 420, 640],
  ['Tablet', 768, 1000],
  ['Laptop', 1280, 760],
  ['Desktop', 1920, 1000],
];

const store = {
  get md() { return localStorage.getItem('fmd.md') ?? SAMPLE; },
  set md(v: string) { localStorage.setItem('fmd.md', v); },
  get cfg() { return localStorage.getItem('fmd.cfg') ?? '{}'; },
  set cfg(v: string) { localStorage.setItem('fmd.cfg', v); },
};

mdInput.value = store.md;
cfgInput.value = store.cfg === '{}' ? JSON.stringify(defaultConfig, null, 2) : store.cfg;

let config = {};
try { config = JSON.parse(store.cfg); } catch { /* ignore */ }

function setFrame(w: number, h: number) {
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
}
setFrame(Number(localStorage.getItem('fmd.w') ?? 768), Number(localStorage.getItem('fmd.h') ?? 900));

const fmd = createFluidMarkdown(frame, mdInput.value, { config, onLayout: showInfo });

// ---- stats + decisions ----
function showInfo(info: LayoutInfo) {
  const { area, typography: t } = info;
  const chip = (k: string, v: string) => `<span>${k}: <b>${v}</b></span>`;
  $('stats').innerHTML = [
    chip('area', `${area.areaClass}${area.short ? ' + short' : ''}`),
    chip('container', `${Math.round(area.width)}×${Math.round(area.height)}px (height from ${info.heightSource})`),
    chip('chars at root size', area.charsAtRoot.toFixed(0)),
    chip('body', `${t.fontSize.toFixed(2)}px`),
    chip('decided by', t.decidedBy),
    chip('line height', t.lineHeight.toFixed(3)),
    chip('column', `${Math.round(t.measure)}px`),
    chip('chars/line', t.charsPerLine.toFixed(1)),
    chip('heading ratio', t.headingRatio.toFixed(3)),
    chip('lines/screen', t.visibleLines.toFixed(1)),
    chip('pressure', info.pressure.toFixed(2)),
  ].join('');
  const rows = info.decisions.map((d) => `<tr><td>${d.path}</td><td>${d.block}</td><td><b>${d.decision}</b></td><td>${d.reason}</td></tr>`).join('');
  $('log').innerHTML = `<table><tr><th>#</th><th>block</th><th>decision</th><th>why</th></tr>${rows}</table>`;
  const r = frame.getBoundingClientRect();
  if (document.activeElement !== wInput) wInput.value = String(Math.round(r.width));
  if (document.activeElement !== hInput) hInput.value = String(Math.round(r.height));
  localStorage.setItem('fmd.w', String(Math.round(r.width)));
  localStorage.setItem('fmd.h', String(Math.round(r.height)));
}

// ---- presets ----
for (const [name, w, h] of PRESETS) {
  const b = document.createElement('button');
  b.textContent = `${name} ${w}×${h}`;
  b.onclick = () => setFrame(w, h);
  $('presets').appendChild(b);
}
wInput.onchange = hInput.onchange = () => setFrame(Number(wInput.value), Number(hInput.value));

// ---- editors ----
let typing = 0;
mdInput.addEventListener('input', () => {
  clearTimeout(typing);
  typing = window.setTimeout(() => {
    store.md = mdInput.value;
    fmd.update(mdInput.value);
  }, 150);
});
$('reset-md').onclick = () => {
  mdInput.value = SAMPLE;
  store.md = SAMPLE;
  fmd.update(SAMPLE);
};
$('apply-cfg').onclick = () => {
  try {
    const parsed = JSON.parse(cfgInput.value);
    $('cfg-error').textContent = '';
    store.cfg = cfgInput.value;
    // Start from defaults each time so removed keys go back to default.
    fmd.setConfig(mergeConfig(defaultConfig, parsed));
  } catch (e) {
    $('cfg-error').textContent = String((e as Error).message);
  }
};
$('reset-cfg').onclick = () => {
  cfgInput.value = JSON.stringify(defaultConfig, null, 2);
  store.cfg = '{}';
  fmd.setConfig(defaultConfig);
};

// ---- tabs ----
document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
    mdInput.hidden = btn.dataset.tab !== 'md';
    $('cfg-pane').hidden = btn.dataset.tab !== 'cfg';
    $('log').hidden = btn.dataset.tab !== 'log';
  };
});
$('toggle-side').onclick = (e) => {
  const side = $('side');
  side.classList.toggle('hidden');
  (e.target as HTMLButtonElement).textContent = side.classList.contains('hidden') ? 'Show editor' : 'Hide editor';
};

// ---- streaming simulation ----
let streamTimer = 0;
$('stream').onclick = () => {
  clearInterval(streamTimer);
  const full = mdInput.value;
  let i = 0;
  streamTimer = window.setInterval(() => {
    i = Math.min(full.length, i + 12 + Math.floor(Math.random() * 20));
    fmd.update(full.slice(0, i));
    if (i >= full.length) clearInterval(streamTimer);
  }, 40);
};

// ---- gravity toggle ----
const gravityBox = $<HTMLInputElement>('gravity');
gravityBox.checked = localStorage.getItem('fmd.gravity.on') === '1';
if (gravityBox.checked) fmd.setConfig({ gravity: { enabled: true } });
gravityBox.onchange = () => {
  localStorage.setItem('fmd.gravity.on', gravityBox.checked ? '1' : '0');
  fmd.setConfig({ gravity: { enabled: gravityBox.checked } });
};

// ---- composition toggles ----
const composeBox = $<HTMLInputElement>('compose');
composeBox.checked = localStorage.getItem('fmd.compose.on') === '1';
if (composeBox.checked) fmd.setConfig({ compose: { enabled: true } });
composeBox.onchange = () => {
  localStorage.setItem('fmd.compose.on', composeBox.checked ? '1' : '0');
  fmd.setConfig({ compose: { enabled: composeBox.checked } });
};
const overlayBox = $<HTMLInputElement>('overlay');
overlayBox.checked = localStorage.getItem('fmd.overlay.on') === '1';
frame.classList.toggle('fmd-debug', overlayBox.checked);
overlayBox.onchange = () => {
  localStorage.setItem('fmd.overlay.on', overlayBox.checked ? '1' : '0');
  frame.classList.toggle('fmd-debug', overlayBox.checked);
};

// ---- drag editing ----
const dragBox = $<HTMLInputElement>('drag');
const fieldBox = $<HTMLInputElement>('field');
dragBox.checked = localStorage.getItem('fmd.drag.on') === '1';
fieldBox.checked = localStorage.getItem('fmd.field.on') === '1';
function applyDrag() {
  localStorage.setItem('fmd.drag.on', dragBox.checked ? '1' : '0');
  localStorage.setItem('fmd.field.on', fieldBox.checked ? '1' : '0');
  if (dragBox.checked && !gravityBox.checked) {
    // Words only exist as objects in gravity paragraphs.
    gravityBox.checked = true;
    gravityBox.onchange?.(new Event('change'));
  }
  fmd.setInteractive(dragBox.checked, { overlay: fieldBox.checked });
}
dragBox.onchange = applyDrag;
fieldBox.onchange = () => {
  if (fieldBox.checked) dragBox.checked = true;
  applyDrag();
};
$('reset-drags').onclick = () => fmd.resetEdits();
if (dragBox.checked) applyDrag();

// ---- AI answer fixture (images as HTML <img> tags) ----
$('load-plain').onclick = () => {
  mdInput.value = PLAIN_SAMPLE;
  store.md = PLAIN_SAMPLE;
  fmd.update(PLAIN_SAMPLE);
};
$('load-ai').onclick = () => {
  mdInput.value = AI_SAMPLE;
  store.md = AI_SAMPLE;
  fmd.update(AI_SAMPLE);
};
