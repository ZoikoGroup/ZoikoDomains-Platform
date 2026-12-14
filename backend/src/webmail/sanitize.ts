// Email HTML comes from strangers: strip scripts, forms, event handlers and anything that can
// run code or track the reader. Remote images are blocked unless the reader asks for them.
// The browser additionally renders the result in a sandboxed iframe without scripts.
import sanitizeHtml from 'sanitize-html';

const SAFE_CSS_VALUE = /^(?!.*(url\s*\(|expression\s*\(|javascript:|@import|behavior\s*:)).*$/i;
const CSS_PROPS = [
  'color', 'background-color', 'font', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'text-align', 'text-decoration', 'text-transform', 'letter-spacing', 'vertical-align', 'white-space',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-color', 'border-width',
  'border-style', 'border-radius', 'border-collapse', 'width', 'max-width', 'min-width', 'height', 'max-height',
  'display', 'table-layout',
];

export function sanitizeEmailHtml(
  html: string,
  opts: { allowRemoteImages: boolean; inline: Map<string, string> },
): { html: string; blockedImages: number } {
  let blockedImages = 0;
  const clean = sanitizeHtml(html, {
    allowedTags: [
      'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'center', 'code', 'col', 'colgroup', 'dd', 'del', 'div', 'dl',
      'dt', 'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'li', 'ol', 'p', 'pre', 'q',
      's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr',
      'u', 'ul',
    ],
    allowedAttributes: {
      '*': ['style', 'align', 'valign', 'width', 'height', 'bgcolor', 'color', 'dir', 'title'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height', 'data-blocked'],
      font: ['face', 'size', 'color'],
      td: ['colspan', 'rowspan'],
      th: ['colspan', 'rowspan'],
      table: ['border', 'cellpadding', 'cellspacing'],
    },
    allowedStyles: { '*': Object.fromEntries(CSS_PROPS.map((p) => [p, [SAFE_CSS_VALUE]])) },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['https', 'http', 'data', 'cid'] },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' },
      }),
      img: (tagName, attribs) => {
        const src = (attribs.src ?? '').trim();
        if (src.toLowerCase().startsWith('cid:')) {
          const data = opts.inline.get(src.slice(4).replace(/^<|>$/g, ''));
          return { tagName, attribs: { ...attribs, src: data ?? '' } };
        }
        if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src)) return { tagName, attribs };
        if (/^https?:\/\//i.test(src) && opts.allowRemoteImages) return { tagName, attribs };
        if (/^https?:\/\//i.test(src)) blockedImages++;
        return { tagName, attribs: { alt: attribs.alt ?? '', 'data-blocked': '1', width: attribs.width ?? '', height: attribs.height ?? '' } };
      },
    },
  });
  return { html: clean, blockedImages };
}
