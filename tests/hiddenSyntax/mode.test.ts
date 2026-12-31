// @vitest-environment jsdom
import { editorText } from './support';
import { describe, expect, test, vi } from 'vitest';
import { closeSearchPanel, findNext, highlightSelectionMatches, openSearchPanel, SearchQuery, setSearchQuery } from '@codemirror/search';
import { lineNumbers } from '@codemirror/view';
import { inlineRenderingConfig } from '../../src/hiddenSyntax/config';
import { hiddenSyntaxModeExtension, setHiddenSyntaxMode } from '../../src/hiddenSyntax/mode';
import * as editor from '../support/editor';

describe('Syntax-hidden mode', () => {
  test('reveals all Find matches even after moving the caret', async () => {
    const source = '[One](first) [Two](second) end';
    editor.setUp(source, hiddenSyntaxModeExtension);
    const view = window.editor;
    await setHiddenSyntaxMode(view, true);
    openSearchPanel(view);

    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 's' })) });
    expect(editorText()).toBe(source);

    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'first' })) });
    view.focus();
    editor.selectRange(source.length);
    await Promise.resolve();
    expect(editorText()).toBe('[One](first) Two end');

    closeSearchPanel(view);
    expect(editorText()).toBe('One Two end');
  });

  test('reveals selection matches without opening Find', async () => {
    const source = 'url [Link](url)';
    editor.setUp(source, [hiddenSyntaxModeExtension, highlightSelectionMatches()]);
    await setHiddenSyntaxMode(window.editor, true);

    editor.selectRange(0, 3);
    expect(editorText()).toBe(source);
    editor.selectRange(0, 0);
    expect(editorText()).toBe('url Link');
  });

  test('shows table source while Find has a valid query, even without a match', async () => {
    const cell = 'a'.repeat(600);
    const source = `Before\n\n| Name |\n| --- |\n| ${cell} |\n| needle |\n| ${cell} |\n\nAfter`;
    editor.setUp(source, [hiddenSyntaxModeExtension, inlineRenderingConfig.of(['table'])]);

    const view = window.editor;
    const table = () => view.dom.querySelector('.cm-md-syntaxHiddenTable');
    await setHiddenSyntaxMode(view, true);
    openSearchPanel(view);
    expect(table()).not.toBeNull();

    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'a$', regexp: true })) });
    expect(table()).toBeNull();
    expect(view.dom.querySelector('.cm-searchMatch')).toBeNull();

    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: '' })) });
    expect(table()).not.toBeNull();

    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'needle' })) });
    findNext(view);
    expect(view.dom.querySelector('.cm-searchMatch-selected')?.textContent).toBe('needle');

    closeSearchPanel(view);
    expect(table()).not.toBeNull();
  });

  test('restores the caret without revealing syntax until the editor gains focus', async () => {
    editor.setUp('# One\n# Two', hiddenSyntaxModeExtension);
    const view = window.editor;
    view.dispatch({ selection: { anchor: 10 } });
    await setHiddenSyntaxMode(view, true);
    expect(editorText()).toBe('One\nTwo');

    view.focus();
    await vi.waitFor(() => expect(editorText()).toBe('One\n# Two'));
    view.contentDOM.blur();
    await vi.waitFor(() => expect(editorText()).toBe('One\nTwo'));
    expect(view.state.selection.main.head).toBe(10);
  });

  test('hides selected markup on blur and reveals it again without changing the selection', async () => {
    editor.setUp('**bold** text', hiddenSyntaxModeExtension);
    const view = window.editor;
    view.dispatch({ selection: { anchor: 2, head: 6 } });
    view.focus();

    await setHiddenSyntaxMode(view, true);
    expect(editorText()).toBe('**bold** text');
    view.contentDOM.blur();
    await vi.waitFor(() => expect(editorText()).toBe('bold text'));
    view.focus();

    // Other extensions can dispatch updates while CodeMirror restores focus
    view.dispatch({});
    view.dispatch({});
    await vi.waitFor(() => expect(editorText()).toBe('**bold** text'));
    expect(view.state.selection.main).toMatchObject({ anchor: 2, head: 6 });
  });

  test('keeps a later disable while the extension loads', async () => {
    editor.setUp('# Heading', hiddenSyntaxModeExtension);

    const enabling = setHiddenSyntaxMode(window.editor, true);
    await setHiddenSyntaxMode(window.editor, false);
    await enabling;

    expect(window.editor.dom.classList.contains('cm-md-syntaxHiddenMode')).toBe(false);
  });

  test('toggles without changing the document or selection', async () => {
    const source = '# Heading\nBody';
    editor.setUp(source, [lineNumbers(), hiddenSyntaxModeExtension]);
    await setHiddenSyntaxMode(window.editor, true);
    window.editor.dispatch({ selection: { anchor: source.length } });
    const gutter = window.editor.dom.querySelector('.cm-lineNumbers .cm-gutterElement') as HTMLElement;
    const cssRules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]);

    expect(editorText()).toBe('Heading\nBody');
    expect(window.editor.dom.classList.contains('cm-md-syntaxHiddenMode')).toBe(true);
    expect(getComputedStyle(gutter).overflow).toBe('hidden');
    expect(cssRules.some(rule => rule.cssText.includes('.cm-md-syntaxHiddenMode .cm-lineNumbers .cm-gutterElement')
      && rule.cssText.includes('overflow: hidden'))).toBe(true);
    expect(cssRules.filter(rule => rule.cssText.includes('cm-md-syntaxHidden'))
      .every(rule => rule.cssText.includes('.cm-md-syntaxHiddenMode'))).toBe(true);
    await setHiddenSyntaxMode(window.editor, false);
    expect(editorText()).toBe(source);
    expect(window.editor.dom.classList.contains('cm-md-syntaxHiddenMode')).toBe(false);

    await setHiddenSyntaxMode(window.editor, true);
    expect(editorText()).toBe('Heading\nBody');
    expect(window.editor.dom.classList.contains('cm-md-syntaxHiddenMode')).toBe(true);
    expect(window.editor.state.doc.toString()).toBe(source);
    expect(window.editor.state.selection.main.anchor).toBe(source.length);
  });
});
