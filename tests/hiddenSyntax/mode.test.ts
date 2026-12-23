// @vitest-environment jsdom
import { editorText } from './support';
import { describe, expect, test, vi } from 'vitest';
import { lineNumbers } from '@codemirror/view';
import { hiddenSyntaxModeExtension, setHiddenSyntaxMode } from '../../src/hiddenSyntax/mode';
import * as editor from '../support/editor';

describe('Syntax-hidden mode', () => {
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
