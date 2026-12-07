import assert from 'node:assert/strict';
import test from 'node:test';
import { readerColors, themeCss, themes } from '../themes.js';

function luminance(color) {
  const rgb = color.match(/[0-9a-f]{2}/gi).map(hex => parseInt(hex, 16) / 255);
  const [r, g, b] = rgb.map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}
function token(css, property) {
  return css.match(new RegExp(property + ':\\s*(#[a-f0-9]{6});', 'i'))[1];
}
test('text, links and primary buttons retain contrast across all palettes and custom accents', () => {
  for (const theme of themes) {
    for (const accent of [theme.accent, '#ffffff', '#000000', '#808080', '#ffff00', '#001890']) {
      const css = themeCss(theme.id, accent);
      const accentText = token(css, '--theme-accent-text');
      const muted = token(css, '--theme-muted');
      const onAccent = token(css, '--theme-on-accent');
      assert.ok(ratio(onAccent, accent) >= 4.5, theme.id + ' primary button');
      assert.ok(ratio(onAccent, token(css, '--accent-hover')) >= 4.5, theme.id + ' primary button hover');
      for (const surface of [theme.top, theme.reader, theme.panel, theme.sidebar, token(css, '--accent-selection'), token(css, '--theme-hover')]) {
        for (const foreground of [accentText, muted, theme.text]) {
          assert.ok(ratio(foreground, surface) >= 4.5, [theme.id, foreground, surface].join(' '));
        }
      }
      for (const lightPane of [true, false]) {
        const reader = readerColors(theme.id, accent, lightPane);
        const surface = lightPane ? '#f6f7f9' : theme.reader;
        assert.ok(ratio(reader.text, surface) >= 4.5);
        assert.ok(ratio(reader.link, surface) >= 4.5);
      }
    }
  }
});

test('ribbon icon colors remain legible in dark and light themes', () => {
  for (const theme of themes) {
    const css = themeCss(theme.id);
    for (const name of ['neutral', 'green', 'red', 'gold', 'purple', 'blue']) {
      const icon = token(css, '--ribbon-' + name);
      for (const background of [theme.panel, token(css, '--theme-raised')]) {
        assert.ok(ratio(icon, background) >= 4.5, [theme.id, name, icon, background].join(' '));
      }
    }
  }
});
