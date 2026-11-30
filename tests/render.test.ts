// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderMarkdown, renderMermaid, renderKatex, renderKatexHTML, renderTableBlocks, headingLineForAnchor } from '../src/render';
import { replaceImageURLs } from '../src/features/image';

vi.mock('markedit-api', () => {
  const markEdit: Record<string, unknown> = {};
  return { MarkEdit: markEdit };
});

// Access the mocked MarkEdit to configure editorView per test
async function mockDocLines(lines: number) {
  const { MarkEdit } = await import('markedit-api');
  (MarkEdit as Record<string, unknown>).editorView = { state: { doc: { lines } } };
}

describe('renderMarkdown', () => {
  it('removes executable document HTML while retaining styling, images, and anchors', async () => {
    const markdown = [
      '<style>.card { --accent: red; color: var(--accent); }</style>',
      '<link rel="stylesheet" href="https://example.com/theme.css" media="screen">',
      '<link rel="import" href="https://example.com/document.html">',
      '<div id="card" class="card" style="position: relative; background: url(https://example.com/bg.png)">',
      '<a href="#card" target="_blank">Card</a>',
      '<img src="../local.png" onerror="window.executed = true">',
      '<img src="image-loader://existing.png">',
      '<img src="https://example.com/remote.png">',
      '<a href="javascript:window.executed=true">Unsafe</a>',
      '<script>window.executed = true</script>',
      '<iframe srcdoc="<script>window.executed=true</script>"></iframe>',
      '<svg onload="window.executed=true"><circle cx="5" cy="5" r="3"></circle></svg>',
      '</div>',
    ].join('\n');

    const html = replaceImageURLs(await renderMarkdown(markdown));
    const template = document.createElement('template');
    template.innerHTML = html;

    const root = template.content;
    expect(root.querySelector('script, iframe, [onerror], [onload]')).toBeNull();
    expect(root.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(root.querySelector('link[rel="import"]')).toBeNull();
    expect(root.querySelector('style')?.textContent).toContain('--accent: red');
    expect(root.querySelector('link')?.getAttribute('href')).toBe('https://example.com/theme.css');
    expect(root.querySelector('link')?.getAttribute('media')).toBe('screen');
    expect(root.querySelector('#card')?.getAttribute('style')).toContain('background: url(');
    expect(root.querySelector('a[href="#card"]')?.getAttribute('target')).toBe('_blank');
    expect([...root.querySelectorAll('img')].map(image => image.getAttribute('src'))).toEqual([
      'image-loader://../local.png', 'image-loader://existing.png', 'https://example.com/remote.png',
    ]);

    expect(root.querySelector('svg circle')?.getAttribute('r')).toBe('3');
  });

  it('preserves standalone style blocks through sanitization and image rewriting', async () => {
    const source = '<style>body { color: red; }</style>';
    expect(replaceImageURLs(await renderMarkdown(source))).toContain(source);
  });

  it.each([
    'obsidian://open?vault=Notes',
    'vscode://file/tmp/example.md',
    'x-devonthink-item:example',
  ])('preserves app links without allowing the scheme on other resources: %s', async url => {
    const html = await renderMarkdown(`[Open](${url})\n\n<a href="${url}">Open</a><img src="${url}"><link rel="stylesheet" href="${url}"><svg><a href="${url}">SVG</a></svg>`);
    const root = new DOMParser().parseFromString(html, 'text/html');
    expect([...root.querySelectorAll('a:not(svg a)')].map(link => link.getAttribute('href'))).toEqual([url, url]);
    expect(root.querySelector('img')?.hasAttribute('src')).toBe(false);
    expect(root.querySelector('link')?.hasAttribute('href')).toBe(false);
    expect(root.querySelector('svg a')?.hasAttribute('href')).toBe(false);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java&#9;script:alert(1)',
    'data:text/html,example',
    'blob:https://example.com/id',
    'file:///tmp/example.html',
    'about:blank',
    'image-loader://example.html',
    'obsidian://open?value=--&gt;',
  ])('keeps browser URL and attribute-breakout checks on anchors: %s', async href => {
    const root = new DOMParser().parseFromString(await renderMarkdown(`<a href="${href}">Link</a>`), 'text/html');
    expect(root.querySelector('a')?.hasAttribute('href')).toBe(false);
  });

  it('preserves heading IDs and child controls while removing forms', async () => {
    const html = await renderMarkdown('# Body\n\n<form id="body" action="https://example.com/"><label>Name<input name="action"></label><button>Submit</button></form>');
    const template = document.createElement('template');
    template.innerHTML = html;

    expect(template.content.querySelector('h1')?.id).toBe('body');
    expect(template.content.querySelector('form')).toBeNull();
    expect(template.content.querySelector('label')?.textContent).toBe('Name');
    expect(template.content.querySelector('button')?.textContent).toBe('Submit');
    expect(template.content.querySelector('input')?.hasAttribute('name')).toBe(false);
    expect(await renderMarkdown('<h1 id="body">Authored heading</h1>')).not.toContain('id="body"');
  });

  it('preserves MathML annotations without allowing annotation-xml or executable children', async () => {
    const html = await renderMarkdown([
      '<math><semantics><mrow><mi>x</mi></mrow>',
      '<annotation encoding="application/x-tex">x</annotation>',
      '<annotation-xml encoding="text/html"><img src="x" onerror="alert(1)"><script>alert(1)</script></annotation-xml>',
      '</semantics></math>',
    ].join(''));

    const root = new DOMParser().parseFromString(html, 'text/html');
    expect(root.querySelector('math > semantics > annotation[encoding="application/x-tex"]')?.textContent).toBe('x');
    expect(root.querySelector('annotation-xml, img, script, [onerror]')).toBeNull();
  });

  describe('markdown-it plugin compatibility', () => {
    it('keeps duplicate heading anchors unique and navigable', async () => {
      const markdown = '# Hello world\n\n# Hello world';
      const html = await renderMarkdown(markdown);
      expect(html).toContain('id="hello-world"');
      expect(html).toContain('id="hello-world-1"');
      expect(await headingLineForAnchor(markdown, '#hello-world')).toBe(0);
      expect(await headingLineForAnchor(markdown, '#hello-world-1')).toBe(2);
      expect(await renderMarkdown('# Hello world')).not.toContain('id="hello-world-1"');
    });

    it('preserves automatic links and external link attributes', async () => {
      const html = await renderMarkdown('example.com user@example.com https://user:pass@example.com/path');
      for (const href of ['http://example.com', 'mailto:user@example.com', 'https://user:pass@example.com/path']) {
        expect(html).toContain(`href="${href}" target="_blank" rel="noopener"`);
      }

      expect(await renderMarkdown('[internal](#hello-world)')).toContain('<a href="#hello-world">internal</a>');
    });

    it('renders footnotes with references and backlinks', async () => {
      const html = await renderMarkdown('Text[^note]\n\n[^note]: Footnote content');
      expect(html).toContain('href="#fn1"');
      expect(html).toContain('id="fnref1"');
      expect(html).toContain('id="fn1"');
      expect(html).toContain('href="#fnref1"');
      expect(html).toContain('Footnote content');
    });

    it('renders GitHub alerts', async () => {
      const html = await renderMarkdown('> [!NOTE]\n> Alert content');
      expect(html).toContain('markdown-alert-note');
      expect(html).toContain('Alert content');
      expect(html).not.toContain('[!NOTE]');
    });

    it('preserves block line mappings and allows disabling them', async () => {
      const markdown = '# Heading\n\nParagraph\ncontinued';
      const html = await renderMarkdown(markdown);
      expect(html).toContain('data-line-from="0" data-line-to="0"');
      expect(html).toContain('data-line-from="2" data-line-to="3"');

      const withoutLines = await renderMarkdown(markdown, false);
      expect(withoutLines).not.toContain('data-line-from');
      expect(withoutLines).not.toContain('data-line-to');
    });
  });

  describe('code blocks without language specifier', () => {
    it('should NOT apply syntax highlighting classes', async () => {
      const md = '```\nNATURAL ENGLAND\n```';
      const html = await renderMarkdown(md);
      // Should NOT contain hljs classes
      expect(html).not.toMatch(/class="[^"]*hljs/);
    });

    it('should render plain text without keyword highlighting', async () => {
      const md = '```\nOR trigger within\n```';
      const html = await renderMarkdown(md);
      // Should NOT contain hljs-keyword or similar
      expect(html).not.toMatch(/hljs-keyword|hljs-built_in|hljs-type/);
    });

    it('should properly escape HTML in plain code blocks', async () => {
      const md = '```\n<script>alert("xss")</script>\n```';
      const html = await renderMarkdown(md);
      // Should NOT have hljs classes when no language specified
      expect(html).not.toMatch(/class="[^"]*hljs/);
      // Should still escape HTML properly (not execute scripts)
      expect(html).not.toContain('<script>alert("xss")</script>');
    });
  });

  describe('code blocks WITH language specifier', () => {
    it('should apply syntax highlighting for javascript', async () => {
      const md = '```javascript\nconst x = 1;\n```';
      const html = await renderMarkdown(md);
      // Should contain hljs classes
      expect(html).toMatch(/class="[^"]*hljs/);
    });

    it('should apply syntax highlighting for python', async () => {
      const md = '```python\ndef foo():\n    pass\n```';
      const html = await renderMarkdown(md);
      // Should contain hljs classes
      expect(html).toMatch(/class="[^"]*hljs/);
    });
  });

  describe('mermaid blocks', () => {
    it('should render as mermaid div', async () => {
      const md = '```mermaid\ngraph TD\n```';
      const html = await renderMarkdown(md);
      expect(html).toContain('<div class="mermaid"');
    });

    it('should not apply hljs classes to mermaid blocks', async () => {
      const md = '```mermaid\ngraph TD\n    A --> B\n```';
      const html = await renderMarkdown(md);
      expect(html).not.toMatch(/class="[^"]*hljs/);
    });
  });
});

describe('renderTableBlocks', () => {
  it('renders top-level tables with document references and preview formatting', async () => {
    const table = '| Name | Value |\n| :--- | ---: |\n| **bold** | [link][target] |';
    const source = `Before\n\n${table}\n\n[target]: https://example.com`;
    const tables = await renderTableBlocks(source);
    expect(tables).toHaveLength(1);
    expect(tables[0]).toMatchObject({ fromLine: 3, toLine: 5 });
    expect(tables[0].html).toContain('<strong>bold</strong>');
    expect(tables[0].html).toContain('href="https://example.com"');
    expect(tables[0].html).toContain('text-align:right');
    expect(tables[0].html).not.toContain('data-line-from');
  });

  it('excludes nested tables and malformed syntax', async () => {
    expect(await renderTableBlocks('> | Name |\n> | --- |\n> | Value |')).toEqual([]);
    expect(await renderTableBlocks('| Name |\n| Value |')).toEqual([]);
  });
});

describe('renderMermaid', () => {
  it('should wrap content in a mermaid div', async () => {
    await mockDocLines(2);
    const content = 'graph TD\n    A --> B';
    const html = await renderMermaid(content);
    expect(html).toContain('<div class="mermaid">');
    expect(html).toContain('</div>');
    expect(html).toContain('graph TD');
  });

  it('should escape HTML in mermaid content', async () => {
    await mockDocLines(1);
    const content = '<script>alert("xss")</script>';
    const html = await renderMermaid(content);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('should trim whitespace from content', async () => {
    await mockDocLines(2);
    const content = '  graph TD\n    A --> B  \n';
    const html = await renderMermaid(content);
    expect(html).toBe('<div class="mermaid">graph TD\n    A --&gt; B</div>');
  });

  it('should include line info attributes when lineInfo is true', async () => {
    await mockDocLines(3);
    const content = 'graph TD\n    A --> B\n    B --> C';
    const html = await renderMermaid(content, true);
    expect(html).toContain('data-line-from="0"');
    expect(html).toContain('data-line-to="2"');
  });

  it('should not include line info attributes by default', async () => {
    await mockDocLines(2);
    const content = 'graph TD\n    A --> B';
    const html = await renderMermaid(content);
    expect(html).not.toContain('data-line-from');
    expect(html).not.toContain('data-line-to');
  });

  it('should handle single-line content with lineInfo', async () => {
    await mockDocLines(1);
    const content = 'graph TD';
    const html = await renderMermaid(content, true);
    expect(html).toContain('data-line-from="0"');
    expect(html).toContain('data-line-to="0"');
  });

  it('should not affect markdown mermaid rendering', async () => {
    const md = '```mermaid\ngraph TD\n```';
    const html = await renderMarkdown(md);
    expect(html).toContain('<div class="mermaid"');
  });
});

describe('renderKatex', () => {
  it('uses KaTeX 0.19 features in both Markdown and standalone math', async () => {
    const content = '\\reflectbox{R}';
    for (const html of [
      await renderMarkdown(`$${content}$`),
      await renderMarkdown(`$$${content}$$`),
      await renderKatexHTML(content),
    ]) {
      expect(html).toMatch(/class="[^"]*\breflectbox\b/);
      expect(html).not.toContain('katex-error');
    }
  });

  it('should wrap content in a katex div', async () => {
    await mockDocLines(1);
    const content = 'E = mc^2';
    const html = await renderKatex(content);
    expect(html).toContain('<div class="katex">');
    expect(html).toContain('</div>');
  });

  it('should render KaTeX HTML output', async () => {
    await mockDocLines(1);
    const content = 'x^2 + y^2 = z^2';
    const html = await renderKatex(content);
    expect(html).toContain('class="katex');
  });

  it('should handle invalid LaTeX gracefully', async () => {
    await mockDocLines(1);
    const content = '\\invalid{command}';
    const html = await renderKatex(content);
    expect(html).toContain('<div class="katex">');
    // With throwOnError: false, KaTeX renders error spans instead of throwing
    expect(html).toBeDefined();
  });

  it('should trim whitespace from content', async () => {
    await mockDocLines(1);
    const content = '  E = mc^2  \n';
    const html = await renderKatex(content);
    expect(html).toContain('class="katex');
  });

  it('should include line info attributes when lineInfo is true', async () => {
    await mockDocLines(3);
    const content = 'a + b = c';
    const html = await renderKatex(content, true);
    expect(html).toContain('data-line-from="0"');
    expect(html).toContain('data-line-to="2"');
  });

  it('should not include line info attributes by default', async () => {
    await mockDocLines(1);
    const content = 'E = mc^2';
    const html = await renderKatex(content);
    expect(html).not.toContain('data-line-from');
    expect(html).not.toContain('data-line-to');
  });

  it('should handle single-line content with lineInfo', async () => {
    await mockDocLines(1);
    const content = 'E = mc^2';
    const html = await renderKatex(content, true);
    expect(html).toContain('data-line-from="0"');
    expect(html).toContain('data-line-to="0"');
  });

  it('should not affect markdown katex rendering', async () => {
    const md = '$E = mc^2$';
    const html = await renderMarkdown(md);
    expect(html).toContain('class="katex');
  });
});
