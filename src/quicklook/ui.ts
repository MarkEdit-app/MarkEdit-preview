import { createToolbar } from './toolbar';
import { currentMode, saveMode } from './mode';
import { getEditorText } from './editor';
import {
  interceptForceTouch,
  interceptPinchZoom,
  interceptDragging,
  interceptWheelEvent,
  interceptPreviewCopy,
  trackToolbarSeparator,
} from './interaction';
import { renderMarkdown, handlePostRender } from '../render';
import { replaceImageURLs } from '../features/image';
import { appendStyle } from '../shared/utils';
import quicklookCss from '../../styles/quicklook.css?raw';

/**
 * Quick Look (lite host) UI: a toolbar with a segmented control that toggles
 * between the underlying source editor and the rendered markdown overlay.
 */
export function setUpQuickLook(previewPane: HTMLElement) {
  appendStyle(quicklookCss);
  document.body.classList.add('quicklook');

  const { toolbar, sourceButton, previewButton } = createToolbar();
  document.body.appendChild(toolbar);

  const renderer = createRenderer(previewPane);
  const refreshSeparator = trackToolbarSeparator(currentMode, previewPane, toolbar);

  const context: ViewContext = {
    previewPane,
    sourceButton,
    previewButton,
    refreshSeparator,
    ensureRendered: renderer.ensureRendered,
    suspendRendering: renderer.suspend,
  };

  sourceButton.addEventListener('click', () => {
    saveMode('source');
    updateViews(context);
  });

  previewButton.addEventListener('click', () => {
    saveMode('preview');
    updateViews(context);
  });

  updateViews(context);

  // Re-render the preview on color-scheme change so Mermaid picks up the new theme
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (previewPane.querySelector('.mermaid') === null) {
      return;
    }

    renderer.invalidate();
    if (currentMode() === 'preview') {
      void renderer.ensureRendered();
    }
  });

  interceptForceTouch();
  interceptPinchZoom(currentMode, previewPane);
  interceptDragging(currentMode, previewPane);
  interceptWheelEvent(currentMode, previewPane, toolbar);
  interceptPreviewCopy(previewPane);
}

interface ViewContext {
  previewPane: HTMLElement;
  sourceButton: HTMLButtonElement;
  previewButton: HTMLButtonElement;
  refreshSeparator: () => void;
  ensureRendered: () => Promise<void> | undefined;
  suspendRendering: () => void;
}

function updateViews(context: ViewContext) {
  const sourceSelected = currentMode() === 'source';
  const previewSelected = !sourceSelected;

  context.sourceButton.classList.toggle('active', sourceSelected);
  context.previewButton.classList.toggle('active', previewSelected);
  context.sourceButton.setAttribute('aria-selected', String(sourceSelected));
  context.previewButton.setAttribute('aria-selected', String(previewSelected));
  context.previewPane.classList.toggle('overlay', previewSelected);
  context.refreshSeparator();

  if (previewSelected) {
    void context.ensureRendered();
  } else {
    context.suspendRendering();
  }
}

/**
 * Renders preview content on demand and caches the HTML string.
 * Source mode clears the preview DOM while preserving scroll position and zoom.
 */
function createRenderer(previewPane: HTMLElement): {
  ensureRendered: () => Promise<void> | undefined;
  invalidate: () => void;
  suspend: () => void;
} {
  let rendered = false;
  let prerender: Promise<void> | undefined;
  let cachedHTML: string | undefined;
  let renderVersion = 0;
  let cancelPostRender: (() => void) | undefined;
  let offset = { top: 0, left: 0 };
  let contentStyle = '';

  const ensureRendered = () => {
    if (currentMode() !== 'preview' || rendered || prerender) {
      return prerender;
    }

    const version = ++renderVersion;
    prerender = (async () => {
      try {
        const html = cachedHTML ?? await renderMarkdown(getEditorText(), false);
        if (version !== renderVersion || currentMode() !== 'preview') {
          return;
        }

        cachedHTML = html;
        const innerHTML = replaceImageURLs(html);
        previewPane.innerHTML = `<div class="quicklook-content">${innerHTML}</div>`;
        previewPane.querySelector('.quicklook-content')?.setAttribute('style', contentStyle);

        // Links aren't interactive in quicklook; drop href so WebKit treats them
        // as selectable plain text.
        previewPane.querySelectorAll('a[href]').forEach(anchor => {
          anchor.removeAttribute('href');
          anchor.removeAttribute('target');
        });

        const targetOffset = { ...offset };
        previewPane.scrollTo(targetOffset);

        const initialOffset = { top: previewPane.scrollTop, left: previewPane.scrollLeft };
        cancelPostRender = handlePostRender(() => {
          if (version === renderVersion
            && previewPane.scrollTop === initialOffset.top
            && previewPane.scrollLeft === initialOffset.left) {
            previewPane.scrollTo(targetOffset);
          }
        }, previewPane);
        rendered = true;
      } finally {
        if (version === renderVersion) {
          prerender = undefined;
        }
      }
    })();

    return prerender;
  };

  const suspend = () => {
    ++renderVersion;
    if (previewPane.hasChildNodes()) {
      offset = { top: previewPane.scrollTop, left: previewPane.scrollLeft };
      contentStyle = previewPane.querySelector('.quicklook-content')?.getAttribute('style') ?? '';
    }

    cancelPostRender?.();
    cancelPostRender = undefined;
    previewPane.replaceChildren();

    rendered = false;
    prerender = undefined;
  };

  const invalidate = () => {
    suspend();
    cachedHTML = undefined;
  };

  return { ensureRendered, invalidate, suspend };
}
