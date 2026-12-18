// @vitest-environment jsdom
import { execFileSync } from 'node:child_process';
import { Script } from 'node:vm';
import { beforeAll, describe, expect, test } from 'vitest';
import type * as rendererModule from '../src/render';

type Renderer = typeof rendererModule;

const markdown = [
  '---',
  'title: Plugin integration',
  '---',
  '',
  '# **Shared** `heading`',
  '',
  '# **Shared** `heading`',
  '',
  '[Internal](#shared-heading-1) and example.com',
  '',
  '> [!NOTE]',
  '> Alert with **bold text**, $x^2$, and a footnote[^note].',
  '',
  '- [ ] Pending **task**',
  '- [x] Completed [task](https://example.com)',
  '',
  '| Math | Reference |',
  '| --- | --- |',
  '| $x^2$ | [External][target] |',
  '',
  '```javascript',
  'const answer = 42;',
  '```',
  '',
  '```',
  '<b>plain code</b>',
  '```',
  '',
  '$$',
  'x^2 + y^2 = z^2',
  '$$',
  '',
  '```mermaid',
  'graph TD',
  '  A --> B',
  '```',
  '',
  '[^note]: Footnote with [external link](https://example.org) and $y^2$.',
  '',
  '[target]: https://example.net',
].join('\n');

function parseHTML(html: string) {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe.each([false, true])('bundled renderer integration (lite: %s)', lite => {
  let script: Script;
  beforeAll(() => {
    // Keep Vite/esbuild in Node's realm; sanitize and render in jsdom's browser realm
    const code = execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { build, loadConfigFromFile } from 'vite';
      const loaded = await loadConfigFromFile({ command: 'build', mode: 'production' });
      if (loaded === null) throw new Error('Vite configuration was not found');
      const result = await build({
        ...loaded.config,
        configFile: false,
        logLevel: 'silent',
        plugins: loaded.config.plugins?.filter(plugin =>
          !plugin || !('name' in plugin) || plugin.name !== 'markedit-copy-dist-file'),
        build: {
          ...loaded.config.build,
          write: false,
          lib: { entry: 'src/render.ts', formats: ['cjs'] },
        },
      });
      if ('on' in result) throw new Error('Expected a non-watching build');
      const outputs = Array.isArray(result) ? result : [result];
      const files = outputs.flatMap(output => output.output);
      if (files.length !== 1 || files[0].type !== 'chunk') {
        throw new Error('Expected one JavaScript bundle');
      }
      process.stdout.write(files[0].code);
    `], {
      encoding: 'utf8',
      env: { ...process.env, LITE_BUILD: String(lite) },
      maxBuffer: 20 * 1024 * 1024,
    });

    script = new Script(code);
  }, 120_000);

  function createRenderer(fullHost: boolean, settings: Record<string, unknown> = {}): Renderer {
    const module = { exports: {} };
    script.runInNewContext({
      module,
      exports: module.exports,
      navigator: { language: 'en' },
      window,
      document,
      Element: window.Element,
      console,
      require: (id: string) => {
        if (id !== 'markedit-api') {
          throw new Error(`Unexpected renderer external: ${id}`);
        }

        return {
          MarkEdit: {
            ...(fullHost ? { addExtension: () => {} } : {}),
            userSettings: { 'extension.markeditPreview': settings },
          },
        };
      },
    });

    return module.exports as Renderer;
  }

  test.each([false, true])('renders interacting plugins (full host: %s)', async fullHost => {
    const renderer = createRenderer(fullHost);
    const root = parseHTML(await renderer.renderMarkdown(markdown));

    expect(root.querySelector('.markdown-frontMatter')?.textContent).toContain('Plugin integration');
    expect([...root.querySelectorAll('h1')].map(node => node.id)).toEqual(['shared-heading', 'shared-heading-1']);
    expect(await renderer.headingLineForAnchor(markdown, '#shared-heading-1')).toBe(6);

    const internal = root.querySelector('a[href="#shared-heading-1"]');
    expect(internal).not.toBeNull();
    expect(internal?.hasAttribute('target')).toBe(false);
    expect(root.querySelector('a[href="http://example.com"]')?.getAttribute('target')).toBe('_blank');
    expect(root.querySelector('td a')?.getAttribute('href')).toBe('https://example.net');

    root.querySelectorAll('a[href^="http"]').forEach(link => {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener');
    });

    const alert = root.querySelector('.markdown-alert-note');
    expect(alert?.querySelector('strong')?.textContent).toBe('bold text');

    const footnoteLink = alert?.querySelector('a[href="#fn1"]');
    expect(footnoteLink?.id).toBe('fnref1');
    expect(root.querySelector('#fn1')?.textContent).toContain('Footnote with');
    expect(root.querySelector('#fn1 a[href="#fnref1"]')).not.toBeNull();

    const tasks = [...root.querySelectorAll<HTMLInputElement>('input.task-list-item-checkbox')];
    expect(tasks.map(task => task.checked)).toEqual([false, true]);
    expect(tasks.map(task => task.disabled)).toEqual([!fullHost, !fullHost]);
    expect(tasks.every(task => task.closest('label') === null)).toBe(true);
    expect(tasks.map(task => task.getAttribute('aria-label'))).toEqual(['Pending task', 'Completed task']);
    expect(root.querySelector('li.task-list-item')?.getAttribute('data-line-from')).toBe('13');

    expect(root.querySelector('h1')?.getAttribute('data-line-from')).toBe('4');
    expect(root.querySelector('pre code:not([class])')?.textContent).toBe('<b>plain code</b>\n');
    expect(root.querySelector('pre code b')).toBeNull();
    expect(root.querySelectorAll('.code-copy-button')).toHaveLength(3);

    expect(root.querySelector('code.language-javascript .hljs-keyword') !== null).toBe(!lite);
    for (const selector of ['.markdown-alert-note .katex', 'td .katex', '#fn1 .katex', '.katex-display']) {
      expect(root.querySelector(selector) !== null, selector).toBe(!lite);
    }

    expect(root.querySelector('.katex-error')).toBeNull();
    expect(root.querySelector('.mermaid') !== null).toBe(!lite);

    if (lite) {
      expect(root.querySelector('code.language-mermaid')?.textContent).toContain('A --> B');
      expect(root.textContent).toContain('$x^2$');
      expect(await renderer.renderKatexHTML('x^2')).toBe('');
    } else {
      expect(root.querySelector('.mermaid')?.textContent).toContain('A --> B');
    }

    const withoutLines = parseHTML(await renderer.renderMarkdown(markdown, false));
    expect(withoutLines.querySelector('[data-line-from], [data-line-to]')).toBeNull();

    const tables = await renderer.renderTableBlocks(markdown);
    expect(tables).toHaveLength(1);
    expect(tables[0]).toMatchObject({ fromLine: 17, toLine: 19 });

    const table = parseHTML(tables[0].html);
    expect(table.querySelector('a')?.getAttribute('href')).toBe('https://example.net');
    expect(table.querySelector('.katex') !== null).toBe(!lite);
  });

  test.each([false, true])('preserves CSS/images and honors allowUnsafeHtml: %s', async allowUnsafeHtml => {
    const renderer = createRenderer(true, { allowUnsafeHtml });
    const root = parseHTML(await renderer.renderMarkdown('<style>.card { color: red; }</style>\n<div class="card"><img src="https://example.com/photo.png" onerror="window.executed=true"></div><script>window.executed=true</script>'));

    expect(root.querySelector('style')?.textContent).toBe('.card { color: red; }');
    expect(root.querySelector('img')?.getAttribute('src')).toBe('https://example.com/photo.png');
    expect(root.querySelector('img')?.hasAttribute('onerror')).toBe(allowUnsafeHtml);
    expect(root.querySelector('script') !== null).toBe(allowUnsafeHtml);
  });

  test.each([false, true])('opens outgoing HTML links externally (allowUnsafeHtml: %s)', async allowUnsafeHtml => {
    const renderer = createRenderer(true, { allowUnsafeHtml });
    const root = parseHTML(await renderer.renderMarkdown([
      'Inline <a href="https://example.com/inline" target="_self" rel="nofollow">External</a>.',
      '',
      '<div>',
      '<a href="../other.md" target="_top">Relative</a>',
      '<a href="obsidian://open?vault=Notes" target="notes">App</a>',
      '<a href="https://example.org">Default target</a>',
      '<a href="#heading">Heading</a>',
      '<a href=" #heading " target="_self">Spaced fragment</a>',
      '<a class="named">No destination</a>',
      '<svg xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="https://example.net" target="_parent"><text>SVG</text></a></svg>',
      '</div>',
      '',
      '# Heading',
      '',
      '`<a href="https://example.com/code" target="_self">Code</a>`',
    ].join('\n')));

    for (const href of ['https://example.com/inline', '../other.md', 'obsidian://open?vault=Notes', 'https://example.org']) {
      const link = root.querySelector(`a[href="${href}"]`);
      expect(link?.getAttribute('target')).toBe('_blank');
      expect(link?.getAttribute('rel')?.split(' ')).toContain('noopener');
    }

    expect(root.querySelector('a[rel~="nofollow"]')?.getAttribute('rel')).toBe('nofollow noopener');
    expect(root.querySelector('svg a')?.getAttribute('xlink:href')).toBe('https://example.net');
    expect(root.querySelector('svg a')?.getAttribute('target')).toBe('_blank');
    expect(root.querySelector('a[href="#heading"]')?.hasAttribute('target')).toBe(false);
    expect(root.querySelector('a[target="_self"]')?.getAttribute('href')?.trim()).toBe('#heading');
    expect(root.querySelector('a.named')?.hasAttribute('target')).toBe(false);
    expect(root.querySelector('code')?.textContent).toBe('<a href="https://example.com/code" target="_self">Code</a>');
  });

  test('keeps the bundled copy initializer self-contained and preserves diagram source', async () => {
    const renderer = createRenderer(true);
    const source = 'graph TD\nA --> B\n';
    const root = parseHTML(renderer.applyCodeCopy(await renderer.renderMarkdown(`\`\`\`mermaid\n${source}\`\`\``)));
    const initializer = root.querySelector('script')!;
    const copied: string[] = [];
    const navigator = { clipboard: { writeText: async (text: string) => { copied.push(text); } } };
    const bind = new Function('document', 'navigator', initializer.textContent ?? '');
    bind(root, navigator);

    const diagram = root.querySelector('.mermaid');
    if (diagram !== null) {
      diagram.innerHTML = '<svg><text>Rendered labels</text></svg>';
    }

    bind(root, navigator);
    root.querySelector<HTMLButtonElement>('.code-copy-button')!.click();
    expect(copied).toEqual([source]);
  });

  test('does not leak front matter, heading IDs, footnotes, or references between documents', async () => {
    const renderer = createRenderer(true);
    await renderer.renderMarkdown(markdown);
    await renderer.renderTableBlocks(markdown);
    await renderer.headingLineForAnchor(markdown, '#shared-heading-1');

    const next = parseHTML(await renderer.renderMarkdown(
      '# **Shared** `heading`\n\nUnresolved[^note] [External][target]\n\nFresh[^fresh]\n\n[^fresh]: New note',
    ));

    expect(next.querySelector('h1')?.id).toBe('shared-heading');
    expect(next.querySelector('.markdown-frontMatter')).toBeNull();
    expect(next.textContent).toContain('Unresolved[^note] [External][target]');
    expect(next.querySelectorAll('.footnote-item')).toHaveLength(1);
    expect(next.querySelector('#fn1')?.textContent).toContain('New note');
    expect(next.querySelector('a[href="https://example.net"]')).toBeNull();

    const again = parseHTML(await renderer.renderMarkdown(markdown));
    expect(again.querySelector('.markdown-frontMatter')?.textContent).toContain('Plugin integration');
    expect(again.querySelector('#fn1')?.textContent).toContain('Footnote with');
    expect(again.querySelector('#fn2')).toBeNull();
  });

  test('supports every alert type and preserves ordinary blockquotes', async () => {
    const renderer = createRenderer(true);
    for (const kind of ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
      const root = parseHTML(await renderer.renderMarkdown(`> [!${kind}]\n> **Message**`));
      expect(root.querySelector(`.markdown-alert-${kind.toLowerCase()} strong`)?.textContent).toBe('Message');
    }

    const ordinary = parseHTML(await renderer.renderMarkdown('> Ordinary **quote**'));
    expect(ordinary.querySelector('.markdown-alert')).toBeNull();
    expect(ordinary.querySelector('blockquote strong')?.textContent).toBe('quote');
  });

  test.skipIf(lite)('supports default and custom math delimiters in the full build', async () => {
    const renderer = createRenderer(true);
    for (const source of ['$x^2$', '$$x^2$$', '\\(x^2\\)', '\\[x^2\\]']) {
      const root = parseHTML(await renderer.renderMarkdown(source));
      expect(root.querySelectorAll('.katex'), source).toHaveLength(1);
      expect(root.querySelector('.katex-error'), source).toBeNull();
    }

    const custom = createRenderer(true, {
      mathDelimiters: [{ left: '%%', right: '%%', display: false }],
    });

    const root = parseHTML(await custom.renderMarkdown('%%x^2%% and $y^2$'));
    expect(root.querySelectorAll('.katex')).toHaveLength(1);
    expect(root.textContent).toContain('$y^2$');
    expect(root.textContent).not.toContain('%%');
  });
});
