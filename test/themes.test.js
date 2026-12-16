'use strict';
// Themes and font sizes: every one offered has its colors or size in the stylesheet, and its text can be read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../shared/layout.ts');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const css = read('public', 'styles.css');
const app = read('web', 'src', 'app.css');
const TOKENS = ['bg', 'bg-2', 'surface', 'surface-2', 'surface-3', 'line', 'line-2', 'text', 'text-2', 'muted', 'faint'];

const colorsIn = (block) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/g)].map((m) => [m[1], m[2]]));
function colors(theme) {
  if (theme === 'dark') return colorsIn(css.slice(0, css.indexOf('}')));
  const selector = theme === 'light' ? '\n[data-theme="light"] {' : `\n[data-palette=${theme}] {`;
  const at = css.indexOf(selector);
  assert.ok(at >= 0, `${theme} has no colors`);
  return colorsIn(css.slice(at, css.indexOf('}', at)));
}
// WCAG 2 contrast between two colors.
const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const ADDED = L.LOOK.theme.filter((t) => t !== 'dark' && t !== 'light');

test('there are twelve themes, and boards saved with dark or light keep theirs', () => {
  assert.equal(L.LOOK.theme.length, 12);
  for (const theme of L.LOOK.theme) assert.equal(L.sanitize({ page: { root: { props: { theme } }, content: [] } }).page.root.props.theme, theme);
  assert.equal(L.sanitize({ page: { root: { props: { theme: 'neon' } }, content: [] } }).page.root.props.theme, 'dark');
});

test('every added theme sets every color, and its text can be read on cards and on the page', () => {
  for (const theme of ADDED) {
    const c = colors(theme);
    for (const t of TOKENS) assert.ok(c[t], `${theme} has no --${t}`);
    assert.equal(light(c.bg) > 0.5, L.isLight(theme), `${theme} is listed as the wrong kind`);
    for (const on of ['bg', 'bg-2', 'surface', 'surface-2']) {
      for (const t of ['text', 'text-2', 'muted']) assert.ok(contrast(c[t], c[on]) >= 4.5, `${theme}: ${t} on ${on} is ${contrast(c[t], c[on]).toFixed(2)}`);
      assert.ok(contrast(c.faint, c[on]) >= 3, `${theme}: faint on ${on} is ${contrast(c.faint, c[on]).toFixed(2)}`);
    }
  }
});

test('high contrast is stricter: all its text reaches 7 to 1', () => {
  const c = colors('contrast');
  for (const on of ['bg', 'surface', 'surface-2']) for (const t of ['text', 'text-2', 'muted', 'faint']) assert.ok(contrast(c[t], c[on]) >= 7, `${t} on ${on}`);
});

test('every theme comes with a design whose accent stands out', () => {
  for (const theme of ADDED) {
    const d = Object.values(L.DESIGNS).find((x) => x.look.theme === theme);
    assert.ok(d, `${theme} has no design`);
    const c = contrast(d.look.accent, d.look.backgroundColor || colors(theme).bg);
    assert.ok(c >= 3, `${d.name}: accent is ${c.toFixed(2)}`);
  }
});

test('six font sizes for the page and for each part, each bigger than the last', () => {
  const order = ['smaller', 'small', 'normal', 'large', 'larger', 'largest'];
  assert.deepEqual(L.TEXT_SIZES.map((s) => s.value), order);
  assert.deepEqual([...L.LOOK.textSize].sort(), [...order].sort());
  assert.deepEqual([...L.STYLE.textSize], order.filter((x) => x !== 'normal'));
  const zoom = (from, text) => { const m = text.match(new RegExp(`${from}[^{]*\\{[^}]*(?:zoom|--page-zoom): ([\\d.]+)`)); assert.ok(m, from); return Number(m[1]); };
  for (const [from, text] of [['html\\[data-text-size=', css], ['\\n\\.part\\[data-text-size=', app]]) {
    const sizes = order.map((x) => (x === 'normal' ? 1 : zoom(`${from}${x}\\]`, text)));
    assert.deepEqual(sizes, [...sizes].sort((a, b) => a - b));
    assert.equal(new Set(sizes).size, 6);
  }
  for (const s of L.TEXT_SIZES) if (s.value !== 'normal') assert.equal(Math.round(zoom(`html\\[data-text-size=${s.value}\\]`, css) * 100), s.percent);
});
