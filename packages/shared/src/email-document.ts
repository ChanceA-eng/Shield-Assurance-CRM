export const EMAIL_FONTS = ['Arial', 'Verdana', 'Georgia', 'Times New Roman', 'Tahoma', 'Trebuchet MS'] as const;
export interface EmailTextNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: EmailTextNode[];
}
export interface EmailDocument extends EmailTextNode { type: 'doc' }
export const SOCIAL_NETWORKS = {
  facebook: { label: 'Facebook', mark: 'f', color: '#1877f2' },
  instagram: { label: 'Instagram', mark: 'IG', color: '#e4405f' },
  linkedin: { label: 'LinkedIn', mark: 'in', color: '#0a66c2' },
  x: { label: 'X', mark: 'X', color: '#111111' },
  youtube: { label: 'YouTube', mark: 'YT', color: '#d62d20' },
  tiktok: { label: 'TikTok', mark: 'TT', color: '#25252b' },
  website: { label: 'Website', mark: 'www', color: '#087ca1' },
} as const;
export type SocialNetwork = keyof typeof SOCIAL_NETWORKS;
export interface SocialLink { network: SocialNetwork; href: string }
export interface EmailBlock {
  id: string;
  type: 'text' | 'body' | 'image' | 'button' | 'social' | 'divider' | 'spacer';
  document?: EmailDocument;
  links?: SocialLink[];
  url?: string;
  href?: string;
  text?: string;
  alt?: string;
  color: string;
  background: string;
  padding: number;
  border: number;
  radius: number;
  align: 'left' | 'center' | 'right';
  /** Percent of the column width, 1-100. Omitted means full width. */
  width?: number;
  /** Minimum height in pixels. */
  height?: number;
  /** Height of spacer content in pixels. Omitted preserves the original 16px spacer. */
  spacerHeight?: number;
  /** Diameter of social icons in pixels, 14-48. Omitted means 28. */
  iconSize?: number;
  /** Space above the item in pixels, -40 to 200. Negative pulls the item up. */
  space?: number;
  /** Per-side padding overrides in pixels, 0-60. Missing sides use `padding`. */
  padTop?: number;
  padRight?: number;
  padBottom?: number;
  padLeft?: number;
}
export function emailBlockPadding(block: Pick<EmailBlock, 'padding' | 'padTop' | 'padRight' | 'padBottom' | 'padLeft'>): [number, number, number, number] {
  return [block.padTop ?? block.padding, block.padRight ?? block.padding, block.padBottom ?? block.padding, block.padLeft ?? block.padding];
}
export interface EmailRow {
  id: string;
  columns: EmailBlock[][];
  /** Percent width of each column; sums to 100. Omitted means equal columns. */
  widths?: number[];
  /** Space between columns in pixels, 0-40. */
  gap?: number;
  /** Vertical alignment of columns. Omitted means top. */
  valign?: 'top' | 'middle' | 'bottom';
  background: string;
  /** Marks rows inserted from the sender's signature so sending does not append it a second time. */
  signature?: true;
}

export function hasSignatureRow(rows: EmailRow[] | undefined): boolean {
  return Boolean(rows?.some((row) => row.signature && row.columns.some((column) => column.length > 0)));
}

export function emailContentKey(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
}

export function emailEscape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export const emailColor = (value: unknown): value is string => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
export function emailLink(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000 || /[\s<>"'{}\\]/.test(value)) return false;
  try { const url = new URL(value); return ['https:', 'mailto:', 'tel:'].includes(url.protocol) && !url.username && !url.password; }
  catch { return false; }
}
export function emailLinkedText(value: string): string {
  const pattern = /https:\/\/[^\s<>"']+|(?:^|[\s([{])(?:www\.[a-z0-9][^\s<>"']*|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/gi;
  let html = '', offset = 0;
  for (const match of value.matchAll(pattern)) {
    const raw = match[0];
    const prefix = /^[\s([{]/.test(raw) ? raw[0]! : '';
    const candidate = raw.slice(prefix.length);
    const label = candidate.replace(/[.,;!?)]*$/, '');
    const href = /^www\./i.test(label) ? `https://${label}` : label.includes('@') && !/^https:\/\//i.test(label) ? `mailto:${label}` : label;
    html += emailEscape(value.slice(offset, match.index)) + emailEscape(prefix);
    html += emailLink(href) ? `<a href="${emailEscape(href)}" style="color:inherit;text-decoration:underline">${emailEscape(label)}</a>`
      : emailEscape(label);
    html += emailEscape(candidate.slice(label.length));
    offset = match.index! + raw.length;
  }
  return html + emailEscape(value.slice(offset));
}
const https = (value: unknown): value is string => emailLink(value) && value.startsWith('https://');
const align = (value: unknown): boolean => ['left', 'center', 'right', 'justify'].includes(String(value));
const range = (value: unknown, min: number, max: number): boolean => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const allowed = (value: Record<string, unknown>, fields: string[]): boolean => Object.keys(value).every((key) => fields.includes(key));

export function parseEmailDocument(value: unknown): EmailDocument | undefined {
  if (value === undefined || value === null) return undefined;
  if (!record(value) || value.type !== 'doc' || JSON.stringify(value).length > 100000) throw new Error('Email formatting is too large or invalid.');
  let count = 0;
  const check = (node: unknown, depth: number): node is EmailTextNode => {
    if (++count > 3000 || depth > 12 || !record(node) || typeof node.type !== 'string'
      || !allowed(node, ['type', 'text', 'attrs', 'marks', 'content'])) return false;
    if (!['doc', 'paragraph', 'heading', 'text', 'hardBreak', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'horizontalRule'].includes(node.type)) return false;
    if (node.type === 'doc' && depth !== 0) return false;
    if (node.type === 'text' && (typeof node.text !== 'string' || !node.text || node.content !== undefined)) return false;
    if (['hardBreak', 'horizontalRule'].includes(node.type) && node.content !== undefined) return false;
    if (node.text !== undefined && (node.type !== 'text' || typeof node.text !== 'string')) return false;
    if (node.attrs !== undefined) {
      if (!record(node.attrs) || !allowed(node.attrs, ['textAlign', 'level', 'start', 'type'])) return false;
      if (node.attrs.textAlign != null && !align(node.attrs.textAlign)) return false;
      if (node.attrs.level != null && !range(node.attrs.level, 1, 3)) return false;
      if (node.attrs.start != null && !range(node.attrs.start, 1, 999)) return false;
      if (node.attrs.type != null && node.attrs.type !== null && node.attrs.type !== '1') return false;
    }
    if (node.marks !== undefined) {
      if (!Array.isArray(node.marks) || node.marks.length > 8) return false;
      for (const mark of node.marks) {
        if (!record(mark) || !['bold', 'italic', 'underline', 'strike', 'link', 'textStyle'].includes(String(mark.type))
          || !allowed(mark, ['type', 'attrs'])) return false;
        if (mark.attrs !== undefined) {
          if (!record(mark.attrs)) return false;
          if (mark.type === 'link') {
            if (!allowed(mark.attrs, ['href', 'target', 'rel', 'class']) || !emailLink(mark.attrs.href)) return false;
          } else if (mark.type === 'textStyle') {
            if (!allowed(mark.attrs, ['color', 'backgroundColor', 'fontFamily', 'fontSize', 'lineHeight'])) return false;
            for (const key of ['color', 'backgroundColor']) if (mark.attrs[key] != null && !emailColor(mark.attrs[key])) return false;
            if (mark.attrs.fontFamily != null && !EMAIL_FONTS.includes(mark.attrs.fontFamily as typeof EMAIL_FONTS[number])) return false;
            if (mark.attrs.fontSize != null && !/^(?:[89]|[1-5]\d|6[0-4])px$/.test(String(mark.attrs.fontSize))) return false;
            if (mark.attrs.lineHeight != null && !['1', '1.2', '1.5', '1.8', '2'].includes(String(mark.attrs.lineHeight))) return false;
          } else if (Object.keys(mark.attrs).length) return false;
        } else if (mark.type === 'link') return false;
      }
    }
    return node.content === undefined || (Array.isArray(node.content) && node.content.every((child) => check(child, depth + 1)));
  };
  if (!check(value, 0)) throw new Error('This email contains unsupported formatting, fonts, or links.');
  const attributes = (attrs: Record<string, unknown>) => Object.fromEntries(Object.entries(attrs).sort(([a], [b]) => a.localeCompare(b)));
  const normalize = (node: EmailTextNode): EmailTextNode => ({
    type: node.type,
    ...(node.text !== undefined ? { text: node.text } : {}),
    ...(node.attrs ? { attrs: attributes(node.attrs) } : {}),
    ...(node.marks ? { marks: node.marks.map((mark) => ({ type: mark.type, ...(mark.attrs ? { attrs: attributes(mark.attrs) } : {}) })) } : {}),
    ...(node.content ? { content: node.content.map(normalize) } : {}),
  });
  return { ...normalize(value), type: 'doc' };
}

export function documentFromText(text: string): EmailDocument {
  return { type: 'doc', content: text.split('\n').map((line) => ({
    type: 'paragraph', ...(line ? { content: [{ type: 'text', text: line }] } : {}),
  })) };
}
export function emailDocumentText(doc: EmailDocument): string {
  const visit = (node: EmailTextNode): string => {
    if (node.type === 'text') {
      const link = node.marks?.find((mark) => mark.type === 'link')?.attrs?.href;
      return (node.text ?? '') + (typeof link === 'string' && link !== node.text ? ` (${link})` : '');
    }
    if (node.type === 'hardBreak' || node.type === 'horizontalRule') return '\n';
    const text = node.content?.map(visit).join('') ?? '';
    return ['paragraph', 'heading', 'listItem', 'blockquote'].includes(node.type) ? `${text}\n` : text;
  };
  return visit(doc).trimEnd();
}
export function emailDocumentHtml(value: EmailDocument, compact = false): string {
  const doc = parseEmailDocument(value)!;
  const visit = (node: EmailTextNode, last = false): string => {
    if (node.type === 'text') {
      let text = node.marks?.some((mark) => mark.type === 'link')
        ? emailEscape(node.text ?? '') : emailLinkedText(node.text ?? '');
      for (const mark of node.marks ?? []) {
        const attrs = mark.attrs ?? {};
        if (mark.type === 'link') text = `<a href="${emailEscape(String(attrs.href))}" style="color:inherit;text-decoration:underline">${text}</a>`;
        else if (mark.type === 'textStyle') {
          const css = Object.entries(attrs).filter(([, v]) => v != null).map(([k, v]) =>
            `${({ color: 'color', backgroundColor: 'background-color', fontFamily: 'font-family', fontSize: 'font-size', lineHeight: 'line-height' })[k]}:${v}`).join(';');
          text = `<span style="${emailEscape(css)}">${text}</span>`;
        } else {
          const tag = ({ bold: 'strong', italic: 'em', underline: 'u', strike: 's' })[mark.type];
          if (tag) text = `<${tag}>${text}</${tag}>`;
        }
      }
      return text;
    }
    if (node.type === 'hardBreak') return '<br>';
    if (node.type === 'horizontalRule') return '<hr style="border:0;border-top:1px solid #d8dfe5">';
    const children = node.content?.map((child, index) => visit(child, compact && node.type === 'doc' && index === node.content!.length - 1)).join('') ?? '';
    if (node.type === 'doc') return children;
    if (node.type === 'heading') return `<h${node.attrs?.level ?? 2} style="margin:0 0 ${last ? 0 : 12}px;text-align:${node.attrs?.textAlign ?? 'left'}">${children}</h${node.attrs?.level ?? 2}>`;
    if (node.type === 'paragraph') return `<p style="margin:0 0 ${last ? 0 : 10}px;line-height:1.6;text-align:${node.attrs?.textAlign ?? 'left'}">${children || '<br>'}</p>`;
    const tag = ({ bulletList: 'ul', orderedList: 'ol', listItem: 'li', blockquote: 'blockquote' })[node.type];
    return tag ? `<${tag}>${children}</${tag}>` : children;
  };
  return visit(doc);
}

export function parseEmailRows(value: unknown, options?: { allowMissingBody?: boolean }): EmailRow[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length < 1 || value.length > 30 || JSON.stringify(value).length > 100000) throw new Error('Use 1–30 rows and a design under 100 KB.');
  const ids = new Set<string>();
  const id = (v: unknown): boolean => typeof v === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(v) && !ids.has(v) && !!ids.add(v);
  let bodies = 0;
  for (const row of value) {
    if (!record(row) || !allowed(row, ['id', 'columns', 'widths', 'gap', 'valign', 'background', 'signature']) || (row.signature !== undefined && row.signature !== true) || !id(row.id) || !emailColor(row.background)
      || !Array.isArray(row.columns) || row.columns.length < 1 || row.columns.length > 3) throw new Error('Choose a valid row with 1–3 columns.');
    if (row.gap !== undefined && !range(row.gap, 0, 40)) throw new Error('Choose a valid column gap.');
    if (row.valign !== undefined && !['top', 'middle', 'bottom'].includes(String(row.valign))) throw new Error('Choose a valid column alignment.');
    if (row.widths !== undefined && (!Array.isArray(row.widths) || row.widths.length !== row.columns.length
      || row.widths.some((width: unknown) => !range(width, 10, 90)) || row.widths.reduce((sum: number, width: number) => sum + width, 0) !== 100)) throw new Error('Choose valid column widths.');
    for (const column of row.columns) {
      if (!Array.isArray(column) || column.length > 15) throw new Error('Use up to 15 blocks per column.');
      for (const block of column) {
        if (!record(block) || !allowed(block, ['id', 'type', 'document', 'links', 'url', 'href', 'text', 'alt', 'color', 'background', 'padding', 'border', 'radius', 'align', 'width', 'height', 'spacerHeight', 'iconSize', 'space', 'padTop', 'padRight', 'padBottom', 'padLeft'])
          || !id(block.id) || !['text', 'body', 'image', 'button', 'social', 'divider', 'spacer'].includes(String(block.type))
          || !emailColor(block.color) || !emailColor(block.background) || !range(block.padding, 0, 60)
          || !range(block.border, 0, 8) || !range(block.radius, 0, 40) || !['left', 'center', 'right'].includes(String(block.align))) throw new Error('This design contains an invalid block or style.');
        if (block.width !== undefined && !range(block.width, 1, 100)) throw new Error('Choose a valid item width.');
        if (block.height !== undefined && !range(block.height, 0, 600)) throw new Error('Choose a valid item height.');
        if (block.spacerHeight !== undefined && (block.type !== 'spacer' || !range(block.spacerHeight, 0, 600))) throw new Error('Choose a valid spacer height.');
        if (block.iconSize !== undefined && (block.type !== 'social' || !range(block.iconSize, 14, 48))) throw new Error('Choose a valid icon size.');
        if (block.space !== undefined && !range(block.space, -40, 200)) throw new Error('Choose a valid item spacing.');
        for (const side of ['padTop', 'padRight', 'padBottom', 'padLeft']) if (block[side] !== undefined && !range(block[side], 0, 60)) throw new Error('Choose valid item padding.');
        if (block.type === 'body') bodies++;
        if (block.type !== 'text' && block.document !== undefined) throw new Error('Only text blocks can contain formatted text.');
        if (block.href !== undefined && typeof block.href !== 'string') throw new Error('Enter a valid block destination.');
        for (const field of ['url', 'alt', 'text']) if (block[field] !== undefined && typeof block[field] !== 'string') throw new Error('Block labels and image addresses must be text.');
        if (block.type === 'text' && !parseEmailDocument(block.document)) throw new Error('Add text to the block.');
        if (block.type === 'image' && (!https(block.url) || (block.alt !== undefined && (typeof block.alt !== 'string' || block.alt.length > 200)))) throw new Error('Upload an image to add it to the email.');
        if (block.href && !emailLink(block.href)) throw new Error('Enter a valid HTTPS, email, or telephone link.');
        if (block.type !== 'social' && block.links !== undefined) throw new Error('Only social icon items can contain links.');
        if (block.type === 'social' && (!Array.isArray(block.links) || block.links.length < 1 || block.links.length > 8
          || block.links.some((link: unknown) => !record(link) || !allowed(link, ['network', 'href']) || !(String(link.network) in SOCIAL_NETWORKS) || typeof link.href !== 'string' || (link.href !== '' && !emailLink(link.href))))) {
          throw new Error('Add at least one social icon; links must be valid HTTPS, email, or telephone links.');
        }
        if (block.type === 'button' && (!emailLink(block.href) || typeof block.text !== 'string' || !block.text.trim() || block.text.length > 100)) throw new Error('Add a button label and destination.');
      }
    }
  }
  if (bodies === 0 && !options?.allowMissingBody) throw new Error('Add a Text item for the message before saving.');
  if (bodies > 1) throw new Error('Keep exactly one message body block so each email includes its personalized message.');
  return (value as EmailRow[]).map((row) => ({
    id: row.id, background: row.background, ...(row.widths ? { widths: row.widths } : {}), ...(row.gap ? { gap: row.gap } : {}), ...(row.valign && row.valign !== 'top' ? { valign: row.valign } : {}), ...(row.signature ? { signature: true as const } : {}), columns: row.columns.map((column) => column.map((block) => ({
      id: block.id, type: block.type, color: block.color, background: block.background,
      padding: block.padding, border: block.border, radius: block.radius, align: block.align,
      ...(block.padTop !== undefined ? { padTop: block.padTop } : {}),
      ...(block.padRight !== undefined ? { padRight: block.padRight } : {}),
      ...(block.padBottom !== undefined ? { padBottom: block.padBottom } : {}),
      ...(block.padLeft !== undefined ? { padLeft: block.padLeft } : {}),
      ...(block.width !== undefined ? { width: block.width } : {}),
      ...(block.height !== undefined ? { height: block.height } : {}),
      ...(block.spacerHeight !== undefined ? { spacerHeight: block.spacerHeight } : {}),
      ...(block.iconSize !== undefined ? { iconSize: block.iconSize } : {}),
      ...(block.space !== undefined ? { space: block.space } : {}),
      ...(block.document ? { document: parseEmailDocument(block.document) } : {}),
      ...(block.links ? { links: block.links.map((link) => ({ network: link.network, href: link.href })) } : {}),
      ...(block.url !== undefined ? { url: block.url } : {}),
      ...(block.href !== undefined ? { href: block.href } : {}),
      ...(block.text !== undefined ? { text: block.text } : {}),
      ...(block.alt !== undefined ? { alt: block.alt } : {}),
    }))),
  }));
}

export function emailRowsHtml(rows: EmailRow[], bodyHtml: string, containerWidth = 600): string {
  return rows.map((row) => row.signature && containerWidth !== 400
    ? `<table role="presentation" width="400" cellpadding="0" cellspacing="0" style="width:400px;max-width:100%"><tr><td>${emailRowsHtml([{ ...row, signature: undefined }], bodyHtml, 400)}</td></tr></table>`
    : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${row.background};table-layout:fixed"><tr>${
    row.columns.map((column, columnIndex) => `<td valign="${row.valign ?? 'top'}" width="${row.widths?.[columnIndex] ?? 100 / row.columns.length}%" style="word-break:break-word${row.gap && columnIndex < row.columns.length - 1 ? `;padding-right:${row.gap}px` : ''}">${
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;table-layout:fixed">${column.map((block) => {
        let content = '';
        if (block.type === 'body') content = bodyHtml;
        if (block.type === 'text' && block.document) content = emailDocumentHtml(block.document, true);
        if (block.type === 'button') content = `<a href="${emailEscape(block.href!)}" style="display:inline-block;padding:12px 20px;color:${block.color};background:${block.background};border-radius:${block.radius}px;text-decoration:none;font-weight:bold">${emailEscape(block.text!)}</a>`;
        if (block.type === 'image') {
          content = `<img src="${emailEscape(block.url!)}" alt="${emailEscape(block.alt ?? '')}" width="${Math.floor(containerWidth * (row.widths?.[columnIndex] ?? 100 / row.columns.length) / 100 * (block.width ?? 100) / 100)}" style="display:block;width:100%;height:auto;border:0;border-radius:${block.radius}px">`;
          if (block.href) content = `<a href="${emailEscape(block.href)}">${content}</a>`;
        }
        if (block.type === 'social') content = (block.links ?? []).map((link) => {
          const size = block.iconSize ?? 28;
          const style = `display:inline-block;min-width:${size}px;height:${size}px;padding:0 ${Math.round(size / 7)}px;margin:0 ${Math.max(2, Math.round(size / 5))}px ${Math.max(2, Math.round(size / 7))}px 0;border-radius:${size / 2}px;background:${SOCIAL_NETWORKS[link.network].color};color:#ffffff;font:bold ${Math.max(8, Math.round(size * 0.43))}px/${size}px Arial,Helvetica,sans-serif;text-align:center;text-decoration:none`;
          return link.href ? `<a href="${emailEscape(link.href)}" title="${SOCIAL_NETWORKS[link.network].label}" style="${style}">${SOCIAL_NETWORKS[link.network].mark}</a>`
            : `<span title="${SOCIAL_NETWORKS[link.network].label}" style="${style}">${SOCIAL_NETWORKS[link.network].mark}</span>`;
        }).join('');
        if (block.type === 'divider') content = `<hr style="margin:0;border:0;border-top:1px solid ${block.color}">`;
        if (block.type === 'spacer') {
          const height = block.spacerHeight ?? 16;
          content = height ? `<div style="height:${height}px;line-height:${height}px;font-size:1px">&nbsp;</div>` : '';
        }
        const [pt, pr, pb, pl] = emailBlockPadding(block);
        const width = block.width && block.width < 100 ? block.width : 100;
        const space = block.space ?? 0;
        const spacer = space > 0 ? `<div style="height:${space}px;line-height:${space}px;font-size:1px">&nbsp;</div>` : '';
        const pull = space < 0 ? `margin-top:${space}px;` : '';
        const place = block.align === 'center' ? 'margin-left:auto;margin-right:auto;' : block.align === 'right' ? 'margin-left:auto;' : '';
        const height = block.height ? Math.max(0, block.height - pt - pb - block.border * 2) : 0;
        return `<tr><td align="${block.align}">${spacer}<table role="presentation" width="${width}%" cellpadding="0" cellspacing="0" style="width:${width}%;border-collapse:separate;${place}${pull}background:${block.background};border:${block.border}px solid ${block.color};border-radius:${block.radius}px"><tr><td valign="top"${height ? ` height="${height}"` : ''} style="${height ? `height:${height}px;` : ''}padding:${pt}px ${pr}px ${pb}px ${pl}px;text-align:${block.align};color:${block.color}">${content}</td></tr></table></td></tr>`;
      }).join('')}</table>`
    }</td>`).join('')
  }</tr></table>`).join('');
}
export function emailRowsText(rows: EmailRow[], body: string): string {
  return rows.flatMap((row) => row.columns.flatMap((col) => col.map((block) => {
    if (block.type === 'body') return body;
    if (block.type === 'text' && block.document) return emailDocumentText(block.document);
    if (block.type === 'button') return `${block.text}: ${block.href}`;
    if (block.type === 'image') return block.href ? `${block.alt ? `${block.alt}: ` : ''}${block.href}` : block.alt ?? '';
    if (block.type === 'social') return (block.links ?? []).filter((link) => link.href).map((link) => `${SOCIAL_NETWORKS[link.network].label}: ${link.href}`).join('\n');
    return '';
  }))).filter(Boolean).join('\n\n');
}
