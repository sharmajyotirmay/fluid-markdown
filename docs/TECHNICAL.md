# fluid-markdown: technical description (v0.9)

This document explains how the engine works today, for an engineer who wants to change it. It covers the pipeline in order, the data passed between steps, every formula with its default values, and where each piece lives in the code. All numbers are defaults from `src/config.ts` and can be overridden at runtime.

**Status:** TypeScript library with a Vite playground; 110 unit tests (vitest). The only runtime dependency is `marked` (CommonMark + GFM lexer).

---

## 0. Coverage: one model for every element (v0.8)

From v0.8, every text and image element is a body in the same gravity model. When `gravity.enabled` is on:

| Element | Mass | Gravity line breaks | Drag | Field and origin | Layout effect of mass |
|---|---|---|---|---|---|
| Paragraph (top level) | words | yes, at the column width | words | yes | gap after it ×clamp(0.8, √(m/avg), 1.4) |
| Paragraph in a list item, quote, card or beside an image | words | yes, **at its container's real width** | words | yes | line breaks |
| Wrapped text (image floated beside it) | words | no: the line length changes mid-paragraph, so the browser flows the word objects | words | yes | image placement cost |
| List | sum of its items | (items' paragraphs) | words | yes | gap above item i = 0.2 lh × clamp(0.8, √(m_i/avg item), 1.4) |
| Table cell | words | yes, at column width − padding, if the text wraps | words | yes | its words add to the column mass → column widths |
| Table header | words × 1.5 | no | the whole column | no | column widths (water-filling) |
| Table as cards | words | no (browser) | words | yes | column mass picks the card title |
| Image beside text | importance × area | n/a | up/down = mass, sideways = place | n/a | placement candidates (stack/side/wrap) |
| Standalone figure | importance × area | n/a | up/down = mass | n/a | width budget × min(1, √k), height cap clamp(0.2, 0.6√k, 0.9) of the screen |
| Gallery image | importance × area | n/a | up/down = mass | n/a | row target height × √(max k in the row): heavy images get taller rows with fewer neighbours |
| Inferred card | words | yes, at card width | words | yes | line breaks |
| Heading | counts in document statistics | no | no | no | none yet |

**Width context.** The renderer carries `ctx.width`, the width available to text at the current nesting level. Lists subtract their indent (and the checkbox for task items), quotes subtract padding and border, inferred cards use `(measure − gaps)/k − padding`, the text beside an image uses `measure − image − gap`, and table cells use their column width. Every paragraph is broken at its own width, so gravity no longer stops at the top level.

**Keys.** Each object has a stable key, so drag edits survive re-layout:
- word: `blockPath:wordIndex`
- table cell word: `table.r<row>.<col>:<word>`
- image: `blockPath`
- gallery image: `galleryPath.g<i>`
- column: `table:<col>`

---

## 1. The pipeline at a glance

```
source text
  │ 0a. HTML image normalisation        src/htmlImages.ts
  │ 0b. Structure inference             src/infer.ts
  ▼
segments (markdown text | card groups)
  │ 1. Parse to blocks + promotion      src/model.ts
  ▼
Block[]
  │ 2. Measure the area                 src/area.ts
  │ 3. Typography solve                 src/typography.ts
  │ 4. Document statistics (tf-idf)     src/gravity.ts  documentStats()
  │ 5. Composition plan (Viterbi)       src/render.ts   planComposition(), src/compose.ts
  │ 6. Per-block rules + DOM            src/render.ts   renderBlock()
  │      paragraphs  → gravity line breaking        src/gravity.ts
  │      image+text  → placement candidates         src/rules/mediaGravity.ts, rules/image.ts
  │      tables      → variant + column widths      src/rules/table.ts
  │      code        → size / wrap / collapse       src/rules/code.ts
  │      galleries   → justified rows               src/math.ts linearPartition()
  │      cards       → column count                 src/render.ts cardColumns()
  │ 7. Relational spacing + pressure    src/compose.ts relationGap(), pressure()
  ▼
DOM + decision log
  │ 8. Re-layout loop                   src/mount.ts (ResizeObserver, image load, font load)
  │ 9. Drag editing (optional)          src/interactive.ts
```

Every step writes a `LayoutDecision { path, block, decision, reason }` to the decision log. The playground's Decisions tab shows the log, so every layout choice can be traced to a rule and its numbers.

**Public API** (`src/mount.ts`):

```ts
const view = createFluidMarkdown(container, markdown, { config, bodyFont, monoFont, onLayout, interactive });
view.update(md); view.setConfig(partial); view.relayout(); view.setInteractive(on, { overlay });
view.overrides; view.resetEdits(); view.destroy();
```

---

## 2. Step 0: input normalisation

### 0a. HTML images (`src/htmlImages.ts`)

AI answers often send `<img src=… width="104" …>` instead of `![alt](src)`, sometimes entity-escaped (`&lt;img …&gt;`).

- `unescapeHtmlImages(md)` runs outside code fences. It turns `&lt;img…&gt;` back into `<img …>` and removes escaped comments.
- `parseAttributes` is an attribute tokenizer that handles quoted, single-quoted and unquoted values and decodes entities. `imageFromAttributes` reads **only** `src`, `alt`, `title`, `width` and `height`. `style`, `onerror` and everything else are dropped, so HTML is never injected.
- `width`/`height` become `hintWidth`/`hintHeight`, a maximum display size (`auto` is ignored). `alt` falls back to `title`.
- `imagesFromHtml(html)` returns the images when an HTML block holds only `<img>` tags and comments, `[]` when it holds only comments, and `null` when it holds other HTML. Other HTML is rendered as escaped text.

### 0b. Structure inference (`src/infer.ts`)

Some answers show their structure only by how the lines look: short lines as headings, tab-separated rows as tables, "name + `4.9 (84.6K) · Hospital · Open · address`" as place cards. Markdown joins consecutive lines into one paragraph, which destroys that structure. This step rebuilds it.

**1. Tab entities.** `&#x9;`, `&#9;`, `&Tab;` and double-escaped `&amp;#x9;` are replaced with `\t`.

**2. Mode decision.** It computes the share of non-blank lines that use markdown syntax:

```
markdownShare = lines matching (# , - , * , 1. , > , |…|, ```, ![, [x]:, **…**, [..](..), `..`) / non-blank lines
lineMode      = mode = 'always'  or  (mode = 'auto' and nonBlank ≥ 3 and markdownShare ≤ 0.15)
```

In line mode every line is its own block. Otherwise the markdown is left alone, and only the safe local fixes run: tab tables and coordinate lists.

**3. Pasted-text repair (line mode only).**
- HTML entities are decoded (`&amp; &lt; &gt; &quot; &nbsp; &#…;`).
- `restoreSpaceTables` handles tables whose tabs became runs of spaces. A line's cells are its parts split at 2+ spaces or a non-breaking space. A run of consecutive lines with the same cell count `n` becomes a table when `rows ≥ 2 and n ≥ 3`, or `rows ≥ 3 and n = 2`. A single double space in prose does not qualify.

**4. Line classification** (`classifyLine`). The first rule that matches wins:

| Role | Test |
|---|---|
| `tabRow` | contains a tab, ≥ 2 non-empty cells, and does not start with a tab or 4 spaces (that would be indented code) |
| `markdown` | starts with markdown block syntax |
| `coord` | `(lat, lon)` with ≥ 3 decimals |
| `meta` | split on ` · `: ≥ 3 parts, or ≥ 2 parts with a rating first (`4.9 (84.6K)`) |
| `kv` | `Label: value`; label ≤ 5 words, Title Case share ≥ 0.5, not `http(s)` |
| `lead` | `Short Title Phrase. Sentence…`; phrase 2–6 words, Title Case share ≥ 0.75, rest ≥ 20 chars |
| `headingLike` | ≤ 80 chars, ≤ 12 words, no `.!?;,:` at the end, starts with a capital letter or digit |
| `prose` | everything else |

Heading score: `h = 0.55 · titleCaseRatio + 0.45 · (1 − length/80)`, where `titleCaseRatio` is the share of words (ignoring small words such as *a, of, in, &*) that start with a capital letter or digit.

**5. Sequence reading.** A line's role depends on its neighbours:

- **Card start:** a `headingLike` or `prose` line ≤ 80 chars whose next non-blank line is `meta`. The card body is everything up to the next card start, heading, tab row, coordinate or markdown line. Body `kv` lines become a list `- **Label:** value`.
- **Meta parsing:** the first part becomes `rating {value, count}` if it matches. The last remaining part becomes `address` when there are 2+ parts and it is not a status. A part matching `open / closed / opens … / closes …` becomes `status`. The rest become `tags`.
- **Heading:** a `headingLike` line with `h ≥ 0.55` that is not a card start and has something after it. Its depth is `h3` when an `h2` has already appeared and the next block is coordinates or a card; otherwise `h2`.
- **Coordinates:** a run of `coord` lines is counted against the cards that follow (up to the next heading). If the counts match, they are paired in order (`card.geo`, rendered as a Map link to OpenStreetMap). If not, they become a list of map links.
- **Tab runs:** 2+ rows become a GFM table with the first row as the header. `|` in cells is escaped, and short rows are padded.
- **`kv` runs:** 2+ lines become a list; a single line becomes a paragraph with a bold label.
- **`lead`:** becomes `**Phrase.** rest`.
- **Tidying:** `\s+([.,;:!?])` before whitespace becomes the bare punctuation mark. This cleans up spaces left behind by stripped citations.

**Output:** `InferenceResult { lineMode, markdownShare, segments: (markdown | cards)[], decisions }`. The decisions go into the log as `infer:*`.

---

## 3. Step 1: blocks (`src/model.ts`)

`parseDocument(md, inferConfig)` runs step 0 and lexes each markdown segment with `marked` (GFM). It maps card segments to `cards` blocks and returns `{ blocks, inference }`.

```ts
type Block =
  | heading{depth,tokens,text} | paragraph{tokens,text} | list{ordered,start,items[{task,checked,blocks}]}
  | blockquote{blocks} | code{lang,text} | table{header,rows,align} | hr | html{raw}
  | figure{image} | gallery{images} | mediaText{image, paragraph, more: Block[]}
  | cards{cards: { title, titleTokens, rating?, tags, status?, address?, geo?, body: Block[] }[]};
ImageRef = { src, alt, title?, href?, hintWidth?, hintHeight?, fromHtml? }
```

**Promotion** (`promote`):
- A paragraph with only images becomes a `figure` (1 image) or a `gallery`. Consecutive figures and galleries merge into one gallery.
- A `figure` followed by a paragraph becomes `mediaText`.
- If the image is a **thumbnail** (`hintWidth ≤ 240`), up to 8 following paragraphs of ≤ 320 chars join `more`. Together they form one media-object card: thumbnail, title, badge and details.
- Comment-only HTML is dropped.

---

## 4. Steps 2–3: area and typography

**Area** (`src/area.ts`). The engine thinks in characters, not pixels, so the classes follow the font. `c` is the average character width in em, measured on canvas (`src/metrics.ts`); `R` is the root font size.

```
C0 = W / (c · R)                 characters per line at the root size
class: XS < 30 ≤ S < 60 ≤ M < 110 ≤ L < 180 ≤ XL
short = H / (R · 1.6) < 15 lines
```

**Typography** (`src/typography.ts`):

```
f        = clamp(R, W / (66 c), 1.25 R)                 body size: aim for 66 chars/line
f        = max(R, min(f, H / (15 · lh(f))))             height guard: keep ≥ 15 lines visible
measure  = min(W, 75 · c · f)                           column never exceeds 75 chars; extra width is margin
cpl      = measure / (c f)
lh       = lerp(cpl; 40→75; 1.35→1.6)                   longer lines need more leading
r        = lerp(C0; 30→180; 1.15→1.30)                  heading ratio grows with space
h1..h6   = f · r^[4,3,2,1,0,0]
s        = f · lh                                        the spacing unit ("1 lh")
```

---

## 5. Step 4: the weight (mass) model (`src/gravity.ts`)

Every word is a body with a mass:

```
m = lexical × info × emphasis × position × repeat
```

| Factor | Formula (defaults) |
|---|---|
| lexical | stop word: 0.2. Otherwise `min(2.5, 1 + 0.15 · max(0, len − 3))`. ×1.5 for a capitalised word that is not at a sentence start (proper noun). ×1.4 for a word with a digit. **Money or percent** (`₹30,000`, `$5`, `12%`): `max(lexical, 1) × 1.7`, which replaces the digit boost |
| info (v0.7) | `clamp(0.7, (idf / mean idf)^1, 1.6)` with `idf = ln(1 + N / df)`, where N is the number of text units (paragraphs, headings, table rows, list items, cards) and df is how many units contain the word. It is 1 for stop words, entities, or documents with < 3 units |
| emphasis | ×2 bold, ×1.5 italic, ×1.5 code, ×1.3 link (multiplicative) |
| position | `1 + 0.6 · e^(−index/12)` (primacy), ×1.25 for the first content word of a sentence |
| repeat | `1 + 0.3 · (count in paragraph − 1)`, the tf part of tf-idf |

**Entities (v0.7).** A number followed by a unit (`years, months, mm, diopters, reviews, …`) gets `joinNext = 4`. In `number – number` or `number to number`, both links get `joinNext = 4`. This multiplies the bond across that gap (below), so line breaks avoid splitting entities.

**Field.** Each body sits at its laid-out position. The potential at a point is

```
dx' = dx / (1 + 0.6)   if the point is ahead of the body in reading direction  (directional pull)
d²  = dx'² + dy² + ε²,  ε = 1.2 em
Φ   = Σ m ε² / d²   (inverseSquare, default)    or    Σ m ε / d   (inverse)
```

The **origin** of a paragraph is its centre of mass, `Σ m·x / Σ m`. The anchor word is the body nearest to it.

**Gravity line breaking.** This is Knuth–Plass-style dynamic programming over break points `i → j`:

```
cost(line) = 300 · slack²                     (raggedness; 0 for the last line)
           + 12 · bond(w_{j−1}, w_j) / avgMass² (breaking between bound words)
           + widow                            (last line < 1/3 full: 60 · (1/3 − fill) · 3 · min(2, lineMass / 2avgMass))
           + 15                               (per line, so gravity does not add lines lightly)
bond(a, b) = m_a · m_b · (0.25 if a ends a sentence or with , ; : else 1) · joinNext_a
```

The greedy layout is computed alongside it and logged for comparison.

**Spacing.** The gap after a paragraph is multiplied by `clamp(0.8, √(m_paragraph / m_average), 1.4)`.

---

## 6. Step 5: composition (`src/compose.ts`, `planComposition` in `src/render.ts`)

Blocks are not decided alone. The top-level image+text and table blocks form a **chain**, and each has options with local costs: media placements from §7, and table variants from §8.

```
minimise  Σ local(choice_k) + Σ pair(choice_{k−1}, choice_k) · e^(−(blocks between)/2)
pair: two large images on the same side            → 3   (zig-zag preferred)
      two thumbnails with different placements     → 3   (a list of cards should look identical)
      two tables in different families            → 0.4 (cards vs columns: natural/squeezed/scroll)
```

This is solved exactly by **Viterbi** in `O(n·k²)`. The plan, and whether it overrode a block's local best, is logged per block.

**Grid.** An image beside text takes a width from `{1/4, 1/3, 2/5, 1/2, 3/5, 2/3, 3/4} × column` within its allowed range. **Rhythm:** an image's height snaps to a whole number of line heights when that changes the width by ≤ 6%.

---

## 7. Images (`src/rules/image.ts`, `src/rules/mediaGravity.ts`)

**Display size.** `sizeOf` returns the natural size capped by the HTML hints. A figure is never upscaled, never wider than the column, and never taller than `0.6 · H`.

**Image + text.** Candidates are generated for each mode (`stack`, `side-start`, `side-end`, `wrap-start`, `wrap-end`) and for 8 widths (or the grid widths). Text is flowed around the image, then each candidate is scored:

```
importance q   = 0.3 if no alt (decorative), else (1 + 0.1 · min(10, alt words)) · 1.3 if title · 1.2 if link · drag multiplier
image mass     = q · (w·h / lh²) · 0.15
read    = 4 · (10 · mean ragged² + 10 · max(0, (55 − minCharsBeside)/55)²)
space   = 1 · emptyArea / (M · lh)                        empty area beside or under the image
jump    = 2 if wrapped text changes line length mid-paragraph
balance = 0.5 · 100 · ((centre of mass x − M/2)/M)²       combined image + text centre of mass
height  = 1 · 10 · totalHeight / H
size    = 1 · 10 · q · max(0, 1 − w/desiredW)²              important images should not shrink
infeasible: text beside < 45 chars/line (thumbnails: 20), or image < min(200px, desired width)
```

The cheapest feasible candidate wins, unless composition or a drag fixes the placement. Without gravity, the classic rule (`decideMediaText`) applies: side-by-side if the text keeps ≥ 45 chars, with the width solved by bisection so the image height matches the text height.

**Gallery.** Justified rows by linear partition. A row with aspect ratios `aᵢ` has height `h = (W − gap·(k−1)) / Σaᵢ`. Rows are chosen to minimise `Σ ln(h_row / (target·√max kᵢ))²` (k = drag mass multiplier, 1 by default), where `target = min(clamp(120, H/3, 320), 0.75 · measure)`. Small images (≤ 40px tall) stay as an inline badge row.

---

## 8. Tables (`src/rules/table.ts`)

Each column is measured on canvas: `min` (longest word) and `max` (longest cell on one line), with the header in bold and padding plus slack included. Then the variant costs are computed:

```
natural  = 0                                   if Σmax ≤ M
squeezed = mean(max_j / w_j − 1) + 2 · #(w_j < 13 chars and max_j > 26 chars)     if Σmin ≤ M
cards    = 1 + 0.25 n + 2 · min(1, M / Σmax)   if n ≤ 6
scroll   = 3 · clamp(1, Σmin / M, 2)
```

The cheapest wins, or composition chooses.

**Column widths (gravity, water-filling).** Every column starts at `min`. The spare width is poured in with shares `∝ (max_j − min_j) · (mass_j / avgMass)^1`. A column that reaches `max` closes, and its leftover flows to the others. Column mass is the sum of word masses, with header cells ×1.5.

**Card title column:** the column whose cells are ≥ 60% bold or link. Failing that, the short column (≤ 4 words per cell) with the highest mass per word, **excluding** columns where ≥ 50% of words are numbers or prices. A title names a row; a price is a value.

**Collapse:** a table with more than 20 rows on XS and S areas (50 on larger areas) is collapsed behind "Show more".

---

## 9. Code and cards

**Code** (`src/rules/code.ts`):
- `size = clamp(0.8f, M / (longest · c_mono), 0.95f)`.
- If the longest line still does not fit: prose-like languages (`'' text sh bash console log …`) wrap, others scroll.
- Blocks are collapsed after `max(12, 0.6 · screen lines)` lines, unless fewer than 4 lines would be hidden.

**Inferred cards** (`cardColumns`):

```
cardMin = 28 chars · charPx + 2 · padding
kmax    = clamp(1, floor((M + gap) / (cardMin + gap)), min(3, n))
k       = argmin over 1..kmax of (empty slots in last row)/k − 0.01k      → 4 cards: 2×2, not 3+1
```

Each card shows the title, a ★ rating, tag chips, a green or red status pill, and the address with a Map link. Its body blocks are rendered with the normal rules.

---

## 10. Step 7: spacing (`relationGap`, `pressure`)

With composition on, each pair of neighbours gets one gap, in line heights, from their relation:

| Relation | Gap (lh) |
|---|---|
| before h1…h6 | 2.25, 1.75, 1.4, 1.2, 1, 1 |
| after a heading | 0.4 |
| paragraph ending with `:` before a list or media | 0.4 |
| around media (figure, gallery, image+text, table, code, quote, cards) | 1 |
| thematic break | 1.5 |
| body text | 0.75 |

**Pressure** scales all gaps to the document's length. `r = content height / screen height`:

```
p = 1.15 if r ≤ 1;  0.8 if r ≥ 4;  otherwise lerp on ln r / ln 4
```

Body gaps use `p`. Section gaps use `√p`, so sections stay visible. This is applied through CSS variables after a first layout pass.

---

## 11. Step 8: the layout loop (`src/mount.ts`)

- A `ResizeObserver` on the container triggers re-layout, coalesced to one per animation frame.
- An image's `load` event records its natural size and re-lays out, because sizes are unknown until then.
- `document.fonts.ready` triggers re-measurement, because character widths change.
- `heightSource: 'auto'` uses the container's height when the container scrolls (`overflow-y: auto | scroll`), otherwise the viewport height.
- `update(md)` re-parses, including inference. `setConfig` re-parses only if `infer` changed.

---

## 12. Step 9: drag editing (`src/interactive.ts`)

Words carry `data-fmd-word="path:index"` and a `data-m` mass. Images carry `data-fmd-image` and table headers carry `data-fmd-col`. Dragging writes **multipliers** into `Overrides { words, images, columns }`, then re-lays out live:

- **Vertical drag:** `k = clamp(0.1, k₀ · 2^(−dy/80), 12)` (×2 per 80px up).
- **Image dragged sideways:** released over the left, middle or right third of the column, it is placed first, above the text, or last.
- **Double-click:** resets that object.
- **Overlay canvas:** draws each paragraph's field and its origin ⊕.

Because edits are multipliers on the model's masses, every rule and constraint still applies.

---

## 13. Configuration map

| Key | What it controls |
|---|---|
| `text`, `headings`, `areas`, `lists` | typography solve, spacing, area classes |
| `images` | max height share, side-by-side minimums, thumbnails, gallery targets, float mode |
| `tables` | variant costs, minimum column chars, collapse thresholds, forced variant |
| `code` | size range, wrap languages, collapse |
| `gravity` | word mass weights, field, line-breaking weights, `infoWeight`, `money`, `entityBond`, `media` weights, table column `exponent` |
| `compose` | on/off, `alternateSides`, `tableConsistency`, grid fractions, rhythm, gaps, pressure range |
| `infer` | `mode` (auto/always/never), `maxMarkdownShare`, `headingThreshold`, `maxHeadingChars`, `maxLabelWords`, `tidySpaces` |
| `cards` | `minChars`, `maxColumns` |

`gravity.enabled` and `compose.enabled` are off by default. With them off, the engine uses the classic rules (typography, table variants, side-by-side solve) without mass.

---

## 14. Tests and fixtures

- **Tests** (110): `tests/{math, typography, rules, gravity, media-table-gravity, compose, html-images, infer, flow}.test.ts`.
- **Fixtures:**
  - `fixtures/ai-answer-html-images.md`: HTML thumbnails, comment, badge, wide table.
  - `fixtures/ai-answer-plain-text.md`: plain-text answer with headings, coordinates, place cards, tab table and lead phrases.
- The inference tests run the plain-text answer five ways: with real tabs, with `&#x9;`, with `&amp;#x9;`, with runs of spaces and with non-breaking spaces. The first four must give the same block structure, and the non-breaking-space version must give the same 6-row table.

## 15. Known limits

- Tabs that became **single** spaces cannot be recovered as columns.
- Heading depth in plain text is inferred from position only: h2, or h3 directly above cards or map points. Deeper hierarchies flatten.
- All weights are tunable defaults chosen by reasoning and visual checks, not fitted to reading data. A next step would be to fit them from user edits (the drag overrides are exactly that signal).
- Headings are not yet bodies of their own (no drag, no field). Text wrapped around a floated image uses the browser's line breaking.
- Dragging one word in a long table column changes that column's width only a little, because the column's mass is the sum of all its cells. Drag the header for a strong effect.

## 16. Airflow: text around a dragged obstacle (v0.9, `src/flow.ts`, demo `flow.html`)

This is the same model as paragraph gravity, with lines replaced by **segments**.

**Geometry.** An obstacle `{shape, x, y, w, h, radius?, rows?}` grown by margin `m` (a Minkowski sum) blocks an interval of the band `[y0, y1]`:

```
ellipse   hw(dy) = (w/2 + m) · √(1 − (dy / (h/2 + m))²)
rounded   R = min(r + m, w/2 + m, h/2 + m);  hw = w/2 + m            if |dy| ≤ h/2 + m − R
                                             w/2 + m − R + √(R² − t²) else,  t = |dy| − (h/2 + m − R)
rect      hw = w/2 + m
band      convex shapes: evaluate at y* = clamp(cy, y0, y1)  (the widest point inside the band)
alpha     union over pixel rows in [y0 − m, y1 + m] of [x + left·w − m, x + right·w + m]
```

`alphaRows` reads the opaque extent of each pixel row of the image (alpha > 24) from a 200px-wide canvas copy.

**Segments.** For each line, the free segments are `[0, W]` minus the merged blocked intervals. A segment narrower than `minSegment` (default 8 chars) is dropped. Each segment is tagged `full | left | middle | right`. Lines are generated until their capacity exceeds 1.6 × the text width plus one line, and they pass every obstacle.

**Breaking (gravity).** `best[k][i]` is the minimum cost with segments `0..k−1` decided and words `0..i−1` placed. Transitions:

```
fill segment k with words i..j−1 (fits, or a single overlong word on a full line):
   300·slack² (not on the last) + 12·bond(w_{j−1}, w_j)/avg² (not on the last) + widow + 0.6·15
skip segment k (leave it empty):  1.2 · 300      (only when nothing fits)
finished (i = n):                 carried forward at no cost
```

The cost is `O(K · n · w)`, where w is the number of words per segment. On the demo paragraph (209 words), one layout takes about 3–12 ms. A full frame, including moving the word elements and drawing the overlay, takes a median of 3.7 ms and at most 8.8 ms in headless Chrome. **Greedy** fills each segment as far as it goes.

**Alignment.** `start`. `justify`: every non-final segment is filled exactly. `hug`: a left segment is right-aligned so the text hugs the obstacle from both sides.

**Rendering (demo).** One absolutely positioned span per word, moved with `transform`, with a 140 ms transition, so the words glide like a flow around the obstacle.

**Known limits.**
- With the obstacle in the middle, each line reads left part then right part (magazine style). On narrow columns, that jump costs reading comfort.
- The margin is constant: there is no "wake" or soft field yet.
- Image outlines from other websites cannot be read (the browser blocks it), so they fall back to the bounding box.
- The demo is one paragraph. Obstacles are not yet part of the markdown renderer (a figure would need a position inside its paragraph).
