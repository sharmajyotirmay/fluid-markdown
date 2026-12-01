# Changelog

All notable changes to this project. Versions follow [semantic versioning](https://semver.org/); before 1.0, minor versions may change behaviour.

## 0.9.0: Airflow

- **Text flows around a dragged image** (`src/flow.ts`, demo `flow.html`). Each line is a band. The image, grown by a margin, blocks part of each band; the shape can be a box, rounded box, ellipse or the image's own transparent outline. The free segments are filled by a dynamic program that uses the gravity costs, or by a greedy fill.
- Alignment options: start, justify, and "hug" (text hugs the shape from both sides).
- Smooth word motion, a "show the math" overlay, a second obstacle, and your own image.
- New exports: `flowText`, `freeSegments`, `blockedInterval`, `halfWidthAt`, `alphaRows`.

## 0.8.0: One model for every element

- Gravity line breaking for every paragraph, at its container's real width: list items, quotes, cards, and text beside images.
- Lists: item masses set the spacing between items.
- Tables: every cell word is a draggable body. Cell words feed column mass, and therefore column widths. Long cells get gravity line breaks.
- Images: standalone figures and gallery images have mass. Drag them to resize, and heavy gallery images get taller rows.
- Field overlay works in table cells and card values.

## 0.7.1

- Pasted plain text: tab entities (`&#x9;`, `&amp;#x9;`, `&Tab;`) and other HTML entities are decoded.
- Tables whose tabs became runs of spaces or non-breaking spaces are recovered.

## 0.7.0: Structure inference

- Plain-text AI answers are read line by line when they contain almost no markdown. The pass detects:
  - headings
  - tab-separated tables
  - place cards (name plus `4.9 (84.6K) · Hospital · Open · address`)
  - `Label: value` lines
  - map coordinates, paired with the cards
  - lead phrases
- New `cards` block, laid out in k columns chosen to leave the fewest empty slots.
- Word weights: information content (tf-idf over the document), money and percentage entities, and number + unit bonds.
- Table card titles never use a column of prices.

## 0.6.0: Images as HTML tags

- `<img>` tags (raw or entity-escaped) render safely. Only `src`, `alt`, `title`, `width` and `height` are read.
- Width hints cap the display size. Thumbnails become media cards together with the short lines that follow them.
- HTML comments are hidden, a paragraph that is only inline code becomes a badge, and card titles prefer bold or link columns.

## 0.5.0: Drag to edit

- Drag any word, image or table column to change its mass, and the layout re-flows live.
- Field overlay and origin marker on the page.

## 0.4.0: Composition

- Joint choices across the document (Viterbi): image sides zig-zag, and table variants stay consistent.
- Relational spacing, pressure, grid fractions for image widths, and rhythm snapping of image heights.

## 0.3.0: Gravity for images and tables

- Image + text candidates (stack / side / wrap) scored by read, space, jump, balance, height and size costs.
- Table column widths by water-filling, weighted by column mass. Card titles come from column mass.

## 0.2.0: Paragraph gravity

- Word masses, a directional field and the origin (centre of mass).
- Bond-aware Knuth–Plass line breaking. Gravity visualiser page.

## 0.1.0: Base engine

- Area measured in characters, typography solve (font size, measure, line height, heading scale).
- Table variants (natural / squeezed / cards / scroll), code sizing, wrapping and collapsing, figure sizing, justified galleries.
- Playground with device presets, streaming simulation and a decision log.
