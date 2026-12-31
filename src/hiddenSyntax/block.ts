import { foldedRanges, syntaxTree } from '@codemirror/language';
import { getSearchQuery, searchPanelOpen } from '@codemirror/search';
import { type EditorState, type Range, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';
import type { SyntaxNodeRef } from '@lezer/common';
import { BlockMathWidget } from './components/math';
import { MermaidWidget } from './components/mermaid';
import { TableWidget, tableRenderFailed } from './components/table';
import { HtmlWidget, htmlFragments } from './components/html';
import { inlineRenderingConfig } from './config';
import { activeSelectionRanges, selectionReveals } from './selection';
import { renderTableBlocks } from '../render';

interface BlockDecorationState {
  all: DecorationSet;
  visible: DecorationSet;
}

export const renderedBlockDecorations = StateField.define<BlockDecorationState>({
  create: state => createBlockDecorationState(state),
  update(value, transaction) {
    if (transaction.docChanged || transaction.reconfigured
      || syntaxTree(transaction.startState) !== syntaxTree(transaction.state)) {
      const previous: Range<Decoration>[] = [];
      for (const cursor = value.all.iter(); cursor.value !== null; cursor.next()) {
        if (cursor.value.spec.widget instanceof TableWidget || cursor.value.spec.widget instanceof HtmlWidget) {
          const from = transaction.changes.mapPos(cursor.from, 1);
          const to = transaction.changes.mapPos(cursor.to, -1);
          if (from < to) {
            previous.push(cursor.value.range(from, to));
          }
        }
      }

      return createBlockDecorationState(transaction.state, Decoration.set(previous, true));
    }

    let all = value.all;
    for (const effect of transaction.effects) {
      if (effect.is(tableRenderFailed) && effect.value.doc === transaction.state.doc) {
        all = all.update({ filter: (from, to) => from !== effect.value.from || to !== effect.value.to });
      }
    }

    if (transaction.selection !== undefined || transaction.effects.length > 0) {
      return {
        all,
        visible: hideSelectedBlocks(all, transaction.state),
      };
    }

    return value;
  },
  provide: field => EditorView.decorations.from(field, value => value.visible),
});

function createBlockDecorationState(state: EditorState, previous = Decoration.none): BlockDecorationState {
  const all = createBlockDecorations(state, previous);
  return { all, visible: hideSelectedBlocks(all, state) };
}

function createBlockDecorations(state: EditorState, previous: DecorationSet) {
  const ranges: Range<Decoration>[] = [];
  const tree = syntaxTree(state);
  const rendering = state.facet(inlineRenderingConfig);

  const context: string[] = [];
  tree.iterate({
    enter: node => {
      if (node.name === 'Document') {
        return;
      }

      const source = state.sliceDoc(state.doc.lineAt(node.from).from, state.doc.lineAt(node.to).to);
      if ((node.name !== 'Paragraph' && node.name !== 'Table') || source.includes('[')) {
        context.push(source);
      }

      return false;
    },
  });

  const slice = state.sliceDoc(tree.length);
  context.push(slice);

  let tables: ReturnType<typeof renderTableBlocks> | undefined;
  const renderTables = () => tables ??= renderTableBlocks(state.doc.toString());
  const referenceContext = JSON.stringify(context);

  if (rendering.includes('html')) {
    for (const { from, to, source } of htmlFragments(state, rendering.includes('table'))) {
      if (tree.length < state.doc.length && to >= tree.length) {
        continue;
      }

      let widget: HtmlWidget | undefined;
      previous.between(from, to, (start, end, previousDecoration) => {
        const candidate = previousDecoration.spec.widget;
        if (start === from && end === to && candidate instanceof HtmlWidget && candidate.source === source) {
          widget = candidate;
        }
      });

      widget ??= HtmlWidget.create(source);
      if (widget !== undefined) {
        ranges.push(Decoration.replace({ block: widget.block, widget }).range(from, to));
      }
    }
  }

  const htmlRanges = ranges.slice();
  let htmlIndex = 0;
  tree.iterate({
    enter: node => {
      while (htmlIndex < htmlRanges.length && htmlRanges[htmlIndex].to <= node.from) {
        htmlIndex++;
      }

      const htmlRange = htmlRanges[htmlIndex];
      if (node.name !== 'Document' && htmlRange !== undefined
        && htmlRange.from <= node.from && htmlRange.to >= node.to) {
        return false;
      }

      let decoration: Range<Decoration> | undefined;
      if (node.name === 'Table' && rendering.includes('table')) {
        for (let parent = node.node.parent; parent !== null; parent = parent.parent) {
          if (parent.name !== 'Document') {
            return false;
          }
        }

        if (tree.length < state.doc.length && node.to >= tree.length) {
          return false;
        }

        const from = state.doc.lineAt(node.from).from;
        const to = state.doc.lineAt(node.to).to;

        let widget = new TableWidget(state.doc, from, to, renderTables, referenceContext);
        previous.between(from, to, (start, end, previousDecoration) => {
          const candidate = previousDecoration.spec.widget;
          if (start === from && end === to && candidate instanceof TableWidget && widget.eq(candidate)) {
            widget = candidate;
          }
        });

        decoration = Decoration.replace({
          block: true,
          widget,
        }).range(from, to);
      } else if (__FULL_BUILD__ && node.name === 'BlockMath' && rendering.includes('math')) {
        decoration = blockMathDecoration(node, state);
      } else if (__FULL_BUILD__ && rendering.includes('mermaid')) {
        decoration = mermaidDecoration(node, state);
      }

      if (decoration !== undefined) {
        ranges.push(decoration);
        return false;
      }
    },
  });

  return Decoration.set(ranges, true);
}

function blockMathDecoration(node: SyntaxNodeRef, state: EditorState) {
  const source = state.sliceDoc(node.from, node.to);
  const content = source.slice(2, -2);
  if (!source.startsWith('$$') || !source.endsWith('$$') || content.trim() === '') {
    return undefined;
  }

  return Decoration.replace({
    block: true,
    widget: new BlockMathWidget(content),
  }).range(node.from, node.to);
}

function mermaidDecoration(node: SyntaxNodeRef, state: EditorState) {
  if (node.name !== 'FencedCode') {
    return undefined;
  }

  const info = node.node.getChild('CodeInfo');
  const boundary = node.node.lastChild;
  if (info === null
    || state.sliceDoc(info.from, info.to).trim() !== 'mermaid'
    || boundary?.name !== 'CodeMark') {
    return undefined;
  }

  const content = state.sliceDoc(info.to, boundary.from).trim();
  if (content === '') {
    return undefined;
  }

  return Decoration.replace({
    block: true,
    widget: new MermaidWidget(content),
  }).range(node.from, node.to);
}

function hideSelectedBlocks(decorations: DecorationSet, state: EditorState) {
  if (decorations.size === 0) {
    return decorations;
  }

  // Block replacements exclude their source from CodeMirror's visible search ranges
  if (searchPanelOpen(state) && getSearchQuery(state).valid) {
    return Decoration.none;
  }

  return decorations.update({
    filter: (from, to, decoration) => {
      const isTable = decoration.spec.widget instanceof TableWidget;
      let folded = false;
      if (isTable || decoration.spec.widget instanceof HtmlWidget) {
        foldedRanges(state).between(from, to, () => { folded = true; });
      }

      if (folded) {
        return false;
      }

      if (selectionReveals(state, from, to)) {
        return false;
      }

      if (isTable) {
        if (to < state.doc.length) {
          // Keep source for typing on the next blank line, not vertical navigation.
          const nextLine = state.doc.lineAt(to + 1);
          if (nextLine.text.trim() === '' && activeSelectionRanges(state).some(range =>
            range.empty && range.goalColumn === undefined && range.head >= nextLine.from && range.head <= nextLine.to)) {
            return false;
          }
        }
      }

      return true;
    },
  });
}
