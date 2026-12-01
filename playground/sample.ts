// Sample markdown that exercises every rule. Images are generated SVGs so the playground works offline.

function svg(w: number, h: number, label: string, color: string): string {
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<rect width="100%" height="100%" fill="${color}"/>` +
    `<text x="50%" y="50%" font-family="sans-serif" font-size="${Math.max(10, Math.min(w, h) / 8)}" fill="#fff" text-anchor="middle" dominant-baseline="middle">${label} ${w}x${h}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

function badge(label: string, color: string): string {
  const w = 14 + label.length * 7;
  const s = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20"><rect width="100%" height="100%" rx="3" fill="${color}"/><text x="50%" y="14" font-family="sans-serif" font-size="11" fill="#fff" text-anchor="middle">${label}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(s);
}

const longCode = Array.from({ length: 40 }, (_, i) => `  step${i + 1}: process(item${i + 1}) // line ${i + 1}`).join('\n');
const bigRows = Array.from({ length: 30 }, (_, i) => `| ${i + 1} | Item ${i + 1} | ${(i * 37) % 100} | ${i % 3 === 0 ? 'Yes' : 'No'} |`).join('\n');

export const SAMPLE = `# Lorem ipsum dolor

![lorem](${badge('lorem ipsum', '#2da44e')}) ![ipsum](${badge('dolor sit', '#0969da')}) ![amet](${badge('consectetur', '#8250df')})

Lorem ipsum dolor sit amet, **consectetur adipiscing** elit, sed do eiusmod tempor incididunt ut *labore et dolore* magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Inline \`code\`, ~~strikethrough~~ and [a lorem link](https://example.com) all sit in this paragraph.

A bare long URL sits on its own line: https://example.com/lorem/ipsum/dolor/sit/amet/consectetur/adipiscing/elit/sed/do/eiusmod/tempor/incididunt.md

> Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.

## Lorem ipsum

### Dolor sit amet

#### Consectetur adipiscing

##### Elit sed do

###### Eiusmod tempor

## Lists

- Lorem ipsum dolor sit amet
- Consectetur **adipiscing** elit
  - Sed do eiusmod tempor
    - Incididunt ut labore
      - Dolore magna aliqua
1. Ut enim ad minim
2. Veniam quis nostrud

- [x] Lorem ipsum dolor
- [ ] Sit amet consectetur

## Image next to text

![Lorem portrait](${svg(600, 800, 'Lorem', '#2f6f9f')})

Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.

## Text wrapping around an image

![Lorem square](${svg(500, 500, 'Ipsum', '#1f7a7a')} "Lorem ipsum")

Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Curabitur pretium tincidunt lacus. Nulla gravida orci a odio. Nullam varius, turpis et commodo pharetra, est eros bibendum elit, nec luctus magna felis sollicitudin mauris. Integer in mauris eu nibh euismod gravida. Duis ac tellus et risus vulputate vehicula. Donec lobortis risus a elit. Etiam tempor. Ut ullamcorper, ligula eu tempor congue, eros est euismod turpis, id tincidunt sapien risus a quam.

## A wide image

![Lorem banner](${svg(1600, 600, 'Dolor', '#8a5a2b')} "Lorem ipsum dolor sit amet")

## A gallery

![One](${svg(800, 600, 'One', '#3b7d4f')})
![Two](${svg(600, 800, 'Two', '#6b3b7d')})
![Three](${svg(1200, 600, 'Three', '#7d3b3b')})
![Four](${svg(700, 700, 'Four', '#3b5f7d')})
![Five](${svg(900, 600, 'Five', '#7d6b3b')})

![](${svg(1200, 300, 'Lorem', '#999999')})

## Tables

| Name | Note |
|------|----:|
| Lorem | 31 |
| Ipsum | 27 |

| Item | Description | Status | Owner | Notes |
|---|---|---|---|---|
| Lorem | Ipsum dolor sit amet, consectetur adipiscing elit | Done | Sit Amet | Sed do eiusmod |
| Ipsum | Dolor sit amet, consectetur adipiscing elit sed | In progress | Dolor Sit | Tempor incididunt |
| Dolor | Sit amet, consectetur adipiscing elit sed do | Done | Amet Elit | Labore et dolore |

| A | B | C | D | E | F | G | H | I | J |
|---|---|---|---|---|---|---|---|---|---|
| lorem | ipsum | dolor | sit | amet | elit | sed | do | eiusmod | tempor |

| # | Item | Score | Active |
|---|------|------:|--------|
${bigRows}

## Code

\`\`\`js
const result = lorem(ipsum, dolor, sit);
\`\`\`

\`\`\`bash
$ echo lorem ipsum dolor sit amet --consectetur --adipiscing --output ./tmp/lorem
\`\`\`

\`\`\`yaml
${longCode}
\`\`\`

<div onclick="alert('x')">Lorem ipsum dolor sit amet.</div>

---

Lorem ipsum dolor sit amet, consectetur adipiscing elit.
`;
