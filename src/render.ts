import markdownit from 'markdown-it';
import anchor from 'markdown-it-anchor';
import mila from 'markdown-it-link-attributes';
import footnote from 'markdown-it-footnote';
import tasklist from 'markdown-it-task-lists';
import githubAlerts from 'markdown-it-github-alerts';

import { MarkEdit } from 'markedit-api';
import { createFrontMatterPlugin } from './features/frontMatter';
import { findAnchorTarget, headingAnchors } from './features/anchors';
import { loadMermaid, renderMermaidDiagrams } from './features/mermaid';
import { sanitizeHTML } from './features/sanitize';
import { coreCss, previewThemeCss, alertsCss, hljsCss, codeCopyCss } from './styling';
import { localized } from './shared/strings';
import { hasFullHost } from './support/host';
import { syntaxAutoDetect, styledHtmlColorScheme, mathDelimiters, markdownItPreset, markdownItOptions, mermaidLightTheme, mermaidDarkTheme } from './support/settings';

/**
 * @param lineInfo Whether to include line info like `data-line-from` and `data-line-to`.
 */
export async function renderMarkdown(markdown: string, lineInfo = true) {
  await pluginsReady;
  const headingIDs = new Map<string, string>();
  const html = mdit.render(markdown, { lineInfo, headingIDs });
  const template = document.createElement('template');
  template.innerHTML = sanitizeHTML(html, headingIDs);

  // The plugin's label isolates the task text from nested lists, but must not forward clicks
  for (const checkbox of template.content.querySelectorAll('.task-list-item label > input.task-list-item-checkbox:first-child')) {
    const label = checkbox.parentElement!;
    checkbox.setAttribute('aria-label', taskLabelText(label) || 'Task');
    label.replaceWith(...label.childNodes);
  }

  // Always open raw HTML links outside the editor
  for (const link of template.content.querySelectorAll('a, area')) {
    const href = link.getAttribute('href') ?? link.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    if (href === null || href.trim().startsWith('#')) {
      continue;
    }

    const rel = new Set(link.getAttribute('rel')?.split(/\s+/).filter(Boolean));
    rel.add('noopener');
    link.setAttribute('rel', [...rel].join(' '));
    link.setAttribute('target', '_blank');
  }

  return template.innerHTML;
}

export async function renderTableBlocks(markdown: string) {
  await pluginsReady;
  const environment = { lineInfo: false };
  const tokens = mdit.parse(markdown, environment);
  const tables: { fromLine: number; toLine: number; html: string }[] = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const opening = tokens[index];
    if (opening.type !== 'table_open' || opening.level !== 0 || opening.map === null) {
      continue;
    }

    let closing = index + 1;
    while (closing < tokens.length && tokens[closing].type !== 'table_close') {
      closing += 1;
    }

    if (closing === tokens.length) {
      continue;
    }

    tables.push({
      fromLine: opening.map[0] + 1,
      toLine: opening.map[1],
      html: mdit.renderer.render(tokens.slice(index, closing + 1), mdit.options, environment),
    });

    index = closing;
  }

  return tables;
}

export async function headingLineForAnchor(markdown: string, destination: string) {
  if (!destination.startsWith('#')) {
    return undefined;
  }

  await pluginsReady;
  const headings = mdit.parse(markdown, {}).filter(token => token.type === 'heading_open');
  const heading = findAnchorTarget(headings, destination, (token, name) => token.attrGet(name));
  return heading?.map?.[0];
}

/**
 * Render raw Mermaid content as a standalone diagram, used for `.mmd` and `.mermaid` files.
 *
 * @param lineInfo Whether to include line info like `data-line-from` and `data-line-to`.
 */
export async function renderMermaid(content: string, lineInfo = false) {
  const html = mdit.utils.escapeHtml(content.trim());
  return renderStandalone('mermaid', html, lineInfo);
}

export async function renderMermaidSVG(content: string) {
  const mermaid = await loadMermaid();
  const result = await mermaid.render(`markedit-mermaid-${mermaidRenderID++}`, content.trim());
  return result.svg;
}

/**
 * Render raw LaTeX content as standalone KaTeX math, used for `.tex` files.
 *
 * @param lineInfo Whether to include line info like `data-line-from` and `data-line-to`.
 */
export async function renderKatex(content: string, lineInfo = false) {
  const html = await renderKatexHTML(content);
  return renderStandalone('katex', html, lineInfo);
}

export async function renderKatexHTML(content: string) {
  const katex = await importKatex();
  return katex.renderToString(content.trim(), { displayMode: true, throwOnError: false });
}

export function handlePostRender(process: () => void, container: HTMLElement) {
  enableCodeCopy(container);

  if (__FULL_BUILD__) {
    renderMermaidDiagrams(container, process);
  } else {
    process();
  }
}

export async function applyStyles(html: string) {
  const stylify = (css: string) => `<style>\n${css}\n</style>`;
  const components = [
    '<!doctype html><html lang="en"><head><meta charset="UTF-8" /></head><body>',
    `<div class="markdown-body">\n${html}\n</div>`,
    stylify(coreCss(styledHtmlColorScheme)),
    stylify(previewThemeCss(styledHtmlColorScheme)),
    stylify(alertsCss(styledHtmlColorScheme)),
    stylify(codeCopyCss()),
    '</body></html>',
  ];

  const template = document.createElement('template');
  template.innerHTML = html;
  components.push(codeCopyScript(template.content));

  if (__FULL_BUILD__) {
    components.push(stylify(hljsCss(styledHtmlColorScheme)));

    const { default: katexCss } = await import('../styles/katex.css?raw');
    components.push(stylify(katexCss));

    if (template.content.querySelector('.mermaid') !== null) {
      const mermaid = `
      <script type="module">
        import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@${__MERMAID_VERSION__}/dist/mermaid.esm.min.mjs";
        if (${styledHtmlColorScheme === 'auto' ? 'true' : 'false'}) {
          const darkMode = matchMedia("(prefers-color-scheme: dark)");
          mermaid.initialize({ theme: darkMode.matches ? ${JSON.stringify(mermaidDarkTheme)} : ${JSON.stringify(mermaidLightTheme)} });
          darkMode.addEventListener("change", () => {
            if (document.querySelector(".mermaid") !== null) {
              location.reload();
            }
          });
        } else {
          const isDark = ${styledHtmlColorScheme === 'dark' ? 'true' : 'false'};
          mermaid.initialize({ theme: isDark ? ${JSON.stringify(mermaidDarkTheme)} : ${JSON.stringify(mermaidLightTheme)} });
        }
      </script>`;
      components.push(mermaid);
    }
  }

  return components.join('\n');
}

export function applyCodeCopy(html: string) {
  const template = document.createElement('template');
  template.innerHTML = html;

  return html + codeCopyScript(template.content);
}

// Keep this self-contained: exports reuse it without the extension runtime
export function enableCodeCopy(container: ParentNode) {
  container.querySelectorAll<HTMLElement>('.code-copy-wrapper').forEach(wrapper => {
    const button = wrapper.querySelector<HTMLButtonElement>('.code-copy-button');
    if (button?.onclick !== null) {
      return;
    }

    const code = button.previousElementSibling;
    if (!(code instanceof HTMLElement)) {
      console.error('Failed to find the code block to copy');
      return;
    }

    const mermaid = code.classList.contains('mermaid');
    let source = code.dataset.code
      ?? (mermaid ? code.textContent ?? '' : code.querySelector('code')?.textContent ?? code.innerText);
    if (mermaid && !source.endsWith('\n')) {
      source += '\n';
    }

    wrapper.onmouseenter = () => { button.style.opacity = '1'; };
    wrapper.onmouseleave = () => { button.style.opacity = '0'; };
    button.onclick = () => {
      navigator.clipboard.writeText(source).catch(error => {
        console.error('Failed to copy code:', error);
      });

      button.style.opacity = '0';
    };
  });
}

function taskLabelText(label: HTMLElement) {
  if (label.querySelector('img') === null) {
    return label.textContent.trim();
  }

  const cloned = label.cloneNode(true) as HTMLElement;
  for (const image of cloned.querySelectorAll('img')) {
    image.replaceWith(image.alt);
  }

  return cloned.textContent.trim();
}

function codeCopyScript(container: ParentNode) {
  return container.querySelector('.code-copy-button') === null
    ? ''
    : `\n<script>(${enableCodeCopy.toString()})(document);</script>`;
}

// Render the entire content as a standalone block
const renderStandalone = async (className: string, innerHtml: string, lineInfo: boolean) => {
  await pluginsReady;
  const lineTo = () => MarkEdit.editorView.state.doc.lines - 1;
  const lineAttrs = lineInfo ? ` data-line-from="0" data-line-to="${lineTo()}"` : '';
  return `<div class="${className}"${lineAttrs}>${innerHtml}</div>`;
};

const importKatex = __FULL_BUILD__
  ? () => import('katex').then(mod => mod.default)
  : async () => ({ renderToString: (..._args: unknown[]) => '' });

let mermaidRenderID = 0;

// Create the markdown-it instance
const mdit = markdownit(markdownItPreset, {
  html: true,
  breaks: true,
  linkify: true,
  ...markdownItOptions,
});

// Preserve link detection defaults from markdown-it 14
mdit.linkify.set({ fuzzyLink: true, urlAuth: true });

// Collect all async plugin initializations
const pluginInits: Promise<void>[] = [];

// Front matter
mdit.use(createFrontMatterPlugin());

// Link attributes
mdit.use(anchor);
mdit.use(headingAnchors);
mdit.use(mila, {
  matcher: (href: string) => !href.startsWith('#'),
  attrs: {
    target: '_blank',
    rel: 'noopener',
  },
});

// Extended syntaxes
mdit.use(footnote);
mdit.use(tasklist, { enabled: hasFullHost(), label: true });
mdit.use(githubAlerts);

// Highlight.js and KaTeX, for full builds only
if (__FULL_BUILD__) {
  pluginInits.push(
    import('markdown-it-highlightjs').then(mod => { mdit.use(mod.default, { auto: syntaxAutoDetect }); }),
  );

  pluginInits.push(
    import('markedit-katex').then(async mod => {
      const options = mathDelimiters ? { delimiters: mathDelimiters } : {};
      const { default: katex } = await import('katex');
      mdit.use(mod.default, { ...options, katex });
    }),
  );
}

const blockTypes = new Set([
  'paragraph_open',
  'heading_open',
  'blockquote_open',
  'list_item_open',
  'bullet_list_open',
  'ordered_list_open',
  'fence',
  'code_block',
  'table_open',
  'html_block',
  'front_matter',
]);

// Wait for all async plugins, then apply renderer rule decorators on top
const pluginsReady = Promise.all(pluginInits).then(() => {
  // Add "line from" and "line to" info to each block
  for (const type of blockTypes) {
    const renderBlock = mdit.renderer.rules[type];
    mdit.renderer.rules[type] = (tokens, idx, options, env, self) => {
      const token = tokens[idx];
      const headingID = type === 'heading_open' ? token.attrGet('id') : null;
      if (headingID !== null && env?.headingIDs instanceof Map) {
        env.headingIDs.set(headingID, token.tag);
      }

      if (env?.lineInfo && token.map?.length === 2) {
        token.attrSet('data-line-from', String(token.map[0]));
        token.attrSet('data-line-to', String(token.map[1] - 1));
      }

      if (renderBlock) {
        return renderBlock(tokens, idx, options, env, self);
      }

      return self.renderToken(tokens, idx, options);
    };
  }

  // Mermaid, for full builds only
  if (__FULL_BUILD__) {
    const renderFence = mdit.renderer.rules.fence;
    mdit.renderer.rules.fence = (tokens, idx, options, env, self) => {
      const token = tokens[idx];
      const code = token.content.trim();
      const lang = token.info.trim();

      token.attrSet('data-code', code + '\n');
      const dataCode = self.renderAttrs(token);
      const escapedCode = mdit.utils.escapeHtml(code);

      if (lang === 'mermaid') {
        return `<div class="mermaid"${dataCode}>${escapedCode}</div>`;
      }

      if (renderFence !== undefined) {
        return renderFence(tokens, idx, options, env, self);
      }

      return `<pre><code class="language-${lang}">${mdit.utils.escapeHtml(code)}</code></pre>`;
    };
  }

  // Add copy button to code blocks
  for (const type of ['fence', 'code_block']) {
    const renderCode = mdit.renderer.rules[type];
    mdit.renderer.rules[type] = (tokens, idx, options, env, self) => {
      const codeBlock = renderCode === undefined ? self.renderToken(tokens, idx, options) : renderCode(tokens, idx, options, env, self);
      return `
      <div class="code-copy-wrapper">
        ${codeBlock}
        <button title="${localized('copyCode')}" aria-label="${localized('copyCode')}" class="code-copy-button">
          <svg aria-hidden="true" height="16" viewBox="0 0 16 16" version="1.1" width="16">
            <path fill="currentColor" d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z"></path>
            <path fill="currentColor" d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z"></path>
          </svg>
        </button>
      </div>`;
    };
  }
});
