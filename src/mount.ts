// The public entry point: attach fluid markdown to any container and keep it laid out as the container changes size.
import { defaultConfig, mergeConfig, type DeepPartial, type FluidConfig } from './config';
import { classifyArea, type AreaInfo } from './area';
import { solveTypography, type Typography } from './typography';
import { canvasMeasurer, type TextMeasurer } from './metrics';
import { parseDocument, type Block } from './model';
import type { InferenceResult } from './infer';
import { renderDocument, emptyOverrides, type LayoutDecision, type RenderContext, type Overrides } from './render';
import { createGravityEditor, type GravityEditor } from './interactive';
import { injectStyles } from './styles';
import { pressure } from './compose';
import type { Size } from './rules/image';

export interface FluidOptions {
  config?: DeepPartial<FluidConfig>;
  bodyFont?: string;
  monoFont?: string;
  /** Called after every layout with everything the solver decided. */
  onLayout?: (info: LayoutInfo) => void;
  /** Let the reader drag words, images and table columns (needs gravity enabled). */
  interactive?: boolean | { overlay?: boolean };
}

export interface LayoutInfo {
  area: AreaInfo;
  typography: Typography;
  decisions: LayoutDecision[];
  rootFontPx: number;
  charWidthEm: number;
  heightSource: 'container' | 'viewport';
  /** Spacing multiplier from composition (1 when composition is off). */
  pressure: number;
}

export interface FluidMarkdown {
  /** Replace the markdown (e.g. while an LLM response streams in). */
  update(markdown: string): void;
  /** Change config values; merges with the current config. */
  setConfig(config: DeepPartial<FluidConfig>): void;
  /** Force a new layout. */
  relayout(): void;
  /** The last layout result. */
  readonly info: LayoutInfo | null;
  /** Turn drag editing on or off; overlay draws each paragraph's gravity field. */
  setInteractive(on: boolean, opts?: { overlay?: boolean }): void;
  /** Current drag edits (mass multipliers and image placement). */
  readonly overrides: Overrides;
  /** Forget all drag edits. */
  resetEdits(): void;
  destroy(): void;
}

const DEFAULT_BODY = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif';
const DEFAULT_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

export function createFluidMarkdown(container: HTMLElement, markdown: string, options: FluidOptions = {}): FluidMarkdown {
  injectStyles(container.ownerDocument);
  let cfg = mergeConfig(defaultConfig, options.config);
  let source = markdown;
  let inference: InferenceResult;
  let blocks: Block[];
  const parse = () => ({ blocks, inference } = parseDocument(source, cfg.infer));
  parse();
  const bodyFont = options.bodyFont ?? DEFAULT_BODY;
  const monoFont = options.monoFont ?? DEFAULT_MONO;
  let measurer: TextMeasurer = canvasMeasurer(bodyFont, monoFont);
  const images = new Map<string, Size>();
  const expanded = new Set<string>();
  let info: LayoutInfo | null = null;
  let lastKey = '';
  let frame = 0;
  const overrides = emptyOverrides();
  let editor: GravityEditor | null = null;

  const root = document.createElement('div');
  root.className = 'fmd-root';
  root.style.setProperty('--fmd-font', bodyFont);
  root.style.setProperty('--fmd-mono', monoFont);
  container.appendChild(root);

  function measureArea(): { width: number; height: number; source: 'container' | 'viewport' } {
    const cs = getComputedStyle(container);
    const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const width = Math.max(0, container.clientWidth - padX);
    const scrolls = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
    const useContainer = cfg.heightSource === 'container' || (cfg.heightSource === 'auto' && scrolls);
    const height = useContainer ? Math.max(0, container.clientHeight - padY) : window.innerHeight;
    return { width, height, source: useContainer ? 'container' : 'viewport' };
  }

  function layout(force = false) {
    frame = 0;
    const { width, height, source } = measureArea();
    if (width === 0) return;
    const key = `${Math.round(width)}x${Math.round(height)}`;
    if (!force && key === lastKey) return;
    lastKey = key;

    const rootFontPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const area = classifyArea(width, height, rootFontPx, measurer.charWidthEm, cfg);
    const typo = solveTypography(area, rootFontPx, measurer.charWidthEm, cfg);
    const ctx: RenderContext = { cfg, area, typo, m: measurer, images, expanded, decisions: inference.decisions.map((d) => ({ path: d.line ? `line ${d.line}` : '-', block: `infer:${d.role}`, decision: d.decision, reason: d.reason })), requestRelayout: () => schedule(true), overrides, interactive: !!editor };

    root.style.setProperty('--fmd-f', `${typo.fontSize}px`);
    root.style.setProperty('--fmd-lh', String(typo.lineHeight));
    root.dataset.area = area.areaClass;
    root.dataset.short = String(area.short);
    root.style.setProperty('--fmd-pressure', '1');
    root.style.setProperty('--fmd-pressure-soft', '1');
    const column = renderDocument(blocks, ctx);
    root.replaceChildren(column);
    let p = 1;
    if (cfg.compose.enabled) {
      // Pressure needs the real content height, so measure after attaching, then adjust gaps only.
      p = pressure(column.offsetHeight, area.height, cfg.compose);
      root.style.setProperty('--fmd-pressure', p.toFixed(3));
      root.style.setProperty('--fmd-pressure-soft', Math.sqrt(p).toFixed(3));
      ctx.decisions.push({ path: '-', block: 'document', decision: `pressure ${p.toFixed(2)}`, reason: `content ${Math.round(column.offsetHeight)}px vs screen ${Math.round(area.height)}px: gaps ×${p.toFixed(2)}, section gaps ×${Math.sqrt(p).toFixed(2)}` });
    }

    editor?.afterLayout();
    info = { area, typography: typo, decisions: ctx.decisions, rootFontPx, charWidthEm: measurer.charWidthEm, heightSource: source, pressure: p };
    options.onLayout?.(info);
  }

  let forceNext = false;
  function schedule(force = false) {
    forceNext = forceNext || force;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      const f = forceNext;
      forceNext = false;
      layout(f);
    });
  }

  function setInteractive(on: boolean, opts: { overlay?: boolean } = {}) {
    editor?.destroy();
    editor = on ? createGravityEditor({ root, overrides, relayout: () => schedule(true) }, { overlay: opts.overlay }) : null;
    schedule(true);
  }
  if (options.interactive) setInteractive(true, typeof options.interactive === 'object' ? options.interactive : {});

  const ro = new ResizeObserver(() => schedule());
  ro.observe(container);
  const onWindowResize = () => schedule();
  window.addEventListener('resize', onWindowResize);
  // Re-measure once web fonts are ready, since character widths change.
  document.fonts?.ready.then(() => {
    measurer = canvasMeasurer(bodyFont, monoFont);
    schedule(true);
  });
  layout(true);

  return {
    update(md: string) {
      source = md;
      parse();
      schedule(true);
    },
    setConfig(partial) {
      cfg = mergeConfig(cfg, partial);
      if (partial && 'infer' in partial) parse();
      schedule(true);
    },
    relayout: () => layout(true),
    get info() {
      return info;
    },
    setInteractive,
    get overrides() {
      return overrides;
    },
    resetEdits() {
      overrides.words.clear();
      overrides.images.clear();
      overrides.columns.clear();
      schedule(true);
    },
    destroy() {
      ro.disconnect();
      window.removeEventListener('resize', onWindowResize);
      if (frame) cancelAnimationFrame(frame);
      editor?.destroy();
      root.remove();
    },
  };
}
