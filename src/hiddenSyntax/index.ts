import { syntaxTree } from '@codemirror/language';
import { type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { blockquoteAlert, blockquoteSyntaxRange } from './blockquote';
import { BlockquoteAlertWidget } from './components/alert';
import { blockquoteBars } from './components/bar';
import { unorderedListBullets } from './components/bullet';
import { taskCheckboxes } from './components/task';
import { LinkIconWidget } from './components/icon';
import { FootnoteDefinitionSuffix } from './components/footnote';
import { InlineImageWidget } from './components/image';
import { HtmlWidget } from './components/html';
import { renderedBlockDecorations } from './block';
import { inlineRenderingConfig } from './config';
import { fencedCodeDecorations } from './fencedCode';
import { atxHeadingSyntaxRange, setextHeadingSyntaxLine } from './heading';
import { horizontalRuleDecoration } from './horizontalRule';
import { inlineSyntaxDecorations } from './inline';
import { footnoteReferences, footnoteDefinitionSyntax, linkSyntax, referenceDestinationResolver } from './link';
import { hiddenSyntaxTheme } from './theme';
import { unorderedListSyntax } from './unorderedList';
import { inlineRendering } from '../support/settings';

import {
  correctedVerticalMotion,
  correctedLineEnd,
  revealedSyntax,
  selectionReveals,
  inlineSyntaxRevealed,
  stablePointerSelection,
  editorFocused,
  highlightedMatches,
  shouldUpdateSyntax,
} from './selection';

const hiddenSyntax = Decoration.mark({ class: 'cm-md-syntaxHiddenSource' });
const hiddenQuoteSyntax = Decoration.mark({ class: 'cm-md-syntaxHiddenSource cm-md-syntaxHiddenQuoteMark' });
const hiddenBulletSyntax = Decoration.mark({ class: 'cm-md-syntaxHiddenSource cm-md-syntaxHiddenListMark cm-md-syntaxHiddenBulletMark' });
const hiddenTaskListSyntax = Decoration.mark({ class: 'cm-md-syntaxHiddenSource cm-md-syntaxHiddenListMark cm-md-syntaxHiddenTaskMark' });
const hiddenLine = Decoration.line({ class: 'cm-md-syntaxHiddenSetextUnderline' });
const hiddenLinkLabel = Decoration.mark({ class: 'cm-md-syntaxHiddenLinkLabel' });
const hiddenImageLabel = Decoration.mark({ class: 'cm-md-syntaxHiddenImageLabel' });

const hiddenSyntaxBaseExtension = [
  EditorView.editorAttributes.of({
    class: 'cm-md-syntaxHiddenMode',
  }),
  correctedVerticalMotion,
  revealedSyntax,
  correctedLineEnd,
  stablePointerSelection,
  ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = hiddenSyntaxDecorations(view);
      }

      update(update: ViewUpdate) {
        if (shouldUpdateSyntax(update) || update.startState.field(revealedSyntax) !== update.state.field(revealedSyntax)) {
          this.decorations = hiddenSyntaxDecorations(update.view);
        }
      }
    },
    { decorations: plugin => plugin.decorations },
  ),
  blockquoteBars,
  unorderedListBullets,
  taskCheckboxes,
  renderedBlockDecorations,
  hiddenSyntaxTheme,
];

export function createHiddenSyntaxExtension(rendering = inlineRendering) {
  return [inlineRenderingConfig.of(rendering), hiddenSyntaxBaseExtension];
}

export const hiddenSyntaxExtension = createHiddenSyntaxExtension();

export function extensionForView(view: EditorView) {
  const focused = view.hasFocus;
  return [hiddenSyntaxExtension, editorFocused.init(() => focused), highlightedMatches];
}

function hiddenSyntaxDecorations(view: EditorView) {
  const ranges: Range<Decoration>[] = [];
  const alertMarkers = new Set<number>();
  const codeBlocks = new Set<number>();
  const renderInlineImages = view.state.facet(inlineRenderingConfig).includes('image');
  const renderHtml = view.state.facet(inlineRenderingConfig).includes('html');
  const resolveReferenceDestination = referenceDestinationResolver(view.state);

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(view.state).iterate({
      from,
      to,
      enter: node => {
        if (renderHtml) {
          let insideHtml = false;
          view.state.field(renderedBlockDecorations).visible.between(node.from, node.to, (start, end, decoration) => {
            if (decoration.spec.widget instanceof HtmlWidget && start < node.to && end > node.from) {
              insideHtml ||= start <= node.from && end >= node.to;
            }
          });

          if (insideHtml) {
            return false;
          }
        }

        if (node.name === 'FencedCode' && !codeBlocks.has(node.from)) {
          codeBlocks.add(node.from);
          ranges.push(...fencedCodeDecorations(node, view));
        }

        const alert = blockquoteAlert(node, view.state);
        if (alert !== undefined && !alertMarkers.has(alert.from)) {
          alertMarkers.add(alert.from);
          ranges.push(Decoration.replace({
            widget: new BlockquoteAlertWidget(alert.type, alert.title),
          }).range(alert.from, alert.to));
        }

        // > Blockquote
        const blockquote = blockquoteSyntaxRange(node, view.state);
        if (blockquote !== undefined) {
          ranges.push(hiddenQuoteSyntax.range(blockquote.from, blockquote.to));
        }

        // - Unordered List
        const unorderedList = unorderedListSyntax(node, view.state);
        if (unorderedList !== undefined) {
          const decoration = unorderedList.task ? hiddenTaskListSyntax : hiddenBulletSyntax;
          ranges.push(decoration.range(unorderedList.from, unorderedList.to));
        }

        // [Link](url) or ![Image](url)
        const link = linkSyntax(node, view.state, resolveReferenceDestination);
        const linkRevealed = link?.image ? selectionReveals : inlineSyntaxRevealed;
        if (link !== undefined && !linkRevealed(view.state, node.from, node.to)) {
          const labelText = view.state.sliceDoc(link.label.from, link.label.to);
          if (renderInlineImages && link.image && link.destination !== '') {
            ranges.push(Decoration.replace({
              widget: new InlineImageWidget(link.destination, labelText),
            }).range(node.from, node.to));
          } else {
            link.hidden.forEach(range => ranges.push(hiddenSyntax.range(range.from, range.to)));
            const label = link.image ? hiddenImageLabel : hiddenLinkLabel;
            ranges.push(label.range(link.label.from, link.label.to));
            ranges.push(Decoration.widget({
              widget: new LinkIconWidget(
                link.image ? 'image' : 'link',
                view.state,
                link.destination,
                labelText,
                link.highlightTags,
              ),
              side: -1,
            }).range(link.label.to));
          }
        }

        // [^footnote]
        const footnoteRefs = footnoteReferences(node, view.state);
        for (const reference of footnoteRefs) {
          if (selectionReveals(view.state, reference.from, reference.to)) {
            continue;
          }

          ranges.push(hiddenSyntax.range(reference.from + 1, reference.from + 2));
          ranges.push(hiddenLinkLabel.range(reference.from, reference.to));
          ranges.push(Decoration.widget({
            widget: new LinkIconWidget('footnote', view.state, reference.label, reference.label, reference.highlightTags),
            side: -1,
          }).range(reference.to));
        }

        // [^footnote]: Definition
        const footnoteDef = footnoteDefinitionSyntax(node, view.state);
        if (footnoteDef !== undefined) {
          footnoteDef.hidden.forEach(range => ranges.push(hiddenSyntax.range(range.from, range.to)));
          ranges.push(Decoration.widget({
            widget: new LinkIconWidget('footnoteBack', view.state, footnoteDef.label, footnoteDef.label, footnoteDef.highlightTags),
            side: -1,
          }).range(footnoteDef.suffixPosition));

          if (footnoteDef.suffix !== '') {
            ranges.push(Decoration.widget({
              widget: new FootnoteDefinitionSuffix(footnoteDef.suffix),
              side: 1,
            }).range(footnoteDef.suffixPosition));
          }
        }

        // Inline syntax (emphasis, strong emphasis, strikethrough, inline code)
        const inlineDecorations = inlineSyntaxDecorations(node, view.state);
        ranges.push(...inlineDecorations);

        // --- Horizontal Rule
        const horizontalRule = horizontalRuleDecoration(node, view.state);
        if (horizontalRule !== undefined) {
          ranges.push(horizontalRule);
        }

        // # ATX Heading
        const atxHeading = atxHeadingSyntaxRange(node, view.state);
        if (atxHeading !== undefined) {
          ranges.push(hiddenSyntax.range(atxHeading.from, atxHeading.to));
        }

        // Setext Heading
        // ===
        const setextHeading = setextHeadingSyntaxLine(node, view.state);
        if (setextHeading !== undefined) {
          ranges.push(hiddenLine.range(setextHeading));
        }
      },
    });
  }

  return Decoration.set(ranges, true);
}
