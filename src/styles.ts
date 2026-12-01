// Base CSS. Sizes come from the solver as inline styles / CSS variables; this file only sets look and feel.
// Override any of it with your own CSS targeting the .fmd-* classes.
export const BASE_CSS = `
.fmd-root { font-family: var(--fmd-font); font-size: var(--fmd-f); line-height: var(--fmd-lh); color: var(--fmd-color, #1f2328); overflow-wrap: break-word; }
.fmd-root *, .fmd-root *::before, .fmd-root *::after { box-sizing: border-box; }
.fmd-column { margin-inline: auto; }
.fmd-p { margin-top: 0; text-wrap: pretty; }
.fmd-gravity .fmd-line { display: block; }
.fmd-h { line-height: 1.2; font-weight: 700; text-wrap: balance; }
.fmd-h5, .fmd-h6 { font-weight: 700; }
.fmd-h6 { color: var(--fmd-muted, #59636e); }
.fmd-link { color: var(--fmd-link, #0969da); overflow-wrap: anywhere; }
.fmd-code-inline { font-family: var(--fmd-mono); font-size: 0.9em; background: var(--fmd-code-bg, #f2f4f6); padding: 0.1em 0.3em; border-radius: 4px; }
.fmd-hr { border: 0; border-top: 1px solid var(--fmd-border, #d1d9e0); }
.fmd-quote { margin: 0; border-left: 3px solid var(--fmd-border, #d1d9e0); color: var(--fmd-muted, #59636e); }
.fmd-list { margin-top: 0; }
.fmd-li + .fmd-li { margin-top: 0.25em; }
.fmd-task { list-style: none; }
.fmd-task > input { margin: 0 0.5em 0 -1.4em; vertical-align: middle; }
.fmd-task > .fmd-p:first-of-type { display: inline; }
.fmd-task > .fmd-p.fmd-gravity:first-of-type { display: inline-block; vertical-align: top; max-width: calc(100% - 1.4em); }
.fmd-list-flat > .fmd-li::before { content: "– "; color: var(--fmd-muted, #59636e); }
.fmd-code-wrap { position: relative; }
.fmd-code { font-family: var(--fmd-mono); line-height: 1.5; background: var(--fmd-code-bg, #f2f4f6); padding: 0.75em 1em; border-radius: 6px; margin: 0; }
.fmd-collapsed { overflow-y: hidden; -webkit-mask-image: linear-gradient(to bottom, #000 80%, transparent); mask-image: linear-gradient(to bottom, #000 80%, transparent); }
.fmd-toggle { font: inherit; font-size: 0.85em; margin-top: 0.4em; padding: 0.3em 0.8em; min-height: 24px; border: 1px solid var(--fmd-border, #d1d9e0); background: #fff; border-radius: 6px; cursor: pointer; }
.fmd-figure { margin-left: 0; margin-right: 0; }
.fmd-img { display: block; max-width: 100%; height: auto; border-radius: 4px; }
.fmd-img-inline { max-width: 100%; height: auto; vertical-align: middle; }
.fmd-badge { display: inline-block; font-size: 0.8em; font-weight: 600; padding: 0.15em 0.6em; border-radius: 999px; background: var(--fmd-badge-bg, #ddf4ff); color: var(--fmd-badge-fg, #0550ae); }
.fmd-media-img .fmd-img { object-fit: cover; }
.fmd-caption { font-size: 0.85em; color: var(--fmd-muted, #59636e); margin-top: 0.4em; }
.fmd-media-img .fmd-img { max-width: 100%; }
.fmd-gallery-row .fmd-img, .fmd-gallery-row a { display: block; }
.fmd-pcard { border: 1px solid var(--fmd-border, #d0d7de); border-radius: 10px; background: var(--fmd-card-bg, transparent); min-width: 0; }
.fmd-card-title { font-weight: 650; line-height: 1.3; }
.fmd-card-meta { display: flex; flex-wrap: wrap; gap: 4px 6px; align-items: center; font-size: 0.85em; }
.fmd-rating { font-weight: 650; color: var(--fmd-rating, #9a6700); }
.fmd-chip { padding: 0.05em 0.55em; border-radius: 999px; background: var(--fmd-chip-bg, #eef1f4); }
.fmd-status { padding: 0.05em 0.55em; border-radius: 999px; font-weight: 600; }
.fmd-status.is-open { background: #dafbe1; color: #1a7f37; }
.fmd-status.is-closed { background: #ffebe9; color: #cf222e; }
.fmd-muted { color: var(--fmd-muted, #59636e); }
.fmd-card-address { font-size: 0.85em; }
.fmd-pcard ul { padding-left: 1.1em; margin: 0; }
.fmd-badges { display: flex; flex-wrap: wrap; gap: 4px; }
.fmd-badges .fmd-img { display: inline-block; border-radius: 0; }
.fmd-table-wrap { max-width: 100%; }
.fmd-table { border-collapse: collapse; table-layout: fixed; }
.fmd-table th, .fmd-table td { border: 1px solid var(--fmd-border, #d1d9e0); padding: 0.3em 0.5em; vertical-align: top; }
.fmd-table th { background: var(--fmd-code-bg, #f2f4f6); }
.fmd-table-scroll .fmd-table th:first-child, .fmd-table-scroll .fmd-table td:first-child { position: sticky; left: 0; background: #fff; z-index: 1; }
.fmd-table-scroll .fmd-table th:first-child { background: var(--fmd-code-bg, #f2f4f6); }
.fmd-card { display: grid; grid-template-columns: minmax(6em, max-content) 1fr; gap: 0.2em 0.8em; margin: 0 0 0.6em; padding: 0.6em 0.8em; border: 1px solid var(--fmd-border, #d1d9e0); border-radius: 6px; }
.fmd-card-title { grid-column: 1 / -1; font-weight: 700; font-size: 1.05em; margin-bottom: 0.2em; }
.fmd-card dt { font-weight: 600; color: var(--fmd-muted, #59636e); }
.fmd-card dd { margin: 0; }
/* Drag editing */
.fmd-interactive [data-fmd-word] { cursor: ns-resize; border-radius: 3px; touch-action: none; }
.fmd-interactive [data-fmd-word]:hover { background: rgba(124,58,237,.14); }
.fmd-interactive [data-fmd-image] { cursor: grab; touch-action: none; }
.fmd-interactive [data-fmd-image]:hover { outline: 2px dashed rgba(124,58,237,.6); outline-offset: 2px; }
.fmd-interactive [data-fmd-col] { cursor: ns-resize; touch-action: none; }
.fmd-interactive [data-fmd-col]:hover { background: rgba(124,58,237,.14); }
.fmd-interactive .fmd-edited { box-shadow: inset 0 -2px 0 #7c3aed; }
.fmd-interactive [data-fmd-image].fmd-edited { outline: 2px solid #7c3aed; outline-offset: 2px; box-shadow: none; }
.fmd-interactive .fmd-active { background: rgba(124,58,237,.28); }
.fmd-interactive .fmd-gravity, .fmd-interactive .fmd-words { user-select: none; }
.fmd-origin { width: 18px; height: 18px; border: 2px solid #0969da; border-radius: 50%; pointer-events: none; z-index: 1; box-sizing: border-box; }
.fmd-origin::before, .fmd-origin::after { content: ""; position: absolute; background: #0969da; }
.fmd-origin::before { left: 50%; top: -6px; bottom: -6px; width: 2px; margin-left: -1px; }
.fmd-origin::after { top: 50%; left: -6px; right: -6px; height: 2px; margin-top: -1px; }
`;

export function injectStyles(doc: Document = document) {
  if (doc.getElementById('fmd-base-styles')) return;
  const style = doc.createElement('style');
  style.id = 'fmd-base-styles';
  style.textContent = BASE_CSS;
  doc.head.appendChild(style);
}
