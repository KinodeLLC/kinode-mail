import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_INLINED_HTML_BYTES, renderMessageHtml } from '../message-render.js';

function contrastAgainstPane(hex) {
  const luminance = color => {
    const channels = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255);
    const [red, green, blue] = channels.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return red * 0.2126 + green * 0.7152 + blue * 0.0722;
  };
  const text = luminance(hex), pane = luminance('#22272e');
  return (Math.max(text, pane) + 0.05) / (Math.min(text, pane) + 0.05);
}

test('HTML mail keeps layout, styles, and CID images on a dark reading pane', () => {
  const message = {
    html: `<html><head><style>
      @import url(https://example.test/track.css);
      .card { color:#222; font-family:Georgia; padding:18px; background:#fff; }
      .hero { background-image:url(https://example.test/banner.png); background-size:cover; }
      @media(max-width:600px) { .card { width:100%; } }
    </style></head><body bgcolor="white" style="font-family:Georgia;background:#fff"><table cellpadding="12" cellspacing="0"><tr><td class="card" style="color:#000;font-weight:700;background-color:white"><img src="CID:LOGO%40EXAMPLE" width="120" height="40"><a href="https://example.test/read">Read</a><font color="#123456">News</font></td></tr></table><script>alert(1)</script></body></html>`,
    attachments: [{ contentId: '<logo@example>', contentType: 'image/png', content: Buffer.from('image') }]
  };
  const result = renderMessageHtml(message, { dark: true });
  assert.match(result.body, /<table cellpadding="12" cellspacing="0">/);
  assert.match(result.body, /^<div style="font-family:Georgia">/);
  assert.match(result.body, /class="card" style="color:#[0-9a-f]{6};font-weight:700"/);
  assert.match(result.body, /<font style="color:#[0-9a-f]{6}">News<\/font>/);
  for (const color of [...(result.body + result.styles).matchAll(/color:(#[0-9a-f]{6})/g)].map(match => match[1])) {
    assert.ok(contrastAgainstPane(color) >= 4.5, `${color} must be readable on the dark pane`);
  }
  assert.match(result.body, /src="data:image\/png;base64,aW1hZ2U="/);
  assert.match(result.body, /target="_blank" rel="noopener noreferrer"/);
  assert.match(result.styles, /@media\(max-width:600px\)/);
  assert.match(result.styles, /background-image:url\("https:\/\/example.test\/banner.png"\)/);
  assert.doesNotMatch(result.styles + result.body, /@import|background:#fff|background-color:white|<script|alert\(1\)/);
});

test('repeated CID references stay within the expanded HTML budget', () => {
  const content = Buffer.alloc(512 * 1024, 97);
  const html = '<img src="cid:repeat@example">'.repeat(80);
  const result = renderMessageHtml({ html, attachments: [{ contentId: '<repeat@example>', contentType: 'image/png', content }] });
  const inlined = (result.body.match(/data:image\/png;base64,/g) || []).length;
  assert.ok(inlined > 1 && inlined < 80, `expected a bounded subset of 80 CID references, got ${inlined}`);
  assert.ok(Buffer.byteLength(result.body, 'utf8') <= MAX_INLINED_HTML_BYTES + 1024);
});

test('HTML mail blocks active content and unsafe image URLs', () => {
  const result = renderMessageHtml({
    html: '<style>.x{background-image:url(javascript:alert(1));position:fixed;color:#123456}</style><p onclick="alert(1)" style="position:fixed;color:#111">Hello</p><img src="javascript:alert(1)" onerror="alert(1)"><img src="data:text/html;base64,PHNjcmlwdD4="><img src="http://example.test/photo.png">',
    attachments: []
  });
  assert.doesNotMatch(result.styles + result.body, /javascript:|onclick|onerror|position:fixed|background-image/);
  assert.match(result.body, /src="https:\/\/example.test\/photo.png"/);
  assert.match(result.body, /color:#[0-9a-f]{6}/);
  assert.doesNotMatch(result.body, /data:text\/html/);
});

test('sender CSS cannot break out of its style element', () => {
  const result = renderMessageHtml({
    html: '<style>.x</style foo="x"><img src="https://attacker.test/pixel"> {color:red}</style><p>Safe</p>',
    attachments: []
  });
  assert.doesNotMatch(result.styles, /<img|<\/style foo/);
  assert.match(result.styles, /\\3c \/style/);
  assert.equal(result.body, '<p>Safe</p>');
});

test('light reading pane retains original dark text color', () => {
  const result = renderMessageHtml({ html: '<p style="color:#111">Hello</p>', attachments: [] }, { dark: false });
  assert.match(result.body, /style="color:#111"/);
});

test('dark gray, red, and blue text become readable without flattening colors', () => {
  const result = renderMessageHtml({
    html: '<p style="color:#444">Gray</p><p style="color:#555">Gray 2</p><p style="color:darkred">Red</p><p style="color:darkblue">Blue</p><p style="color:#ff9900">Orange</p>',
    attachments: []
  });
  const colors = [...result.body.matchAll(/color:(#[0-9a-f]{6})/g)].map(match => match[1]);
  assert.equal(colors.length, 5);
  for (const color of colors) assert.ok(contrastAgainstPane(color) >= 4.5, color);
  assert.notEqual(colors[2], colors[3]);
  assert.equal(colors[4], '#ff9900');
});

test('oversized sender CSS is dropped before parsing', () => {
  const huge = 'a'.repeat(129 * 1024);
  const result = renderMessageHtml({
    html: `<style>.card{font-family:${huge}}</style><p style="font-family:${'b'.repeat(9 * 1024)}">Safe</p><p style="color:#444">Readable</p>`,
    attachments: []
  });
  assert.equal(result.styles, '');
  assert.doesNotMatch(result.body, /font-family:/);
  assert.match(result.body, /color:#[0-9a-f]{6}/);
});
