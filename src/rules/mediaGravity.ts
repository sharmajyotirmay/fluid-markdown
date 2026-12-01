// Image + text placement with the gravity model.
//
// An image is a body too. Its mass grows with the area it covers on screen and with how
// important it looks (alt text, title, link). Text mass comes from the paragraph model.
// We generate every candidate layout:
//   stack            image above the text (centred), text full width below
//   side-start/end   image in its own column, text in a narrower column beside it
//   wrap-start/end   image floated, text wraps beside it and then continues full width below
// for several image widths, and score each candidate with a cost:
//   read     narrow or ragged text lines beside the image
//   space    empty area left next to or under the image
//   jump     the line length changes mid-paragraph (wrap only)
//   balance  the combined centre of mass is far from the centre of the column (gravity)
//   height   total height compared with the screen
//   size     an important image shown much smaller than it could be
// The cheapest candidate wins. All weights live in config (gravity.media).
import type { TextMeasurer } from '../metrics';
import type { Typography } from '../typography';
import type { Body } from '../gravity';
import type { Size } from './image';
import { snapToRhythm } from '../compose';

export type MediaMode = 'stack' | 'side' | 'wrap';
export type MediaSide = 'start' | 'end';

export interface MediaWeights {
  /** Image mass per line-height^2 of area, before importance. */
  imageDensity: number;
  read: number;
  space: number;
  jump: number;
  balance: number;
  height: number;
  size: number;
  /** Text beside an image below this many characters per line starts to cost more. */
  comfortableChars: number;
  /** How many image widths to try between the smallest and largest allowed. */
  widthSteps: number;
}

export const defaultMediaWeights: MediaWeights = {
  imageDensity: 0.15,
  read: 4,
  space: 1,
  jump: 2,
  balance: 0.5,
  height: 1,
  size: 1,
  comfortableChars: 55,
  widthSteps: 8,
};

export interface ImageInfo {
  natural: Size;
  alt: string;
  title?: string;
  href?: string;
}

/** Importance of an image independent of its size. */
export function imageImportance(img: ImageInfo): number {
  if (!img.alt.trim()) return 0.3; // decorative
  let q = 1 + 0.1 * Math.min(10, img.alt.trim().split(/\s+/).length);
  if (img.title) q *= 1.3;
  if (img.href) q *= 1.2;
  return q;
}

export interface MediaCandidate {
  mode: MediaMode;
  side: MediaSide;
  imageWidth: number;
  imageHeight: number;
  /** Text lines: x offset and width of each line, and the words on it. */
  lines: { x: number; y: number; width: number; words: number[] }[];
  totalHeight: number;
  imageMass: number;
  textMass: number;
  /** Centres of mass, relative to the column's top-left. */
  imageCenter: { x: number; y: number };
  textCenter: { x: number; y: number };
  center: { x: number; y: number };
  cost: { read: number; space: number; jump: number; balance: number; height: number; size: number; total: number };
  feasible: boolean;
  reason?: string;
}

export interface MediaGravityInput {
  image: ImageInfo;
  /** Multiplier on the image's importance (e.g. from dragging). */
  imageMassScale?: number;
  bodies: Body[];
  typo: Typography;
  screenHeight: number;
  m: TextMeasurer;
  /** Smallest image width allowed beside text, px. */
  minSideImagePx: number;
  /** Text beside the image must keep at least this many characters per line. */
  minSideTextChars: number;
  /** Max image height as a share of the screen. */
  maxHeightShare: number;
  gapEm: number;
  direction: 'ltr' | 'rtl';
  weights: MediaWeights;
  /** Composition: only try these image widths beside text (grid fractions). */
  gridWidths?: (min: number, max: number) => number[];
  /** Composition: snap image heights to whole line heights. */
  rhythm?: boolean;
}

/** Greedy flow of words into lines whose width depends on the line's vertical position. */
function flow(bodies: Body[], widths: number[], space: number, widthAt: (y: number) => { x: number; width: number }, lh: number) {
  const lines: { x: number; y: number; width: number; used: number; words: number[] }[] = [];
  let k = 0;
  while (k < bodies.length) {
    const y = lines.length * lh;
    const { x, width } = widthAt(y);
    const words: number[] = [];
    let used = 0;
    while (k < bodies.length) {
      const add = (words.length ? space : 0) + widths[k];
      if (words.length && used + add > width) break;
      used += add;
      words.push(k++);
    }
    lines.push({ x, y, width, used, words });
    if (lines.length > 2000) break;
  }
  return lines;
}

export function mediaCandidates(input: MediaGravityInput): MediaCandidate[] {
  const { image, bodies, typo, m, weights: K } = input;
  const M = typo.measure;
  const lh = typo.lineHeightPx;
  const f = typo.fontSize;
  const gap = input.gapEm * f;
  const a = image.natural.w / image.natural.h;
  const q = imageImportance(image) * (input.imageMassScale ?? 1);
  const maxH = input.maxHeightShare * input.screenHeight;
  const widths = bodies.map((b) => m.width(b.text, f, b.marks.code, b.marks.strong));
  const space = m.width(' ', f);
  const charW = m.charWidthEm * f;
  const textMass = bodies.reduce((s, b) => s + b.mass, 0);
  const rtl = input.direction === 'rtl';

  const desiredW = Math.min(image.natural.w, M, maxH * a);
  const out: MediaCandidate[] = [];

  const evaluate = (mode: MediaMode, side: MediaSide, w0: number, maxAllowed: number) => {
    let w = w0;
    if (input.rhythm) w = snapToRhythm(w0, a, lh, 0.06, maxAllowed).w;
    const h = w / a;
    // Is the image on the physical left?
    const imageLeft = (side === 'start') !== rtl;
    let lines;
    let imgX: number;
    let imgY = 0;
    if (mode === 'stack') {
      imgX = (M - w) / 2;
      const top = h + 0.5 * lh;
      lines = flow(bodies, widths, space, () => ({ x: 0, width: M }), lh).map((l) => ({ ...l, y: l.y + top }));
    } else {
      imgX = imageLeft ? 0 : M - w;
      const besideX = imageLeft ? w + gap : 0;
      const besideW = M - w - gap;
      lines = flow(
        bodies,
        widths,
        space,
        (y) => (mode === 'side' || y < h + 0.25 * lh ? { x: besideX, width: besideW } : { x: 0, width: M }),
        lh,
      );
    }
    const textBottom = lines.length ? lines[lines.length - 1].y + lh : 0;
    const totalHeight = Math.max(textBottom, imgY + h);

    // Word positions -> text centre of mass.
    let tx = 0;
    let ty = 0;
    for (const l of lines) {
      let x = l.x;
      for (const i of l.words) {
        const cx = rtl ? l.x + l.width - (x - l.x) - widths[i] / 2 : x + widths[i] / 2;
        tx += bodies[i].mass * cx;
        ty += bodies[i].mass * (l.y + lh / 2);
        x += widths[i] + space;
      }
    }
    tx /= textMass || 1;
    ty /= textMass || 1;
    const imageMass = q * ((w * h) / (lh * lh)) * K.imageDensity;
    const imageCenter = { x: imgX + w / 2, y: imgY + h / 2 };
    const total = imageMass + textMass;
    const center = { x: (imageMass * imageCenter.x + textMass * tx) / total, y: (imageMass * imageCenter.y + textMass * ty) / total };

    // ---- costs ----
    const beside = lines.filter((l) => l.width < M - 1);
    const minBesideChars = beside.length ? Math.min(...beside.map((l) => l.width / charW)) : Infinity;
    let feasible = true;
    let reason: string | undefined;
    if (minBesideChars < input.minSideTextChars) {
      feasible = false;
      reason = `text beside image only ${Math.floor(minBesideChars)} chars/line (< ${input.minSideTextChars})`;
    }
    if (mode !== 'stack' && w < Math.min(input.minSideImagePx, desiredW) - 0.5) {
      feasible = false;
      reason = `image narrower than ${input.minSideImagePx}px`;
    }
    const full = lines.slice(0, -1); // last line may be short
    const ragged = full.length ? full.reduce((s, l) => s + ((l.width - l.used) / l.width) ** 2, 0) / full.length : 0;
    const narrow = beside.length && Number.isFinite(minBesideChars) ? Math.max(0, (K.comfortableChars - minBesideChars) / K.comfortableChars) ** 2 : 0;
    const read = K.read * (10 * ragged + 10 * narrow);

    let emptyArea = 0;
    if (mode === 'side') emptyArea = Math.abs(h - textBottom) * (h > textBottom ? M - w - gap : w);
    if (mode === 'wrap' && textBottom < h) emptyArea = (h - textBottom) * (M - w - gap);
    if (mode === 'stack') emptyArea = h * (M - w); // space left and right of a narrow centred image
    const spaceCost = K.space * (emptyArea / (M * lh));

    const continuesBelow = mode === 'wrap' && lines.some((l) => l.width >= M - 1) && beside.length > 0;
    const jump = continuesBelow ? K.jump : 0;

    const dx = (center.x - M / 2) / M;
    const balance = K.balance * 100 * dx * dx;
    const height = K.height * 10 * (totalHeight / input.screenHeight);
    const size = K.size * 10 * q * Math.max(0, 1 - w / desiredW) ** 2;
    const cost = { read, space: spaceCost, jump, balance, height, size, total: read + spaceCost + jump + balance + height + size };
    out.push({
      mode,
      side,
      imageWidth: w,
      imageHeight: h,
      lines: lines.map((l) => ({ x: l.x, y: l.y, width: l.width, words: l.words })),
      totalHeight,
      imageMass,
      textMass,
      imageCenter,
      textCenter: { x: tx, y: ty },
      center,
      cost,
      feasible,
      reason,
    });
  };

  evaluate('stack', 'start', desiredW, desiredW);
  // Thumbnails smaller than the usual minimum may sit beside text at their own size.
  const minW = Math.min(input.minSideImagePx, desiredW);
  const maxW = Math.min(desiredW, M - gap - input.minSideTextChars * charW);
  if (maxW >= minW) {
    const steps = Math.max(1, K.widthSteps);
    const ws = input.gridWidths ? input.gridWidths(minW, maxW) : Array.from({ length: steps + 1 }, (_, s) => minW + ((maxW - minW) * s) / steps);
    for (const w of ws) for (const mode of ['side', 'wrap'] as const) for (const side of ['start', 'end'] as const) evaluate(mode, side, w, maxW);
  }
  return out.sort((x, y) => (x.feasible === y.feasible ? x.cost.total - y.cost.total : x.feasible ? -1 : 1));
}

export function bestMedia(input: MediaGravityInput): MediaCandidate {
  return mediaCandidates(input)[0];
}
