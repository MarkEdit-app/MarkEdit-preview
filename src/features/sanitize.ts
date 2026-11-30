import createDOMPurify from 'dompurify';
import { allowUnsafeHtml } from '../support/settings';

const browserSchemes = new Set([
  'http', 'https', 'ftp', 'ftps', 'javascript', 'vbscript',
  'data', 'blob', 'file', 'about', 'image-loader',
]);

const purifier = createDOMPurify();
purifier.addHook('uponSanitizeElement', (node, data) => {
  if (data.tagName === 'link' && node instanceof Element
    && node.getAttribute('rel')?.trim().toLowerCase() !== 'stylesheet') {
    node.remove();
  }
});

purifier.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.namespaceURI === 'http://www.w3.org/1999/xhtml'
    && node.nodeName.toLowerCase() === 'a'
    && data.attrName === 'href') {
    const scheme = /^([a-z][a-z\d+.-]*):/i.exec(data.attrValue)?.[1].toLowerCase();
    if (scheme !== undefined && !browserSchemes.has(scheme)) {
      data.forceKeepAttr = true;
    }
  }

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

  // Preserve matching heading IDs; keep clobbering checks for other tag/ID pairs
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
      ADD_TAGS: ['link', 'semantics', 'annotation'],
      FORBID_TAGS: ['form', 'annotation-xml'],
      ADD_ATTR: ['target', 'integrity', 'crossorigin'],
    });
  } finally {
    purifier.removeHook('uponSanitizeAttribute');
  }
}
