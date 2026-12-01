import { describe, expect, it } from 'vitest';
import fixture from '../fixtures/ai-answer-html-images.md?raw';
import { parseMarkdown } from '../src/model';
import { imagesFromHtml, parseAttributes, unescapeHtmlImages } from '../src/htmlImages';


describe('HTML <img> tags', () => {
  it('reads src, alt/title and size hints, nothing else', () => {
    const [img] = imagesFromHtml('<img src="a.png" alt="" title="Clinic &lt; Home" width="104" height="auto" style="x" onerror="alert(1)" />')!;
    expect(img).toEqual({ src: 'a.png', alt: 'Clinic < Home', title: 'Clinic < Home', hintWidth: 104, hintHeight: undefined, fromHtml: true });
  });
  it('rejects HTML that is not only images', () => {
    expect(imagesFromHtml('<div><img src="a.png"></div>')).toBeNull();
    expect(imagesFromHtml('<!-- map:1 -->')).toEqual([]);
  });
  it('parses unquoted and single-quoted attributes', () => {
    expect(parseAttributes(`src=a.png alt='x y' width=50px`)).toEqual({ src: 'a.png', alt: 'x y', width: '50px' });
  });
  it('un-escapes &lt;img&gt; outside code fences only', () => {
    const md = '&lt;img src=&quot;a.png&quot; /&gt;\n\n```\n&lt;img src=&quot;b.png&quot; /&gt;\n```';
    const out = unescapeHtmlImages(md);
    expect(out).toContain('<img src="a.png"');
    expect(out).toContain('&lt;img src=&quot;b.png&quot;');
  });
});

describe('fixture: AI answer with HTML thumbnails', () => {
  const blocks = parseMarkdown(fixture);
  const media = blocks.filter((b) => b.type === 'mediaText') as any[];
  it('turns all 5 <img> tags into image+text media objects', () => {
    expect(media).toHaveLength(5);
    for (const m of media) {
      expect(m.image.hintWidth).toBe(104);
      expect(m.image.src).toMatch(/^data:image\/svg\+xml/);
    }
  });
  it('groups the title, badge and details paragraphs with each thumbnail', () => {
    expect(media[0].paragraph.text).toMatch(/^1\. Lorem/);
    expect(media[0].more.map((b: any) => b.text)).toEqual([
      'Dolor sit',
      'North ward · 4.9/5 (18092 reviews)',
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit sed do eiusmod.',
      '12 Lorem Street · Extension 101',
    ]);
  });
  it('drops the <!-- map:1 --> comment and leaves no raw HTML blocks', () => {
    expect(blocks.some((b) => b.type === 'html')).toBe(false);
  });
  it('the escaped version parses the same way', () => {
    const escaped = fixture.replace(/<img\b([^>]*?)\/>/g, (_m: string, inner: string) => `&lt;img${inner.replace(/"/g, '&quot;')}/&gt;`);
    expect(escaped).not.toMatch(/<img/);
    const again = parseMarkdown(escaped);
    expect(again.map((b) => b.type)).toEqual(blocks.map((b) => b.type));
  });
});
