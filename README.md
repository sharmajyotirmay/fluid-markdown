# fluid-markdown

**Markdown that fits any screen, laid out by math instead of hand-written CSS.**

fluid-markdown renders markdown, and the messy text that AI models and scrapers produce, into a layout that adapts **every element** to the space it has. It measures the container in characters and solves for:
- font size, line length and line height
- how big each image should be and where it goes
- whether a table stays a table, squeezes, scrolls or becomes cards
- where each line should break

Every decision is logged with its reason and the numbers behind it.

![Text flowing around a dragged image](docs/images/airflow.gif)

*Drag an image anywhere into a paragraph and the words flow around it, computed line by line (`flow.html`).*

---

## Why

If you show scraped data or LLM answers, you usually end up hand-tuning CSS for every shape of content: a wide table on a phone, a thumbnail next to a title, a plain-text answer with no markdown at all. fluid-markdown aims to make those choices for you, from measurable quantities, and to let you override any of them.

| | |
|---|---|
| **Fits the container, not the viewport.** Body size aims for ~66 characters per line, is never below the reader's base size, and keeps ≥ 15 lines visible on short screens. | **Tables choose their own form.** Natural, squeezed (with column widths weighted by content), cards, or scroll, picked by a cost function. |
| **Gravity line breaking.** Words have mass (meaning, emphasis, position, rarity, entities like prices). A Knuth–Plass-style optimiser avoids splitting strongly bound words. | **Images find their place.** Stack, side by side or wrapped, at grid widths, scored by readability, empty space, balance and size. |
| **Reads messy input.** HTML `<img>` tags, plain-text answers with tab tables and "4.9 (84.6K) · Hospital · Open" place cards, and entity-damaged pastes. | **Everything is inspectable.** A decision log explains each choice. A playground, a field visualiser and drag-to-edit let you see the model. |

<table>
<tr>
<td width="50%"><img src="docs/images/plain-answer-phone.png" alt="Plain-text AI answer rendered on a phone: headings, place cards with ratings, map links"><br><sub>A plain-text AI answer on a phone: headings, place cards and map links are inferred.</sub></td>
<td width="50%"><img src="docs/images/drag-to-edit.png" alt="Drag to edit: the gravity field and origin of each paragraph drawn on the page"><br><sub>Drag to edit: words, images and columns have mass. The field and origin are drawn live.</sub></td>
</tr>
</table>

## Quick start

Requirements: Node.js 20+ and a modern browser.

```bash
git clone <your-repo-url> fluid-markdown
cd fluid-markdown
npm install          # also builds dist/ (prepare script)
npm run dev          # playground at http://localhost:5173
```

| Page | What it shows |
|---|---|
| `/` (index.html) | The playground: device presets, resizable frame, live markdown editor, config editor, decision log, streaming simulation, AI-answer samples, gravity/composition/drag toggles |
| `/gravity.html` | Paragraph gravity: word masses as a heat map, origin, gravity vs greedy line breaks |
| `/lab.html` | Image + text candidates and table column widths, with their costs |
| `/flow.html` | Airflow: drag images into a paragraph and watch the text flow around them |

```bash
npm test             # 110 unit tests (vitest)
npm run typecheck    # tsc --noEmit
npm run build        # dist/fluid-markdown.js + dist/types
npm run check        # all three
```

## Use it

```ts
import { createFluidMarkdown } from 'fluid-markdown';

const view = createFluidMarkdown(document.getElementById('answer')!, markdown, {
  config: {
    gravity: { enabled: true },   // gravity line breaking, masses, image/table gravity
    compose: { enabled: true },   // document-level choices, relational spacing
  },
  onLayout: (info) => console.table(info.decisions),
});

view.update(nextMarkdown);                   // e.g. while an LLM response streams in
view.setConfig({ tables: { variant: 'cards' } });
view.setInteractive(true, { overlay: true }); // drag to edit + field overlay
view.destroy();
```

It re-lays out automatically when the container resizes, an image loads or fonts finish loading. The only runtime dependency is [`marked`](https://github.com/markedjs/marked).

The package is not published to npm yet. To use it from GitHub, run `npm install github:<you>/fluid-markdown`; the `prepare` script builds it on install. You can also copy `dist/` into your project.

### Lower-level pieces

Every step is exported, so you can use the math without the renderer:

```ts
import {
  parseDocument, inferStructure,                 // parse + plain-text structure inference
  classifyArea, solveTypography,                 // area classes and the typography solve
  computeMasses, layoutParagraph, wordsFromTokens, // word masses and gravity line breaking
  chooseTableVariant, gravityWidths,             // table variant and column widths
  mediaCandidates, linearPartition, viterbi,     // image placement, galleries, composition
  flowText, freeSegments,                        // text around arbitrary obstacles
} from 'fluid-markdown';
```

## Customise each element

There are three layers, from coarse to fine.

**1. Numbers (config).** Every threshold and weight lives in [`src/config.ts`](src/config.ts) and can be overridden per instance:

| Element | Config | Examples |
|---|---|---|
| Body text | `text` | `targetChars: 66`, `minChars: 45`, `maxChars: 75`, `maxFontScale`, `lineHeightAt40/75`, `paragraphGap` |
| Headings | `headings` | `ratioMin/ratioMax` (type scale), `steps`, `spaceAbove/Below` |
| Lists | `lists` | `indentEm`, `maxIndentShare`, `flattenDepthOnXS`, `itemGap` |
| Images | `images` | `maxHeightShare`, `minSideTextChars`, `minSideImagePx`, `thumbnailMaxPx`, `float: 'auto' \| 'never' \| 'always'`, gallery row targets |
| Tables | `tables` | `variant: 'auto' \| 'natural' \| 'squeezed' \| 'cards' \| 'scroll'`, `minColumnChars`, cost weights, collapse thresholds |
| Code | `code` | `minScale/maxScale`, `wrapLanguages`, collapse |
| Word weights | `gravity` | stop-word mass, emphasis multipliers, `infoWeight`, `money`, `entityBond`, line-breaking weights |
| Image/table gravity | `gravity.media`, `gravity.tables` | placement cost weights, column-width exponent, card titles |
| Composition | `compose` | `alternateSides`, `tableConsistency`, `gridFractions`, `rhythm`, gaps, pressure |
| Plain-text input | `infer` | `mode: 'auto' \| 'always' \| 'never'`, `headingThreshold`, `maxMarkdownShare` |
| Inferred cards | `cards` | `minChars`, `maxColumns` |

**2. Look (CSS).** Sizes come from the solver as inline styles. Everything visual is in plain classes you can restyle:
- **Text:** `.fmd-p`, `.fmd-h1` … `.fmd-h6`, `.fmd-link`
- **Lists and quotes:** `.fmd-list`, `.fmd-li`, `.fmd-quote`
- **Code:** `.fmd-code`
- **Images:** `.fmd-figure`, `.fmd-img`, `.fmd-media`, `.fmd-gallery`
- **Tables:** `.fmd-table`, `.fmd-table-cards`
- **Cards and badges:** `.fmd-pcard`, `.fmd-badge`

CSS variables cover the common colours: `--fmd-color`, `--fmd-muted`, `--fmd-link`, `--fmd-border`, `--fmd-code-bg`, `--fmd-badge-bg`, `--fmd-chip-bg`. See [`src/styles.ts`](src/styles.ts).

**3. Per object (masses).** With gravity on, every word, image and table column has a mass you can scale, by dragging or in code via `view.overrides` (`words`, `images`, `columns`). The layout then re-solves with every rule still applied.

## How it works

```
text → normalise (HTML images, entities) → infer structure (plain text) → blocks
     → measure the area in characters → typography solve → word masses (tf-idf, entities)
     → composition plan (Viterbi over images and tables) → per-element rules → relational spacing
```

A few of the formulas:

```
font size     f = clamp(R, W / (66·c), 1.25·R),  then capped so ≥ 15 lines fit
measure       min(W, 75·c·f)              line height 1.35 → 1.6 as lines grow from 40 → 75 chars
word mass     m = lexical × info × emphasis × position × repeat
line breaks   min Σ 300·slack² + 12·bond(break)/m̄² + widow + 15 per line     (DP over break points)
table widths  start at min-content, pour spare width ∝ (max − min)·(mass/m̄)
airflow       per line band: free = [0, W] − ⋃ obstacle extents (+margin); DP over (segment, word)
```

Read more:
- [docs/TECHNICAL.md](docs/TECHNICAL.md): the full pipeline, every formula and default, the data model and the coverage of each element.
- [docs/DESCRIPTION.md](docs/DESCRIPTION.md): a plain-language description of the project.
- [docs/PLAYGROUND.md](docs/PLAYGROUND.md): a feature-by-feature guide to the playground and demo pages.
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.

## Project layout

```
src/            the library (TypeScript)
  mount.ts        public API, re-layout loop
  model.ts        parse to blocks       infer.ts     plain-text structure inference
  area.ts         area classes          typography.ts the typography solve
  gravity.ts      masses, field, line breaking      flow.ts      text around obstacles
  render.ts       per-element rules + DOM           compose.ts   joint choices, spacing
  rules/          table, image, media gravity, code
  interactive.ts  drag editing, field overlay
playground/     demo pages (index, gravity, lab, flow)
fixtures/       real AI answers used by tests and the playground
tests/          vitest unit tests
docs/           technical description, guides, images
```

## Limits (honest list)

- The weights are reasoned defaults checked visually, not fitted to reading-speed data.
- Plain-text inference is heuristic. It handles common AI-answer shapes but can misread unusual text. It only switches on when at most 15% of lines use markdown, and every guess is logged.
- Headings are not yet draggable bodies. Text wrapped around a floated image uses the browser's line breaking.
- Airflow is a standalone layout for one paragraph. It is not yet used for figures inside rendered markdown. With the obstacle in the middle of a narrow column, reading across the gap gets hard.
- Raw HTML other than `<img>` is shown as text, never executed.
- Browser-only rendering. The math functions run anywhere, but `createFluidMarkdown` needs a DOM and canvas.

## Roadmap

- Per-tag render hooks (custom components for headings, links, tables, cards).
- Fit the weights from real reading data and from drag edits.
- Use airflow for figures inside markdown (a figure with a position inside its paragraph).
- Headings as bodies; a soft margin field ("wake") around obstacles.
- Publish to npm; SSR-friendly measurement.

## License

[MIT](LICENSE).
