// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Render from '../src/render';

const mocks = vi.hoisted(() => ({
  renderMarkdown: vi.fn<typeof Render.renderMarkdown>(),
  handlePostRender: vi.fn<typeof Render.handlePostRender>(),
}));

vi.mock('markedit-api', () => ({ MarkEdit: {} }));
vi.mock('../src/render', () => mocks);
vi.mock('../src/quicklook/editor', () => ({ getEditorText: () => 'Document' }));
vi.mock('../src/quicklook/interaction', () => ({
  interceptForceTouch: vi.fn(),
  interceptPinchZoom: vi.fn(),
  interceptDragging: vi.fn(),
  interceptWheelEvent: vi.fn(),
  interceptPreviewCopy: vi.fn(),
  trackToolbarSeparator: () => vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  mocks.renderMarkdown.mockReset().mockResolvedValue('<style>.document { color: red; }</style><img src="https://example.com/photo.png">');
  mocks.handlePostRender.mockReset();
  document.body.innerHTML = '';
  localStorage.clear();
});

async function setUp(mode: 'source' | 'preview' = 'source') {
  localStorage.setItem('ui.quicklook-mode', mode);
  const { setUpQuickLook } = await import('../src/quicklook/ui');
  const pane = document.body.appendChild(document.createElement('div'));
  setUpQuickLook(pane);

  const source = document.querySelector<HTMLButtonElement>('button[aria-label="Source"]')!;
  const preview = document.querySelector<HTMLButtonElement>('button[aria-label="Preview"]')!;
  return { pane, source, preview };
}

describe('Quick Look rendering lifetime', () => {
  test('renders only on demand, removes live content on exit, and reuses inert HTML', async () => {
    const cancel = vi.fn();
    mocks.handlePostRender.mockReturnValue(cancel);

    const { pane, source, preview } = await setUp();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mocks.renderMarkdown).not.toHaveBeenCalled();
    expect(pane.hasChildNodes()).toBe(false);

    preview.click();
    await vi.waitFor(() => expect(pane.querySelector('img')).not.toBeNull());
    pane.scrollTop = 120;
    pane.querySelector<HTMLElement>('.quicklook-content')!.style.zoom = '1.4';
    source.click();
    expect(pane.hasChildNodes()).toBe(false);
    expect(cancel).toHaveBeenCalledOnce();

    preview.click();
    await vi.waitFor(() => expect(pane.querySelector('style')).not.toBeNull());
    expect(mocks.renderMarkdown).toHaveBeenCalledOnce();
    expect(pane.scrollTop).toBe(120);
    expect(pane.querySelector<HTMLElement>('.quicklook-content')!.style.zoom).toBe('1.4');
  });

  test('discards a render that completes after returning to source', async () => {
    let finish!: (html: string) => void;
    mocks.renderMarkdown.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const { pane, source, preview } = await setUp('preview');
    expect(mocks.renderMarkdown).toHaveBeenCalledOnce();

    source.click();
    finish('<img src="https://example.com/stale.png">');
    await Promise.resolve();
    expect(pane.hasChildNodes()).toBe(false);
    expect(mocks.handlePostRender).not.toHaveBeenCalled();

    preview.click();
    await vi.waitFor(() => expect(pane.querySelector('img')?.getAttribute('src')).toBe('https://example.com/photo.png'));
    expect(mocks.renderMarkdown).toHaveBeenCalledTimes(2);
  });
});
