import sanitizeHtml from 'sanitize-html';

const safeStyle = /^[\w\s#.,%()\-]+$/;

export function sanitizeGmailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ['a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'center', 'code', 'col', 'colgroup', 'del', 'div',
      'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 's', 'small',
      'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul'],
    allowedAttributes: {
      '*': ['style', 'align', 'valign', 'width', 'height', 'title'],
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height', 'style'],
      td: ['colspan', 'rowspan', 'width', 'height', 'align', 'valign', 'style'],
      th: ['colspan', 'rowspan', 'width', 'height', 'align', 'valign', 'style'],
    },
    allowedStyles: { '*': Object.fromEntries([
      'color', 'background-color', 'font-family', 'font-size', 'font-style', 'font-weight', 'line-height', 'text-align',
      'text-decoration', 'vertical-align', 'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
      'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right', 'border', 'border-color',
      'border-style', 'border-width', 'border-collapse', 'border-radius', 'box-sizing', 'width', 'height', 'min-width',
      'max-width', 'min-height', 'max-height', 'display', 'float', 'clear', 'table-layout', 'white-space', 'word-break',
      'overflow-wrap', 'list-style', 'list-style-type', 'letter-spacing', 'text-indent', 'text-transform',
      'object-fit', 'object-position',
    ].map((property) => [property, [safeStyle]])) },
    allowedSchemes: ['https', 'http', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['https', 'data'] },
    allowProtocolRelative: false,
    transformTags: {
      a: (_tag, attributes) => {
        if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(attributes.href ?? '')) delete attributes.href;
        return { tagName: 'a', attribs: { ...attributes, target: '_blank', rel: 'noopener noreferrer' } };
      },
      img: (_tag, attributes) => {
        const src = attributes.src ?? '';
        if (!/^https:\/\//i.test(src) && !/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z\d+/=\s]+$/i.test(src)) {
          delete attributes.src;
        }
        return { tagName: 'img', attribs: attributes };
      },
    },
  });
}
