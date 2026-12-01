# fluid-markdown: project description (v0.9)

## What it is

fluid-markdown is a TypeScript library that renders markdown so that every element (headings, paragraphs, lists, links, images, tables, code) adapts to the exact width and height of the container it lives in. All of these decisions are worked out by formulas, not hand-picked breakpoints. It ships with three browser pages for testing and tuning: the layout playground, the paragraph gravity visualiser and the images & tables lab.

## The problem it solves

Markdown from language models, scrapers and documentation tools is shown in many places: chat panels, phones, sidebars, laptops, TVs. Today each app hand-tunes CSS for each screen size, and things still go wrong: lines too long to read, wide tables overflowing a phone, images taller than the screen, code blocks breaking the layout. Teams that scrape or generate content spend most of their effort on this UI work.

The goal of this project is to make that work unnecessary. You give the library markdown and a container, and it works out a readable, balanced layout for any size, from research-backed rules that every team can customise per tag.

## Research it builds on

- **Line length:** about 45 to 75 characters per line, ideally about 66 (Bringhurst; Nanavati & Bias 2005). Below about 13 characters per line, reading speed collapses (Atilgan, Xiong & Legge, PNAS 2020).
- **Fluid sizing:** linear interpolation clamped between a minimum and a maximum (the Utopia `clamp()` method), measured against the container instead of the whole window.
- **Line breaking:** Knuth–Plass (TeX) models text as boxes, glue and penalties, and uses dynamic programming to choose the best breaks for a whole paragraph.
- **Layout by constraints:** the Cassowary solver (used by Apple Auto Layout), justified photo galleries (Flickr's linear partition), and Gestalt proximity (related things sit closer together).
- **What was missing as of late 2026:** no single model that uses both width *and* height, no automatic choice of table layout on narrow screens, and no standard way to customise each tag.

The full survey is in the first research document of this project.

## How it works: the pipeline

1. **Parse** the markdown (CommonMark + GitHub extensions) into blocks. An image alone in a paragraph becomes a *figure*. Several images in a row become a *gallery*. An image followed by a paragraph becomes an *image + text* pair.
2. **Measure the area** in characters, not pixels: C₀ = width ÷ (average character width × base font size). From that it picks a size class: XS (watch), S (phone), M (tablet), L (laptop) or XL (wide desktop). A *short* flag is set when fewer than 15 lines fit on screen.
3. **Solve base typography:**
   - font size f = clamp(base size, width ÷ (66 × character width), 1.25 × base size)
   - text column width = min(width, 75 characters), so extra width becomes margin
   - height guard: on short screens the font shrinks toward the base size so about 15 lines stay visible
   - line height grows from 1.35 at 40 characters per line to 1.6 at 75
   - heading sizes are f × rⁿ, where the ratio r grows from 1.15 on small screens to 1.30 on large ones
4. **Apply the rules for each element** (described below).
5. **Compose the document.** Choices are made together, spacing depends on neighbouring pairs, and sizes snap to a grid (v0.4).
6. **Render to the page**, and lay out again automatically whenever the container is resized, an image loads or the fonts finish loading.

## Built-in rules for each element (v0.1)

| Element | Rule |
|---|---|
| Paragraph | Text column of about 66 characters per line; `text-wrap: pretty` where the browser supports it |
| Lists | Indents are capped at 25% of the column. On XS, nesting deeper than 2 levels stops indenting |
| Links | Long bare URLs are shortened to their domain on small screens. Tap targets are at least 24 px tall |
| Images | Never enlarged past their real size, never taller than 60% of the screen. Images with empty alt text are hidden on XS. Tiny images stay inline (badges) |
| Image + text | Side by side only if the text keeps at least 45 characters per line |
| Gallery | Justified rows near a target height, found by dynamic programming with a ratio-based (log) error |
| Tables | Each column is measured (min-content and max-content), then the cheapest of four layouts is chosen: natural, squeezed, cards or horizontal scroll. Long tables collapse behind "Show all" |
| Code | Font shrinks to 0.8× at most. Then code scrolls sideways, while shell output and logs wrap. Long blocks collapse |
| Raw HTML | Removed, for safety |

## The gravity model (v0.2 and v0.3)

**Every word is a planet with a mass:**

```
mass = lexical × emphasis × position × repeat
  lexical  : stop words 0.2; content words 1 + 0.15 per letter beyond 3 (max 2.5); ×1.5 names, ×1.4 numbers
  emphasis : ×2 bold, ×1.5 italic, ×1.5 code, ×1.3 link
  position : 1 + 0.6·e^(−index/12) (early words weigh more), ×1.25 first content word of a sentence
  repeat   : +0.3 for each extra occurrence (topic words)
```

**The field:** field(x, y) = Σ mᵢ·ε² ÷ (d² + ε²). In front of a word (along the reading direction) the distance is shrunk, so each word pulls further forward than backward.

**Origin:** the paragraph's origin is its centre of mass, Σ mᵢpᵢ ÷ Σ mᵢ. The anchor is the heaviest word close to the origin.

**Gravity line breaking:** each pair of neighbouring words has a bond, mₐ × m_b (weak across punctuation). The line breaks minimise:

raggedness + bonds cut + heavy last-line penalty + cost per line

so heavy phrases such as **language model** stay on one line. Heavier paragraphs also get a little more space after them (×0.8 to ×1.4).

**Images have mass too:** image mass = importance × area ÷ line-height² × density. Importance is 0.3 with no alt text, and grows with a description, a caption or a link. Five placements are tried at several widths:

- stack (image above the text)
- side by side, with the image first or last
- wrap, image first or last (text flows around the image, then continues full width below)

Each one is scored:

cost = read + space + jump + balance + height + size

where *balance* is how far the shared centre of mass of image and text drifts from the middle of the column. The cheapest placement wins.

**Tables:** the mass of a column is the sum of its cells' word masses, with the header counting extra. Spare width is shared out by "water-filling": each column's share is proportional to (how much more room it wants) × (its mass ÷ the average mass)^exponent. A column that reaches its full width closes, and its leftover share goes to the others. On phones, each card's title is the short column with the most mass per word.

## Composition (v0.4)

1. **Choices made together (Viterbi).** Image+text and table choices form a chain. Each option keeps its own cost, and neighbours add interaction costs: two images on the same side cost 3 (so they zig-zag), and neighbouring tables mixing cards with columns cost 0.4. Both fade with distance, as e^(−blocks between ÷ 2). Dynamic programming finds the exact cheapest combination.
2. **Spacing between pairs.** Each gap depends on the two blocks it separates:

   | Gap | Size in line heights |
   |---|---|
   | heading → its content | 0.4 |
   | paragraph ending with ":" → the list, table, code or image it introduces | 0.4 |
   | paragraph → paragraph | 0.75 |
   | around images, tables, code and quotes | 1 |
   | before h1 / h2 / h3 | 2.25 / 1.75 / 1.4 |

   A **pressure** step then scales all gaps to the document's length: ×1.15 for content shorter than one screen, down to ×0.8 for content longer than four screens. Section gaps use the square root of the pressure so they stay visible.
3. **Grid and rhythm.** Images beside text take widths of ¼, ⅓, ⅖, ½, ⅗, ⅔ or ¾ of the column. Image heights snap to whole lines, changing the width by at most 6%.

## Drag to edit (v0.5)

Every word, image and table column on the page is a draggable object. Dragging changes its mass, and the whole layout re-flows live while you drag:

- **Word:** drag up for heavier (×2 per 80 px), down for lighter. Line breaks, the paragraph's origin, spacing and any image beside it all update.
- **Image:** drag up or down to change its weight. Drag sideways and let go over the left, middle or right third of the column to place it first, above the text, or last.
- **Table header:** drag up or down to change how much spare width that column wins.
- **Double-click** an edited object to reset it.

**Show field** draws each paragraph's gravity field and origin on the page itself. Edits are multipliers on the model's own masses, so every other rule still applies.

## Images sent as HTML tags (v0.6)

AI answers and scraped pages often send images as HTML `<img>` tags (sometimes escaped as `&lt;img&gt;`) instead of markdown images. The engine now reads these safely: only `src`, `alt`, `title`, `width` and `height` are used, and nothing else from the tag reaches the page.

- A `width` hint is treated as the image's largest size.
- A small image (hint up to 240 px) followed by short lines becomes one **media card**: the thumbnail sits beside its title, badge and details, even on a phone, and a list of these cards stays consistent.
- HTML comments are hidden; a paragraph that is only inline code shows as a **badge**.
- On narrow screens, a table whose first column is bold names or links becomes cards titled by that column.

## Structure inference for plain-text answers (v0.7)

**The problem.** Some AI answers carry their structure visually rather than in markdown: a heading is a short line, a table is tab-separated, a place is a name line plus "4.9 (84.6K) · Hospital · Open · address". Markdown joins consecutive lines, so the sample collapsed into 8 large paragraphs. That meant no headings, no table and no cards, and the gravity model weighed a whole table as one paragraph.

**The approach.** Before parsing, every line is classified with simple features: coordinates, tab row, "·" meta line, "Label: value", "Lead phrase." and heading-like (scored on Title Case share and shortness). The lines are then read as a sequence, because a line's role depends on its neighbours. A short line followed by a meta line is a card title; followed by prose, it is a heading. Map points are paired with the cards below when the counts match. Line mode only switches on when at most 15% of lines use markdown, so normal markdown is untouched. Every inference is logged with its reason.

**Better weights.** Word mass now also includes:
- **Information:** tf-idf over the document's blocks, so words that are rare in this document weigh more.
- **Entities:** money and percentages weigh more, and a number binds to its unit or range so line breaks keep it together.

A table's card title is never a column of prices.

## One model for every element (v0.8)

The gravity model now covers the whole page, not just top-level paragraphs:

- **Paragraphs in lists, quotes, cards and beside images** are broken into lines at their own width.
- **List items** have masses that set their spacing.
- **Every table cell** is made of draggable words that feed its column's width.
- **Standalone and gallery images** have masses that set their size.

Drag to edit and the field overlay work on all of them.

## Airflow: drag an image into a paragraph (v0.9)

A demo page where you drag an image anywhere into a paragraph, and the words flow around it live on both sides, like air around an obstacle.

It is pure geometry plus the gravity line breaker:
- Each line is a band.
- The image, grown by a margin, blocks part of each band. The shape can be a box, rounded box, circle, or the picture's own transparent outline.
- The free segments are filled with words by a dynamic program that uses the same costs as paragraph gravity.

It runs in a few milliseconds per frame.

## How to use it

```bash
npm install
npm run dev      # playground at http://localhost:5173
npm test         # 110 unit tests
npm run build    # library in dist/
```

**Pages:**

- `/` — **Layout playground**. Size presets or drag-to-resize, live chips showing what the solver decided, a Decisions tab, a Config tab for editing values live, simulated streaming, and toggles for *Gravity paragraphs*, *Composition*, *Show composition*, *Drag to edit* and *Show field*.
- `/gravity.html` — **Paragraph gravity**. Live heat map, origin and anchor, mass table and weight sliders, with greedy and gravity line breaks side by side.
- `/lab.html` — **Images & tables lab**. Every image placement with its centres of mass and cost bars, plus classic and gravity table column widths side by side.

**In code:**

```ts
import { createFluidMarkdown } from 'fluid-markdown';
const view = createFluidMarkdown(container, markdown, {
  config: { gravity: { enabled: true }, compose: { enabled: true }, text: { targetChars: 60 } },
  onLayout: (info) => console.log(info.area.areaClass, info.typography.fontSize, info.decisions),
});
view.update(nextMarkdown);   // e.g. for each streamed chunk
```

**Customising:** every number lives in `src/config.ts` and can be overridden per call. Each rule has its own file:

| File | What it holds |
|---|---|
| `src/model.ts` | parsing |
| `src/area.ts` | size classes |
| `src/typography.ts` | base typography |
| `src/rules/table.ts` | tables |
| `src/rules/code.ts` | code blocks |
| `src/rules/image.ts` | images |
| `src/gravity.ts` | word masses and gravity line breaking |
| `src/rules/mediaGravity.ts` | image placement |
| `src/compose.ts` | composition |
| `src/interactive.ts` | drag editing and the on-page field overlay |
| `src/render.ts` | rendering and the decision log |

## Status and what is still open

**Done:** v0.1 (base engine and playground), v0.2 (paragraph gravity), v0.3 (gravity for images and tables), v0.4 (composition), v0.5 (drag to edit, live), v0.6 (images sent as HTML tags, media cards, badges), v0.7 (structure inference for plain-text answers, information and entity weights), v0.8 (one gravity model for every paragraph, list, table and image), v0.9 (airflow: text flowing around a dragged image). 110 tests pass, and the pages were checked in a browser at watch, phone and laptop sizes.

**Open:**

- All weights are starting values tuned by eye. They have not been tested with real readers, and there is no objective readability score yet.
- Keeping a heading on the same screen as what follows it (vertical Knuth–Plass), which matters most for paged or slide output.
- The knapsack calculation for what to collapse on the first screen. Fixed rules are used today.
- Syntax highlighting, math (KaTeX), diagrams (Mermaid), and a safe allow-list for raw HTML.
- Gravity line breaks apply only to top-level paragraphs without images.
- Composition links only neighbouring choices. Galleries do not snap to the line grid.
- Streaming re-renders the whole document for each chunk. There is no prediction of the final size to prevent layout shift yet.
- Dragging re-renders the whole document on every frame, which is fine for normal answers but will need incremental updates for very long documents.
- Only tested with Latin-script text. CJK, Indic and right-to-left scripts need their own research.
