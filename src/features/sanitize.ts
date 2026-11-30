import createDOMPurify from 'dompurify';
import { allowUnsafeHtml } from '../support/settings';

const purifier = createDOMPurify();
purifier.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'link' && node instanceof Element
    && node.getAttribute('rel')?.trim().toLowerCase() !== 'stylesheet') {
    node.remove();
  }
});

purifier.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.nodeName.toLowerCase() === 'img'
    && data.attrName === 'src'
    && /^image-loader:\/\//i.test(data.attrValue)) {
    data.forceKeepAttr = true;
  }
});

export function sanitizeHTML(html: string, headingIDs: ReadonlyMap<string, string>) {
  if (allowUnsafeHtml) {
    return html;
  }

  // Preserve IDs assigned to Markdown headings without exempting other HTML from clobbering checks
  purifier.addHook('uponSanitizeAttribute', (node, data) => {
    if (data.attrName === 'id'
      && node.namespaceURI === 'http://www.w3.org/1999/xhtml'
      && headingIDs.get(data.attrValue) === node.nodeName.toLowerCase()) {
      data.forceKeepAttr = true;
    }
  });

  try {
    return purifier.sanitize(html, {
      FORCE_BODY: true,
      ADD_TAGS: ['link'],
      ADD_ATTR: ['target', 'integrity', 'crossorigin'],
    });
  } finally {
    purifier.removeHook('uponSanitizeAttribute');
  }
}
