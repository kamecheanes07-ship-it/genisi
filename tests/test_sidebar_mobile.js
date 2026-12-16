const assert = require('node:assert/strict');
const fs = require('node:fs');
const html = fs.readFileSync('static/index.html', 'utf8');

assert(html.includes('height:var(--visual-viewport-height,100dvh)'), 'mobile sidebar should use the visible viewport height');
assert(html.includes('#sidebar .sb-scroll{flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto'), 'sidebar history should shrink and scroll instead of pushing the footer offscreen');
assert(html.includes('#sidebar .sb-bottom{margin-top:8px;flex:0 0 auto}'), 'sidebar account/sync actions should remain visible');
assert(html.includes("setProperty('--visual-viewport-height', Math.round(height) + 'px')"));
assert(html.includes("setProperty('--visual-viewport-top', Math.round(top) + 'px')"));
assert(html.includes("addEventListener('resize', syncMobileKeyboardInset"));
console.log('Mobile sidebar viewport sizing and pinned footer checks passed');
