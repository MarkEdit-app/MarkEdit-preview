// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';

const settings = vi.hoisted<{ inlineRendering: unknown; inlineImages?: boolean; mathDelimiters?: unknown; markdownIt?: unknown; mermaid?: unknown; allowUnsafeHtml?: unknown }>(() => ({ inlineRendering: undefined }));
vi.mock('markedit-api', () => ({ MarkEdit: { userSettings: { 'extension.markeditPreview': settings } } }));
beforeEach(() => {
  vi.resetModules();
  settings.inlineRendering = undefined;
  settings.inlineImages = undefined;
  settings.mathDelimiters = undefined;
  settings.markdownIt = undefined;
  settings.mermaid = undefined;
  settings.allowUnsafeHtml = undefined;
});

describe('Document script settings', () => {
  test.each([undefined, false, true])('retains executable HTML only when enabled: %j', async value => {
    settings.allowUnsafeHtml = value;
    const { renderMarkdown } = await import('../src/render');
    const html = await renderMarkdown('<img src="photo.png" onerror="window.executed=true">\n<script>window.executed=true</script>\n<form action="https://example.com/"><button>Submit</button></form>');
    expect(html.includes('onerror=')).toBe(value === true);
    expect(html.includes('<script>')).toBe(value === true);
    expect(html.includes('<form')).toBe(value === true);
  });

});

describe('Mermaid theme settings', () => {
  test.each([undefined, {}, { lightTheme: null, darkTheme: null }])('uses the legacy theme pair for %j', async value => {
    settings.mermaid = value;
    const { mermaidLightTheme, mermaidDarkTheme } = await import('../src/support/settings');
    expect(mermaidLightTheme).toBe('default');
    expect(mermaidDarkTheme).toBe('dark');
  });

  test.each([
    'default', 'base', 'dark', 'forest', 'neutral', 'neo', 'neo-dark',
    'redux', 'redux-dark', 'redux-color', 'redux-dark-color', 'null',
  ])('accepts the %s theme for either color scheme', async theme => {
    settings.mermaid = { lightTheme: theme, darkTheme: theme };
    const { mermaidLightTheme, mermaidDarkTheme } = await import('../src/support/settings');
    expect(mermaidLightTheme).toBe(theme);
    expect(mermaidDarkTheme).toBe(theme);
  });

  test.each(['lightTheme', 'darkTheme'])('allows configuring only %s', async key => {
    settings.mermaid = { [key]: 'forest' };
    const { mermaidLightTheme, mermaidDarkTheme } = await import('../src/support/settings');
    expect(mermaidLightTheme).toBe(key === 'lightTheme' ? 'forest' : 'default');
    expect(mermaidDarkTheme).toBe(key === 'darkTheme' ? 'forest' : 'dark');
  });

  test.each(['lightTheme', 'darkTheme'])('rejects invalid %s values', async key => {
    for (const value of ['', 'unknown', '</script>', false, 1, {}, []]) {
      vi.resetModules();
      settings.mermaid = { [key]: value };
      await expect(import('../src/support/settings')).rejects.toThrow(`Invalid mermaid.${key} setting`);
    }
  });
});

describe('Markdown settings', () => {
  test.each([undefined, null, false, ''])('uses default math delimiters for %j', async value => {
    settings.mathDelimiters = value;
    const { mathDelimiters } = await import('../src/support/settings');
    expect(mathDelimiters).toBeUndefined();
  });

  test.each([
    { value: [] },
    { value: [{ left: '\\(', right: '\\)', display: false }] },
  ])('preserves configured math delimiters: $value', async ({ value }) => {
    settings.mathDelimiters = value;
    const { mathDelimiters } = await import('../src/support/settings');
    expect(mathDelimiters).toEqual(value);
  });

  test.each([
    { value: 'invalid' },
    { value: {} },
    { value: [null] },
    { value: [{ left: '$', right: '$' }] },
    { value: [{ left: '$', right: '$', display: 'false' }] },
  ])('rejects invalid math delimiters: $value', async ({ value }) => {
    settings.mathDelimiters = value;
    await expect(import('../src/support/settings')).rejects.toThrow('Invalid mathDelimiters setting');
  });

  test('allows disabling automatic links', async () => {
    settings.markdownIt = { options: { linkify: false } };
    const { renderMarkdown } = await import('../src/render');
    const html = await renderMarkdown('example.com https://example.com');
    expect(html).not.toContain('<a ');
  });
});

describe('Inline rendering settings', () => {
  test.each([true, false])('preserves deprecated inlineImages: %s', async enabled => {
    settings.inlineImages = enabled;
    const { inlineRendering } = await import('../src/support/settings');
    expect(inlineRendering).toEqual(enabled ? ['image', 'math', 'mermaid'] : ['math', 'mermaid']);
  });

  test.each([
    { legacy: true, rendering: [] },
    { legacy: true, rendering: ['table'] },
    { legacy: false, rendering: ['image'] },
  ])('prefers explicit inlineRendering: $rendering over inlineImages: $legacy', async ({ legacy, rendering }) => {
    settings.inlineImages = legacy;
    settings.inlineRendering = rendering;
    const { inlineRendering } = await import('../src/support/settings');
    expect(inlineRendering).toEqual(rendering);
  });

  test.each([undefined, null, false, 'image', {}])('uses defaults for a non-array value: %j', async value => {
    settings.inlineRendering = value;
    const { inlineRendering } = await import('../src/support/settings');
    expect(inlineRendering).toEqual(['math', 'mermaid']);
  });

  test.each([
    { value: [], expected: [] },
    { value: ['image'], expected: ['image'] },
    { value: ['html'], expected: ['html'] },
    { value: ['image', 'table', 'math', 'mermaid'], expected: ['image', 'table', 'math', 'mermaid'] },
    { value: ['unknown', null, 1, true, {}, 'table'], expected: ['table'] },
    { value: ['unknown'], expected: [] },
  ])('keeps only supported entries: $value', async ({ value, expected }) => {
    settings.inlineRendering = value;
    const { inlineRendering } = await import('../src/support/settings');
    expect(inlineRendering).toEqual(expected);
  });
});
