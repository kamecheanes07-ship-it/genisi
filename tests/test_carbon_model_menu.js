// Verify the retired Carbon option is gone and announced Genisi 5 models stay locked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('static/index.html', 'utf8');
const start = html.indexOf('  function selectRouteMode(_mode){');
const end = html.indexOf('  async function discoverGradio(', start);
assert(start >= 0 && end > start, 'final model menu override not found');
let items, applied = 0, deepSyncs = 0;
const voiceModel = { innerHTML: '' };
const storage = { g3_route_mode: 'carbon' };
const context = {
  state: { routeMode: 'auto' }, S: { model: 'auto', lang: 'ar' },
  ROUTE_NAMES: { auto: 'Genisi 4 Atlas', qwen_omni: 'Genisi 4 Atlas' },
  ROUTE_DESCRIPTIONS: { auto: 'Atlas' },
  localStorage: { setItem: (key, value) => { storage[key] = value; } },
  syncDeep: () => deepSyncs++, applyLang: () => applied++,
  openPop: (_id, _anchor, menu) => { items = menu; },
  I: { sliders: '', chev: '▼' }, $: () => voiceModel, openSettings: () => {}, T: () => ({ settings: 'الإعدادات' }),
  modelLabel: null, openModelMenu: null,
};
vm.createContext(context);
vm.runInContext(html.slice(start, end), context);
context.openModelMenu({});
assert.deepEqual(Array.from(items, (item) => item.label).filter(Boolean), [
  'Genisi 4 Atlas', 'Genisi 5 Aether', 'Genisi 5 Nexus', 'الإعدادات',
]);
const atlas = items.find((item) => item.label === 'Genisi 4 Atlas');
const aether = items.find((item) => item.label === 'Genisi 5 Aether');
const nexus = items.find((item) => item.label === 'Genisi 5 Nexus');
assert(atlas && atlas.sel && !atlas.disabled && typeof atlas.fn === 'function');
assert(aether && nexus && aether.disabled && !nexus.disabled);
assert.equal(context.modelLabel(), 'Genisi 4 Atlas');
assert(!items.some((item) => item.label === 'Genisi 4.1 Carbon'));
atlas.fn();
assert.equal(context.state.routeMode, 'auto');
assert.equal(context.S.model, 'auto');
assert.equal(storage.g3_route_mode, 'auto');
assert.equal(context.modelLabel(), 'Genisi 4 Atlas');
assert(voiceModel.innerHTML.includes('Genisi 4 Atlas'));
assert.equal(applied, 1);
assert.equal(deepSyncs, 1);
console.log('Retired model / locked Genisi 5 menu tests passed');
