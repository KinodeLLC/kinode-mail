import postcss from 'postcss';
import sanitizeHtml from 'sanitize-html';

const styleProperties = new Set([
  'background-image', 'background-position', 'background-repeat', 'background-size',
  'border', 'border-bottom', 'border-bottom-color', 'border-bottom-style', 'border-bottom-width',
  'border-collapse', 'border-color', 'border-left', 'border-left-color', 'border-left-style',
  'border-left-width', 'border-radius', 'border-right', 'border-right-color', 'border-right-style',
  'border-right-width', 'border-spacing', 'border-style', 'border-top', 'border-top-color',
  'border-top-style', 'border-top-width', 'border-width', 'box-sizing', 'clear', 'color',
  'direction', 'display', 'float', 'font', 'font-family', 'font-size', 'font-style', 'font-weight',
  'height', 'letter-spacing', 'line-height', 'list-style', 'list-style-position', 'margin',
  'margin-bottom', 'margin-left', 'margin-right', 'margin-top', 'max-height', 'max-width',
  'min-height', 'min-width', 'opacity', 'overflow', 'overflow-wrap', 'padding', 'padding-bottom',
  'padding-left', 'padding-right', 'padding-top', 'text-align', 'text-decoration',
  'text-decoration-color', 'text-indent', 'text-overflow', 'text-transform', 'vertical-align',
  'white-space', 'width', 'word-break', 'word-spacing'
]);

const darkPane = [34, 39, 46]; // #22272e
export const MAX_INLINED_HTML_BYTES = 16 * 1024 * 1024;
const namedColors = {
  black: '#000000', gray: '#808080', grey: '#808080', dimgray: '#696969', dimgrey: '#696969',
  darkgray: '#a9a9a9', darkgrey: '#a9a9a9', navy: '#000080', darkblue: '#00008b',
  blue: '#0000ff', maroon: '#800000', darkred: '#8b0000', red: '#ff0000',
  darkgreen: '#006400', green: '#008000', purple: '#800080', rebeccapurple: '#663399',
  teal: '#008080', darkslategray: '#2f4f4f', darkslategrey: '#2f4f4f', white: '#ffffff'
};

function parseColor(value) {
  const color = namedColors[value] || value;
  const short = color.match(/^#([0-9a-f]{3,4})$/);
  if (short) return [...short[1].slice(0, 3)].map(digit => parseInt(digit + digit, 16));
  const hex = color.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/);
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16));
  const rgb = color.match(/^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})(?:\s*[,/]\s*[\d.]+)?\s*\)$/);
  if (rgb) return rgb.slice(1, 4).map(Number).filter(channel => channel <= 255).length === 3 ? rgb.slice(1, 4).map(Number) : null;
  return null;
}

function luminance(channels) {
  const [red, green, blue] = channels.map(channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(a, b) {
  const light = Math.max(a, b), dark = Math.min(a, b);
  return (light + 0.05) / (dark + 0.05);
}

function visibleColor(value, dark) {
  if (!dark) return value;
  const channels = parseColor(value.trim().toLowerCase());
  if (!channels) return value;
  const paneLuminance = luminance(darkPane);
  if (contrast(luminance(channels), paneLuminance) >= 4.5) return value;
  for (let percent = 1; percent <= 100; percent++) {
    const lighter = channels.map(channel => Math.round(channel + (255 - channel) * percent / 100));
    if (contrast(luminance(lighter), paneLuminance) >= 4.5) return '#' + lighter.map(channel => channel.toString(16).padStart(2, '0')).join('');
  }
  return '#ffffff';
}

function cleanDeclaration(declaration, dark) {
  const prop = declaration.prop.toLowerCase();
  const value = declaration.value.trim();
  if (prop === 'background-image') {
    const image = value.match(/^url\(\s*(['"]?)(https?:\/\/[^\s'"()]+|data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=]+)\1\s*\)$/i);
    if (!image) return false;
    declaration.value = `url("${image[2].replace(/^http:/i, 'https:')}")`;
    return true;
  }
  if (prop === 'background' || prop === 'background-color') {
    // Sender backgrounds are part of the original design. The dark-adapted
    // view leaves them out so its lightened text stays readable.
    if (dark) return false;
    const colour = prop === 'background' ? value.replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)'"]*)\s*\)/gi, '').trim() : value;
    if (!/^(?:[#a-z0-9.%-]+|rgba?\([\d\s,.%/]+\)|hsla?\([\d\s,.%/a-z]+\)|[\s/,])+$/i.test(colour)) return false;
    declaration.value = colour;
    return true;
  }
  if (!styleProperties.has(prop) || !value || /url\s*\(|expression\s*\(|[\x00-\x1f]/i.test(value)) return false;
  if (prop === 'color') declaration.value = visibleColor(value, dark);
  return true;
}

function cleanInlineStyle(value, dark) {
  try {
    const rule = postcss.parse(`mail{${value}}`).first;
    return rule.nodes.filter(node => node.type === 'decl' && cleanDeclaration(node, dark)).map(node => `${node.prop}:${node.value}${node.important ? '!important' : ''}`).join(';');
  } catch { return ''; }
}

function cleanStylesheet(value, dark) {
  try {
    const root = postcss.parse(value);
    root.walkAtRules(rule => { if (!['media', 'supports'].includes(rule.name.toLowerCase())) rule.remove(); });
    root.walkDecls(declaration => { if (!cleanDeclaration(declaration, dark)) declaration.remove(); });
    root.walkComments(comment => comment.remove());
    // A literal < inside a style element can terminate the element during HTML parsing.
    return root.toString().replace(/</g, '\\3c ');
  } catch { return ''; }
}

function inlineCidImages(html, attachments) {
  let outputBytes = Buffer.byteLength(html, 'utf8');
  if (outputBytes > MAX_INLINED_HTML_BYTES) return '';
  const images = new Map();
  const encoded = new Map();
  let embeddedBytes = 0;
  for (const attachment of attachments || []) {
    if (!attachment.contentId || !/^image\/(?:png|jpeg|gif|webp|avif)$/i.test(attachment.contentType || '')) continue;
    images.set(attachment.contentId.replace(/[<>]/g, '').toLowerCase(), attachment);
  }
  return html.replace(/cid:(?:<([^>]+)>|([^"'()\s<>]+))/gi, (match, bracketed, plain) => {
    let id = bracketed || plain;
    try { id = decodeURIComponent(id); } catch { /* Keep the original CID. */ }
    id = id.toLowerCase();
    const image = images.get(id);
    if (!image) return match;
    let source = encoded.get(id);
    const sourceBytes = source?.length || `data:${image.contentType};base64,`.length + 4 * Math.ceil(image.content.length / 3);
    const nextBytes = outputBytes + sourceBytes - Buffer.byteLength(match, 'utf8');
    if (nextBytes > MAX_INLINED_HTML_BYTES) return match;
    if (!source) {
      if (image.content.length > 8 * 1024 * 1024 || embeddedBytes + image.content.length > 16 * 1024 * 1024) return match;
      embeddedBytes += image.content.length;
      source = `data:${image.contentType};base64,${image.content.toString('base64')}`;
      encoded.set(id, source);
    }
    outputBytes = nextBytes;
    return source;
  });
}

function imageSource(value) {
  const source = String(value || '');
  if (/^data:/i.test(source) && !/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=]+$/i.test(source)) return '';
  return /^http:\/\//i.test(source) ? source.replace(/^http:/i, 'https:') : source;
}

export function renderMessageHtml(message, { dark = true } = {}) {
  const html = inlineCidImages(String(message.html || ''), message.attachments);
  const styles = [];
  let remainingCssBytes = 512 * 1024;
  function cleanBudgetedStyle(value, stylesheet = false) {
    const bytes = Buffer.byteLength(value, 'utf8');
    if (bytes > (stylesheet ? 128 * 1024 : 8 * 1024) || bytes > remainingCssBytes) return '';
    remainingCssBytes -= bytes;
    return stylesheet ? cleanStylesheet(value, dark) : cleanInlineStyle(value, dark);
  }
  const withoutStyles = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_match, css) => {
    const safe = cleanBudgetedStyle(css, true);
    if (safe) styles.push(`<style>${safe}</style>`);
    return '';
  });
  const bodyWrapped = withoutStyles.replace(/<body\b([^>]*)>/i, '<div$1>').replace(/<\/body\s*>/i, '</div>');
  const body = sanitizeHtml(bodyWrapped, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'center', 'font'],
    allowedAttributes: {
      '*': ['class', 'id', 'style', 'align', 'valign', 'width', 'height', 'dir', 'lang', 'title'],
      a: ['href', 'target', 'rel', 'title', 'class', 'id', 'style'],
      img: ['src', 'alt', 'width', 'height', 'class', 'id', 'style', 'title'],
      table: ['cellpadding', 'cellspacing', 'border', 'width', 'align', 'class', 'id', 'style'],
      td: ['colspan', 'rowspan', 'valign', 'width', 'height', 'class', 'id', 'style'],
      th: ['colspan', 'rowspan', 'valign', 'width', 'height', 'class', 'id', 'style'],
      font: ['face', 'size', 'class', 'id', 'style']
    },
    allowedSchemesByTag: { img: ['https', 'data'] },
    transformTags: {
      '*': (tag, attributes) => {
        const { bgcolor, ...rest } = attributes;
        const fill = !dark && /^#?[0-9a-z]{3,20}$/i.test(bgcolor || '') ? `background-color:${/^(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(bgcolor) ? '#' : ''}${bgcolor}` : '';
        const style = fill || attributes.style ? cleanBudgetedStyle(`${fill}${fill && attributes.style ? ';' : ''}${attributes.style || ''}`) : '';
        return { tagName: tag, attribs: { ...rest, ...(fill || attributes.style ? { style } : {}) } };
      },
      a: (tag, attributes) => ({ tagName: tag, attribs: { ...attributes, ...(attributes.style ? { style: cleanBudgetedStyle(attributes.style) } : {}), target: '_blank', rel: 'noopener noreferrer' } }),
      font: (tag, attributes) => ({ tagName: tag, attribs: { ...attributes, style: cleanBudgetedStyle(`${attributes.style || ''};${attributes.color ? `color:${attributes.color}` : ''}`) } }),
      img: (tag, attributes) => ({ tagName: tag, attribs: { ...attributes, ...(attributes.style ? { style: cleanBudgetedStyle(attributes.style) } : {}), src: imageSource(attributes.src) } })
    }
  });
  return { styles: styles.join(''), body };
}
