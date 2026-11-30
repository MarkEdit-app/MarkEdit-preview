// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import mermaidPackage from 'mermaid/package.json';
import type * as Settings from '../src/support/settings';
import { applyStyles, renderMarkdown, enableCodeCopy } from '../src/render';
import { generateStaticHtml, renderStaticHtml, saveStyledHtml } from '../src/view';

const mocks = vi.hoisted(() => {
  const settings: {
    styledHtmlColorScheme: string;
    mermaidLightTheme: typeof Settings.mermaidLightTheme;
    mermaidDarkTheme: typeof Settings.mermaidDarkTheme;
  } = {
    styledHtmlColorScheme: 'auto',
    mermaidLightTheme: 'default',
    mermaidDarkTheme: 'dark',
  };

  return {
    getText: vi.fn(() => '# Hello'),
    getFileInfo: vi.fn(async () => ({ filePath: '/example.md' })),
    showSavePanel: vi.fn(),
    settings,
  };
});

vi.mock('markedit-api', () => ({
  MarkEdit: {
    editorAPI: { getText: mocks.getText },
    getFileInfo: mocks.getFileInfo,
    showSavePanel: mocks.showSavePanel,
  },
}));

vi.mock('../src/support/settings', async importOriginal => ({
  ...await importOriginal<typeof Settings>(),
  get styledHtmlColorScheme() { return mocks.settings.styledHtmlColorScheme; },
  get mermaidLightTheme() { return mocks.settings.mermaidLightTheme; },
  get mermaidDarkTheme() { return mocks.settings.mermaidDarkTheme; },
}));

const mermaidMarkdown = '```mermaid\ngraph TD\n  A --> B\n```';
const mermaidURL = `https://cdn.jsdelivr.net/npm/mermaid@${mermaidPackage.version}/dist/mermaid.esm.min.mjs`;

function scripts(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content.querySelectorAll<HTMLScriptElement>('script[type="module"]');
}

beforeEach(() => {
  mocks.getText.mockReturnValue('# Hello');
  mocks.getFileInfo.mockResolvedValue({ filePath: '/example.md' });
  mocks.showSavePanel.mockClear();
  mocks.settings.styledHtmlColorScheme = 'auto';
  mocks.settings.mermaidLightTheme = 'default';
  mocks.settings.mermaidDarkTheme = 'dark';
});

describe('styled HTML remote scripts', () => {
  it.each([
    '# Hello',
    'The word mermaid is ordinary text.',
    '```html\n<div class="mermaid">graph TD</div>\n```',
    '<!-- <div class="mermaid">graph TD</div> -->',
    '<div class="not-mermaid">Plain content</div>',
    '$E = mc^2$',
  ])('does not add scripts when no Mermaid element is present: %s', async markdown => {
    const html = await applyStyles(await renderMarkdown(markdown));
    expect(scripts(html)).toHaveLength(0);
    expect(html).not.toContain(mermaidURL);
    expect(html).toContain('<style>');
  });

  it.each([
    mermaidMarkdown,
    "<div class='diagram mermaid'>graph TD\nA --> B</div>",
    `${mermaidMarkdown}\n\n${mermaidMarkdown}`,
  ])('adds one exact-version module import for Mermaid elements: %s', async markdown => {
    const html = await applyStyles(await renderMarkdown(markdown));
    const modules = scripts(html);
    expect(modules).toHaveLength(1);
    expect(modules[0].type).toBe('module');
    expect(modules[0].textContent).toContain(`import mermaid from "${mermaidURL}"`);
    expect(html).not.toContain('mermaid@11/');
  });

  it.each([
    ['auto', false, 'default'],
    ['auto', true, 'dark'],
    ['light', true, 'default'],
    ['dark', false, 'dark'],
  ])('initializes %s exports with system dark mode %s', async (scheme, systemDark, theme) => {
    mocks.settings.styledHtmlColorScheme = scheme;
    const html = await applyStyles(await renderMarkdown(mermaidMarkdown));
    const script = scripts(html)[0].textContent;
    const initialize = vi.fn();
    const addEventListener = vi.fn();
    const matchMedia = vi.fn(() => ({ matches: systemDark, addEventListener }));
    const execute = new Function('mermaid', 'matchMedia', script.replace(`import mermaid from "${mermaidURL}";`, ''));
    execute({ initialize }, matchMedia);

    expect(initialize).toHaveBeenCalledExactlyOnceWith({ theme });
    expect(addEventListener).toHaveBeenCalledTimes(scheme === 'auto' ? 1 : 0);
    if (scheme === 'auto') {
      expect(addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    }
  });

  it.each([
    ['auto', false, 'forest'],
    ['auto', true, 'neo-dark'],
    ['light', true, 'forest'],
    ['dark', false, 'neo-dark'],
  ])('uses configured themes in %s exports with system dark mode %s', async (scheme, systemDark, theme) => {
    mocks.settings.styledHtmlColorScheme = scheme;
    mocks.settings.mermaidLightTheme = 'forest';
    mocks.settings.mermaidDarkTheme = 'neo-dark';

    const html = await applyStyles(await renderMarkdown(mermaidMarkdown));
    const script = scripts(html)[0].textContent;
    const initialize = vi.fn();
    const matchMedia = () => ({ matches: systemDark, addEventListener: vi.fn() });
    const execute = new Function('mermaid', 'matchMedia', script.replace(`import mermaid from "${mermaidURL}";`, ''));

    execute({ initialize }, matchMedia);
    expect(initialize).toHaveBeenCalledExactlyOnceWith({ theme });
  });
});

describe('HTML export entry points', () => {
  it.each([false, true])('preserves KaTeX source annotations in both export APIs (styled: %s)', async styled => {
    const formula = '\\frac{a}{b}';
    const source = `$${formula}$`;
    mocks.getText.mockReturnValue(source);

    for (const html of [await generateStaticHtml(styled), await renderStaticHtml(source, styled)]) {
      const root = new DOMParser().parseFromString(html, 'text/html');
      expect(root.querySelector('math > semantics > annotation[encoding="application/x-tex"]')?.textContent).toBe(formula);
    }
  });

  it.each([false, true])('preserves app links in both export APIs (styled: %s)', async styled => {
    const source = '[Open](obsidian://open?vault=Notes)';
    mocks.getText.mockReturnValue(source);

    for (const html of [await generateStaticHtml(styled), await renderStaticHtml(source, styled)]) {
      const root = new DOMParser().parseFromString(html, 'text/html');
      expect(root.querySelector('a')?.getAttribute('href')).toBe('obsidian://open?vault=Notes');
    }
  });

  it.each([false, true])('preserves generated heading links in both export APIs (styled: %s)', async styled => {
    const source = '[Body](#body) [Title](#title)\n\n# Body\n\n## Title';
    mocks.getText.mockReturnValue(source);

    for (const html of [await generateStaticHtml(styled), await renderStaticHtml(source, styled)]) {
      const root = new DOMParser().parseFromString(html, 'text/html');
      root.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach(link => {
        expect(root.getElementById(link.hash.slice(1))?.textContent).toBe(link.textContent);
      });

      expect(root.getElementById('body')?.tagName).toBe('H1');
      expect(root.getElementById('title')?.tagName).toBe('H2');
    }
  });

  it.each([false, true])('sanitizes both HTML-generation APIs (styled: %s)', async styled => {
    const source = '<style>.card { color: red; }</style>\n<img src="https://example.com/photo.png" onerror="window.executed=true"><script>window.executed=true</script>';
    mocks.getText.mockReturnValue(source);

    for (const html of [await generateStaticHtml(styled), await renderStaticHtml(source, styled)]) {
      expect(html).not.toContain('onerror');
      expect(html).not.toContain('window.executed');
      expect(html).toContain('.card { color: red; }');
      expect(html).toContain('https://example.com/photo.png');
    }
  });

  it('applies conditional loading to both HTML-generation APIs', async () => {
    expect(scripts(await generateStaticHtml(true))).toHaveLength(0);
    expect(scripts(await renderStaticHtml('# Hello', true))).toHaveLength(0);

    mocks.getText.mockReturnValue(mermaidMarkdown);
    expect(await generateStaticHtml(true)).toContain(mermaidURL);
    expect(await renderStaticHtml(mermaidMarkdown, true)).toContain(mermaidURL);
    expect(scripts(await generateStaticHtml(false))).toHaveLength(0);
    expect(scripts(await renderStaticHtml(mermaidMarkdown, false))).toHaveLength(0);
  });

  describe('trusted code copy controls', () => {
    it.each(['preview', 'styled'])('retains Mermaid source after SVG replacement and rebinding: %s', async mode => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

      const source = 'graph TD\n  A --> B\n';
      const html = await renderMarkdown(`\`\`\`mermaid\n${source}\`\`\``);
      const root = document.createElement('div');
      root.innerHTML = mode === 'styled' ? await applyStyles(html) : html;

      if (mode === 'styled') {
        const script = root.querySelector('script:not([type="module"])')!;
        new Function('document', script.textContent ?? '')(root);
      } else {
        enableCodeCopy(root);
      }

      const diagram = root.querySelector<HTMLElement>('.mermaid')!;
      expect(diagram.hasAttribute('data-code')).toBe(false);
      diagram.innerHTML = '<svg><text>Rendered labels</text></svg>';

      enableCodeCopy(root);
      root.querySelector<HTMLButtonElement>('.code-copy-button')!.click();
      expect(writeText).toHaveBeenCalledExactlyOnceWith(source);
      expect(diagram.hasAttribute('data-code')).toBe(false);
    });

    it.each(['preview', 'clean-current', 'clean-input', 'styled'])('copies code without inline handlers: %s', async mode => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

      const markdown = '```javascript\nconst answer = 42;\n```';
      mocks.getText.mockReturnValue(markdown);

      const html = await renderMarkdown(markdown);
      expect(html).not.toMatch(/\son(?:click|mouseenter|mouseleave)=/);

      const root = document.createElement('div');
      root.innerHTML = mode === 'styled' ? await applyStyles(html)
        : mode === 'clean-current' ? await generateStaticHtml(false)
          : mode === 'clean-input' ? await renderStaticHtml(markdown, false) : html;

      if (mode !== 'preview') {
        const script = root.querySelector('script:not([type="module"])');
        expect(script).not.toBeNull();
        new Function('document', script?.textContent ?? '')(root);
      } else {
        enableCodeCopy(root);
      }

      const wrapper = root.querySelector<HTMLElement>('.code-copy-wrapper')!;
      const button = wrapper.querySelector<HTMLButtonElement>('.code-copy-button')!;
      wrapper.dispatchEvent(new MouseEvent('mouseenter'));
      expect(button.style.opacity).toBe('1');

      button.click();
      expect(writeText).toHaveBeenCalledExactlyOnceWith('const answer = 42;\n');
      expect(button.style.opacity).toBe('0');

      wrapper.dispatchEvent(new MouseEvent('mouseenter'));
      wrapper.dispatchEvent(new MouseEvent('mouseleave'));
      expect(button.style.opacity).toBe('0');
    });
  });

  it.each(['mmd', 'mermaid'])('includes the loader for standalone .%s exports', async extension => {
    mocks.getText.mockReturnValue('graph TD\nA --> B');
    mocks.getFileInfo.mockResolvedValue({ filePath: `/example.${extension}` });
    expect(await generateStaticHtml(true)).toContain(mermaidURL);
  });

  it('does not add scripts to standalone math exports', async () => {
    mocks.getText.mockReturnValue('E = mc^2');
    mocks.getFileInfo.mockResolvedValue({ filePath: '/example.tex' });
    const html = await generateStaticHtml(true);
    expect(html).toContain('class="katex"');
    expect(scripts(html)).toHaveLength(0);
  });

  it('saves the same pinned loader in styled HTML', async () => {
    mocks.getText.mockReturnValue(mermaidMarkdown);
    saveStyledHtml();
    await vi.waitFor(() => expect(mocks.showSavePanel).toHaveBeenCalledWith({
      fileName: 'example.html',
      string: expect.stringContaining(mermaidURL),
    }));
  });
});
