# Playground and feature guide

Render markdown that adapts **every element** to the size of its parent container: font size, line length, line height, heading scale, spacing, images, image + text, galleries, tables and code. All decisions come from the math in the spec ("Markdown layout engine: element model, rules and math").

## 1. Requirements

- Node.js 20 or newer (`node -v` to check)
- Any modern browser (Chrome, Edge, Safari, Firefox)

## 2. Run it (first time)

```bash
cd fluid-markdown
npm install        # once
npm run dev        # starts the playground and opens http://localhost:5173
```

If the browser does not open by itself, open http://localhost:5173 manually.

## 3. Test it in the playground

- **Presets** (top bar): Watch, Phone, Phone landscape, Chat panel, Tablet, Laptop, Desktop. Or type W and H, or **drag the bottom-right corner of the white frame**.
- **Chips above the frame** show what the solver decided: area class (XS to XL), body font size and *why*, characters per line, line height, heading ratio, lines per screen.
- **Left panel tabs**:
  - *Markdown*: paste any markdown (LLM output, scraped pages). It re-renders as you type and is saved in your browser.
  - *Config (JSON)*: every number the rules use. Edit and press **Apply config**. Example: set `"tables": { "variant": "cards" }` or `"text": { "targetChars": 55 }`.
  - *Decisions*: a table of every block and the rule that fired, e.g. `table → cards (too narrow for columns…) [costs: …]`.
- **▶ Simulate streaming** replays the markdown chunk by chunk like an LLM response.

Things worth checking by resizing slowly:

| Watch it | What should happen |
|---|---|
| Body text | Never below your browser's base size; about 66 chars/line; capped at 75 chars/line (extra width becomes margin) |
| Short frame (e.g. Phone landscape) | Font shrinks toward base size so ~15 lines fit ("decided by: height guard") |
| Portrait image + paragraph | Side by side only when text keeps ≥45 chars/line, otherwise stacked |
| Wide table | natural → squeezed → cards → scroll as width drops |
| 30-row table | First 20 (small screens) or 50 rows, then "Show all" |
| Code | Shrinks to 0.8× body at most, then scrolls (code) or wraps (shell/logs); long blocks collapse |
| Gallery | Justified rows near a target height |
| XS area | Decorative images (empty alt) hidden, deep lists stop indenting, long bare URLs shortened |

## 3b. Paragraph gravity (new in v0.2)

Open **http://localhost:5173/gravity.html** (or the "Gravity visualiser →" link in the playground).

Every word (or character) is treated as a planet with a mass:

```
mass = lexical × emphasis × position × repeat
  lexical  : stop words 0.2; content words 1 + 0.15 per letter beyond 3 (max 2.5); ×1.5 proper nouns, ×1.4 numbers
  emphasis : ×2 bold, ×1.5 italic, ×1.5 code, ×1.3 link
  position : 1 + 0.6·e^(−index/12) (first words weigh more), ×1.25 first content word of a sentence
  repeat   : +0.3 for each extra time the word appears (topic words)
```

The page draws the field those masses create over the paragraph as a heat map (cream = low pull, purple = high pull):

```
field(x, y) = Σ mᵢ · ε² / (d'² + ε²)    (1/r², local)   or   Σ mᵢ · ε / √(d'² + ε²)   (1/r, long reach)
d' : distance in front of a word (reading direction) is divided by (1 + directionBias), so pull reaches forward
```

- **⊕ origin** = centre of mass Σ mᵢpᵢ / Σ mᵢ. **▢ anchor** = the heaviest word close to the origin.
- Top panel: the browser's default (greedy) line breaks. Bottom panel: **gravity line breaks**, which minimise
  `raggedWeight·slack² + bondWeight·bond(cut words) + widow + costPerLine`, where `bond(a, b) = mₐ·m_b` (weak across punctuation). So heavy phrases like **language model** stay on one line.
- Every weight is a slider; the "Heaviest words" table shows the mass breakdown per word. Switch "Bodies" to *each character* to see the field per character.

To use it in real rendering: tick **Gravity paragraphs** in the playground toolbar (or set `"gravity": { "enabled": true }` in config). Top-level paragraphs then use gravity line breaks, the space after each paragraph scales with its mass (×0.8 to ×1.4), and the Decisions tab shows the origin word and the cost vs greedy. Code: `src/gravity.ts`.

## 3c. Gravity for images and tables (new in v0.3)

Open **http://localhost:5173/lab.html** ("Images & tables lab" link). Everything below is used in real rendering when **Gravity paragraphs** is ticked (config `gravity.enabled`).

**Image + text.** An image is a body too:

```
image mass = importance × (displayed area / lineHeight²) × imageDensity
importance = 0.3 if alt is empty (decorative), else 1 + 0.1 per alt word (max 2); ×1.3 with a title; ×1.2 if linked
```

The engine tries every placement at several image widths:

| Mode | What it looks like |
|---|---|
| stack | image centred above, text full width below |
| side (image first / last) | image in its own column, text in a narrower column beside it |
| wrap (image first / last) | image floated, text wraps beside it, then continues full width below |

and picks the cheapest:

```
cost = read     narrow or ragged lines beside the image (any line under 45 chars = not allowed)
     + space    empty area next to / under the image
     + jump     line length changes mid-paragraph (wrap only)
     + balance  combined centre of mass far from the column centre  ← gravity
     + height   total height compared with the screen
     + size     an important image shown much smaller than it could be
```

The lab draws the winner and the best candidate of every mode with the image centre, text centre and combined centre of mass, plus a stacked bar of each cost. Every weight has a slider (config `gravity.media`).

**Tables.** All rows of a table share the same column widths, so "which row gets the most width" is decided per **column**:

```
column mass = Σ word masses of its cells (+ header × headerWeight)
widths: start every column at its min-content width, then pour the spare width in (water-filling):
  share_j ∝ (max_j − min_j) × (mass_j / average mass)^exponent
  a column that reaches its max-content width closes and its extra flows to the others
exponent 0 = classic squeeze, higher = heavier columns win more width
```

In the cards variant (phones), the card title is the short column (≤ 4 words per cell) with the highest mass per word, e.g. a name or bold label, so each card starts with what identifies the row. Config: `gravity.tables`.

## 3d. Composition: how blocks work together (new in v0.4)

Tick **Composition** in the playground toolbar (config `compose.enabled`), and **Show composition** to outline every block, label each gap with its reason, and draw the column grid (¼, ⅓, ½, ⅔, ¾).

Until v0.3 every block chose its layout alone (greedy). Composition adds three document-level ideas:

**1. Joint choice (Viterbi).** Image+text blocks and tables form a chain. Each option keeps its own cost, and neighbours add interaction costs:

```
total = Σ local cost(choice_i) + Σ pair(choice_i, choice_next) × e^(−blocks between / 2)
pair  = alternateSides (3)      if two image+text blocks float to the same side  → zig-zag
      + tableConsistency (0.4)  if neighbouring tables mix cards with column layouts
```

Dynamic programming finds the exact cheapest combination. The Decisions tab shows when a block gave up its local best for the document ("chose side-end instead of local best side-start, document cost 29.3 vs 30.6").

**2. Relational spacing.** Each gap is decided by the *pair* of blocks it separates, not by one block's margin (Gestalt proximity: related things sit closer):

| Pair | Gap (line heights) |
|---|---|
| heading → its content | 0.4 |
| paragraph ending with ":" → list / table / code / image | 0.4 |
| paragraph → paragraph | 0.75 |
| around images, tables, code, quotes | 1 |
| anything → h1 / h2 / h3 / h4 / h5–h6 | 2.25 / 1.75 / 1.4 / 1.2 / 1 |
| around `---` | 1.5 |

Then **pressure** (the "water" part): content height ÷ screen height decides a global spacing multiplier, from ×1.15 for content shorter than one screen to ×0.8 for content over 4 screens (log interpolation). Section gaps use √pressure so section breaks stay visible.

**3. Grid and rhythm.** Image widths beside text snap to simple fractions of the text column (¼, ⅓, ⅖, ½, ⅗, ⅔, ¾) so images share edges across the document; image heights snap to whole line heights (width adjusted by at most 6%, aspect kept) so text after an image stays on the line grid.

Code: `src/compose.ts`, planning in `planComposition()` in `src/render.ts`. All weights in config `compose`.

## 3e. Drag to edit, live (new in v0.5)

Tick **Drag to edit** in the playground toolbar (it switches on Gravity paragraphs too), and **Show field** to draw each paragraph's gravity field and origin ⊕ right on the page.

| Drag | Effect, live while you drag |
|---|---|
| a word up / down | its mass ×2 per 80 px up (÷2 per 80 px down, range ×0.1–×12). Line breaks, the paragraph's origin and field, spacing after the paragraph, and the placement of an image beside it all re-flow |
| an image up / down | its mass (importance) changes, so it competes harder for width |
| an image sideways, released over the left / middle / right third of the column | placed first / above the text / last (the engine still picks side-by-side vs wrap and the width) |
| a table header up / down | the column's mass changes, so it wins more or less of the spare width |
| double-click an edited object | reset it; **Reset drags** clears all |

A tooltip shows the object's mass before → after. Edited objects get a purple underline/outline. Edits are multipliers on the model's own masses, so every rule (45-character minimum, composition, grid) still applies.

In code:

```ts
const view = createFluidMarkdown(el, md, { config: { gravity: { enabled: true } }, interactive: { overlay: true } });
view.setInteractive(true, { overlay: false });
view.overrides;     // { words: Map, images: Map, columns: Map }, e.g. to save edits
view.resetEdits();
```

## 3f. Images as HTML tags, from AI answers and scraped pages (new in v0.6)

Many AI answers and scraped pages send images as raw HTML instead of `![alt](src)`, for example
`<img src="https://..." alt="" title="Hospital" width="104" height="auto" style="...">`, sometimes escaped as `&lt;img ...&gt;`.
These now render like any other image:

| Input | What happens |
|---|---|
| `<img ...>` tag (raw, or escaped as `&lt;img&gt;` outside code) | Becomes a normal image. Only `src`, `alt`, `title`, `width` and `height` are read; everything else (`style`, `onerror`, ...) is ignored and never injected, so it is safe |
| `width="104"` / `height` | Treated as the largest size the image may take (never upscaled past it). `auto` is ignored |
| A small image (width hint up to 240 px) followed by short lines (title, badge, details) | Grouped into one media card: thumbnail beside the text, even on a phone. A list of such cards stays consistent (same side) in composition |
| `<!-- map:1 -->` and other comments | Hidden |
| A paragraph that is only inline code, like `` `Worth shortlisting` `` | Shown as a badge pill |
| Wide table whose first column is bold or links | On narrow screens it becomes cards titled by that column |
| Other HTML | Shown as text (escaped), never run |

Click **Load AI answer sample (HTML images)** in the playground to see a real example (`fixtures/ai-answer-html-images.md`, also used by the tests). Code: `src/htmlImages.ts`, grouping in `src/model.ts`.

## 3g. Plain-text AI answers: structure inference (new in v0.7)

Some answers arrive with almost no markdown: headings are just short lines, tables are tab-separated, place cards are a name line plus `4.9 (84.6K) · Hospital · Open · address`, and details are `Label: value` lines. Markdown joins consecutive lines, so before v0.7 all of that collapsed into 8 big paragraphs. Now a first step (`src/infer.ts`) reads such text line by line and rebuilds the structure:

| Line pattern | Becomes |
|---|---|
| Text where at most 15% of lines use markdown | "line mode": every line is its own block |
| Short Title Case line, no end punctuation, something after it | Heading (score = 0.55 × Title Case share + 0.45 × shortness, needs ≥ 0.55). h3 if it opens straight into cards or map points under an h2 |
| Name line followed by a `·` line with 3+ parts (or a rating) | Place card: rating ★, type chips, Open/Closed status, address, and the `Label:` lines below it |
| `(13.01, 77.55)` coordinate lines | Paired in order with the cards below when the counts match (each card gets a Map link); otherwise a list of map links |
| 2+ tab-separated lines | Table (first line is the header). Also done inside normal markdown |
| `Label: value` lines | Bold label; 2+ in a row become a list |
| `Short Title Phrase. Then a sentence...` | Bold lead phrase |
| `ICL .` / `old ,` (spaces left by removed citations) | Tidied to `ICL.` / `old,` |

Cards are laid out in k columns: as many as fit at ≥ 28 characters each, then the k that leaves the fewest empty slots (4 cards → 2 × 2, not 3 + 1). Every inference shows up in the Decisions tab as `infer:*` with its reason. Tune it with config `infer` (`mode: 'auto' | 'always' | 'never'`, thresholds) and `cards`.

**Better weights.** Word mass now also uses:
- **Information (tf-idf over the document):** a word that appears in few blocks weighs more than one that is everywhere (factor clamped to 0.7–1.6; `gravity.infoWeight`, 0 = off).
- **Entities:** money and percentages weigh ×1.7; a number binds to its unit (`18 years`, `6 to 12 months`) and ranges (`₹30,000 – ₹60,000`) bind together, so line breaks avoid splitting them (`gravity.entityBond`).
- **Table card titles** never use a column of prices or numbers: a title names the row.

**Pasted text (v0.7.1).** Copy-paste often damages the text, so in line mode the engine also decodes tab entities (`&#x9;`, `&#9;`, `&Tab;`, even double-escaped `&amp;#x9;`) and other HTML entities (`&amp;`, `&nbsp;`, `&lt;`), and recovers tables whose tabs became runs of 2+ spaces or non-breaking spaces (needs 2+ lines with the same 3+ cells, or 3+ lines with 2 cells). If tabs were turned into single spaces, the columns can't be recovered.

Click **Load plain-text AI answer** in the playground to see it (`fixtures/ai-answer-plain-text.md`).

## 3h. One model for every element (new in v0.8)

With **Gravity paragraphs** on, every paragraph, list, table and image now uses the same mass model, and **Drag to edit** and **Show field** work on all of them:

- **Paragraphs in lists, quotes, cards and beside images** get gravity line breaks at their own real width.
- **Lists:** each item's mass is the sum of its words. Heavier items get a little more space above them (0.2 lh × 0.8–1.4).
- **Tables:** every cell word is a draggable object. A cell's words add to its column's mass, which sets the column widths. Long cells get gravity line breaks at the column width.
- **Images:** drag a standalone image up or down to make it bigger or smaller (up to 90% of the screen height, never upscaled). In a gallery, a heavier image gets a taller row with fewer neighbours.

The full table of what each element gets is in TECHNICAL.md, section 0.

## 3i. Airflow: drag an image into a paragraph (new in v0.9)

Open **http://localhost:5173/flow.html** (or the "Airflow demo" link in the playground). Drag the image anywhere: to an edge, into the middle, half outside. The words flow around it on every frame, on both sides when there is room.

How it works (`src/flow.ts`, pure geometry, no CSS floats or `shape-outside`):

1. Every line is a band `[y, y + lh]`.
2. The image, grown by the margin, blocks an interval of each band:
   - **Circle / ellipse:** half-width `(a+m)·√(1 − (dy/(b+m))²)`.
   - **Rounded box:** straight sides, then corner arcs of radius `r + m`.
   - **Image outline:** the opaque pixels of each row of the picture (alpha > 24), grown by the margin.

   A band takes the shape's widest point inside it.
3. The free segments are `[0, W]` minus the blocked intervals. Slivers narrower than **Min segment** stay empty.
4. Words fill the segments in reading order. **Gravity** mode runs a dynamic program over (segment, word) with the engine's costs: raggedness, bond energy across breaks, widows, a cost per segment, and a high cost for leaving a segment empty. **Greedy** fills each segment in turn.
5. Words glide to their new places with a 140 ms CSS transition.

Controls: width, font, image size, margin, min segment, shape, greedy / gravity, align (start / justify / hug the shape), Show the math (red = blocked, amber = sliver, green = used, dashed = the shape plus margin), a second image, and **Your own image** (a transparent PNG makes the text follow its silhouette).

Use it in code:

```ts
import { flowText, computeMasses, wordsFromTokens } from 'fluid-markdown';
const lay = flowText(bodies, wordWidths, { width: 720, lineHeight: 27, space: 4.5, margin: 12, minSegment: 60,
  obstacles: [{ shape: 'ellipse', x: 260, y: 80, w: 200, h: 200 }], mode: 'gravity', align: 'start' });
lay.words; // [{ index, x, y, width, segment }]
```

## 4. Run the automated tests

```bash
npm test            # runs all unit tests once
npm run test:watch  # re-runs tests on every save
npm run typecheck   # TypeScript type check
```

The tests cover the pure math (no browser needed): interpolation, bisection, gallery partition, area classes, typography solve, table/code/image rules and markdown parsing.

## 5. How to change things (your edit loop)

1. Keep `npm run dev` running. Every save reloads the playground.
2. Want different numbers? Edit **`src/config.ts`** (defaults), or try them first in the Config tab.
3. Want a different rule? Edit the file for that element:

| File | What it does |
|---|---|
| `src/flow.ts` | Airflow: free segments around obstacles and line breaking across them |
| `src/infer.ts` | Structure inference for plain-text input: headings, cards, tab tables, labels, coordinates |
| `src/htmlImages.ts` | Safe parsing of HTML `<img>` tags (raw or escaped), comment removal |
| `src/model.ts` | Parses CommonMark + GFM (via `marked`) into blocks; promotes image-only paragraphs to figure / gallery / image + text |
| `src/area.ts` | Measures the area in characters and assigns XS / S / M / L / XL + "short" |
| `src/typography.ts` | Body size, column width, line height, heading sizes (spec section 3) |
| `src/rules/image.ts` | Figure sizing, side-by-side vs stacked (bisection solve) |
| `src/rules/table.ts` | Column min/max measurement, cost of each table variant, gravity column widths |
| `src/rules/code.ts` | Code font size, wrap vs scroll, collapse |
| `src/gravity.ts` | Paragraph gravity: word masses, field, origin, bond-aware line breaking |
| `src/rules/mediaGravity.ts` | Image mass, image + text candidates (stack / side / wrap) and their costs |
| `src/compose.ts` | Composition: Viterbi joint choice, relational gaps, pressure, grid widths, rhythm snapping |
| `src/interactive.ts` | Drag editing (mass overrides) and the on-page field overlay |
| `src/math.ts` | clamp, interpolate, bisect, linearPartition (gallery DP) |
| `src/metrics.ts` | Canvas text measurement and line counting |
| `src/render.ts` | Runs the rules per block and builds the DOM; logs every decision |
| `src/styles.ts` | Look and feel only (colours, borders). Sizes come from the solver |
| `src/mount.ts` | Public API, ResizeObserver, re-layout on resize / image load / font load |
| `playground/` | The test page and its sample markdown |

4. Run `npm test`. If you changed a rule on purpose, update or add a test in `tests/`.

## 6. Use it in your own project

```bash
npm run build                    # creates dist/fluid-markdown.js
npm install ../path/to/fluid-markdown   # from your other project
```

```ts
import { createFluidMarkdown } from 'fluid-markdown';

const view = createFluidMarkdown(document.getElementById('answer')!, markdownText, {
  config: { text: { targetChars: 60 }, images: { float: 'never' } }, // optional overrides
  onLayout: (info) => console.log(info.area.areaClass, info.typography.fontSize, info.decisions),
});

view.update(newMarkdown);   // e.g. on each streamed chunk
view.setConfig({ tables: { variant: 'scroll' } });
view.destroy();
```

The container can be any element. If it scrolls (`overflow-y: auto`), its own height is used as the screen height; otherwise the window height is used (`heightSource` in config).

## 7. Known limits in v0.1

- Raw HTML in markdown is removed (shown as text inline) for safety. No sanitiser-based allow-list yet.
- No syntax highlighting, math (KaTeX) or Mermaid yet.
- Show/hide uses fixed rules; the knapsack optimisation from the spec (6.6) is not implemented yet.
- "Keep heading with next screen" (spec 6.1 vertical breaking) is not implemented yet; it matters for paged / slide output more than for scrolling.
- Composition links only neighbouring choices (first-order chain); galleries do not snap to the line grid because justified rows must fill the width exactly.
- Streaming re-renders the whole document per chunk (fine for normal answer sizes).
- Gravity line breaking applies only to top-level paragraphs without images; lines are fixed until the next resize.
- All numbers (including gravity weights) are starting defaults, not validated by user testing.
