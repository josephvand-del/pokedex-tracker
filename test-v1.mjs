/* Pokedex Tracker v1 harness.
   Loads app.js in a VM with a stub DOM + stub fetch/localStorage and asserts
   the data/logic layer: species load, state seed, species count, tracker
   counts, the off-by-one fix, search filter, and owned toggling.
   Run: node test-v1.mjs   (must end with ALL PASS)
*/
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const appSrc = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
const speciesJson = JSON.parse(fs.readFileSync(path.join(DIR, 'data/species.json'), 'utf8'));
const collectionJson = JSON.parse(fs.readFileSync(path.join(DIR, 'data/collection.json'), 'utf8'));

/* ----- stub DOM ----- */
function makeEl() {
  const el = {
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    style: {},
    dataset: {},
    children: [],
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    removeEventListener() {},
    setAttribute() {},
    getAttribute() { return null; },
    appendChild(c) { this.children.push(c); return c; },
    remove() {},
    click() {},
    querySelector() { return makeEl(); },
    querySelectorAll() { return []; },
    closest() { return null; },
    textContent: '',
    innerHTML: '',
    value: '',
  };
  return el;
}
const els = {};
function q(sel) {
  if (!els[sel]) els[sel] = makeEl();
  return els[sel];
}
const store = new Map();
const localStorageStub = {
  getItem(k) { return store.has(k) ? store.get(k) : null; },
  setItem(k, v) { store.set(k, String(v)); },
  removeItem(k) { store.delete(k); },
};

/* ----- stub fetch: local data files + a canned TCGdex card ----- */
const tcgMockCard = {
  id: 'swsh12-090', name: 'Hisuian Arcanine V', dexId: [59],
  set: { name: 'Silver Tempest', id: 'swsh12' }, rarity: 'Holo Rare V',
  image: 'https://assets.tcgdex.net/en/swsh/swsh12/090',
  pricing: { tcgplayer: { unit: 'USD', holofoil: { marketPrice: 1.01 } }, cardmarket: { unit: 'EUR', avg: 0.87 } },
};
function stubFetch(url) {
  if (url === 'data/species.json') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(speciesJson) });
  }
  if (url === 'data/collection.json') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(collectionJson) });
  }
  if (url.startsWith('https://api.tcgdex.net/v2/en/cards?name=')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 'swsh12-090', localId: '090', name: 'Hisuian Arcanine V', image: 'https://assets.tcgdex.net/en/swsh/swsh12/090' }]) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/swsh12-090') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(tcgMockCard) });
  }
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
}

const sandbox = {
  console,
  setTimeout, clearTimeout, Promise, JSON, Math, Number, String, Array, Object,
  URL, Blob,
  document: {
    querySelector: q,
    querySelectorAll: () => [],
    createElement: () => makeEl(),
    addEventListener() {},
    documentElement: makeEl(),
    body: makeEl(),
  },
  window: { addEventListener() {} },
  navigator: {},
  location: { reload() {} },
  localStorage: localStorageStub,
  fetch: stubFetch,
};
sandbox.window = sandbox.window;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

let failures = [];
function check(name, cond, extra) {
  if (cond) console.log('PASS  ' + name);
  else { failures.push(name); console.log('FAIL  ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); }
}

vm.runInContext(appSrc, sandbox);

// Wait for init's async data load, then assert.
async function waitFor(fn, tries = 100) {
  for (let i = 0; i < tries; i++) {
    try { if (fn()) return true; } catch (e) {}
    await new Promise(r => setTimeout(r, 50));
  }
  return false;
}

const ready = await waitFor(() => {
  const c = vm.runInContext('typeof state !== "undefined" && state !== null', sandbox);
  return c === true;
});
check('app initializes (state seeded)', ready);
if (!ready) { console.log('ABORT: app did not initialize'); process.exit(1); }

const ctx = (expr) => vm.runInContext(expr, sandbox);

// 1. Species
check('species = 1025', ctx('SPECIES.length') === 1025, ctx('SPECIES.length'));
check('species ids 1..1025 complete', ctx('SPECIES.every(s => s.id >= 1 && s.id <= 1025) && new Set(SPECIES.map(s => s.id)).size === 1025'));
check('species 59 is Arcanine (fire)', JSON.stringify(ctx('SPECIES.find(s => s.id === 59)')) === JSON.stringify({ id: 59, name: 'arcanine', display: 'Arcanine', types: ['fire'], search: 'Arcanine' }));

// 2. State seed
check('state entries = 2078', ctx('state.entries.length') === 2078, ctx('state.entries.length'));
check('owned = 1290', ctx('state.entries.filter(e => e.owned).length') === 1290);
check('need = 788', ctx('state.entries.filter(e => !e.owned).length') === 788);

// 3. Species registered (Alphabet base)
check('species registered = 1022/1025', ctx('speciesOwnedCount()') === 1022, ctx('speciesOwnedCount()'));
check('species still need = Munchlax, Noctowl, Rockruff',
  JSON.stringify(ctx('state.entries.filter(e => e.tab === "Alphabet" && e.dex && !e.variant && !e.owned).map(e => e.pokemon)')) === JSON.stringify(['Munchlax', 'Noctowl', 'Rockruff']));

// 4. Off-by-one fix (Regional Forms + Other Formes shifted up one row)
check('Regional Forms row 3 Arcanine card = Hisuian Arcanine V',
  ctx('entryById("Regional Forms::3").tcg_card') === 'Hisuian Arcanine V',
  ctx('entryById("Regional Forms::3") && entryById("Regional Forms::3").tcg_card'));
check('Regional Forms row 4 Articuno card = Galarian Articuno V',
  ctx('entryById("Regional Forms::4").tcg_card') === 'Galarian Articuno V',
  ctx('entryById("Regional Forms::4") && entryById("Regional Forms::4").tcg_card'));
check('Regional Forms row 5 Avalugg card = Hisuian Avalugg',
  ctx('entryById("Regional Forms::5").tcg_card') === 'Hisuian Avalugg',
  ctx('entryById("Regional Forms::5") && entryById("Regional Forms::5").tcg_card'));
check('Regional Forms row 3 card_id = swsh12-090',
  ctx('entryById("Regional Forms::3").card_id') === 'swsh12-090',
  ctx('entryById("Regional Forms::3") && entryById("Regional Forms::3").card_id'));

// 5. Tracker counts
check('Regional Forms tracker = 53/57', ctx('trackerCount("regional-forms")') === '53/57', ctx('trackerCount("regional-forms")'));
check('Mega/Gigantamax tracker = 4/148', ctx('trackerCount("mega-gmax")') === '4/148', ctx('trackerCount("mega-gmax")'));
check('Radiant/Shiny tracker = 4/195', ctx('trackerCount("radiant-shiny")') === '4/195', ctx('trackerCount("radiant-shiny")'));
check('Unown tracker = 28 entries', ctx('trackerEntries("unown").length') === 28, ctx('trackerEntries("unown").length'));

// 6. Search filter
vm.runInContext('query = "pika"; filter = "all";', sandbox);
check('search "pika" finds Pikachu only',
  JSON.stringify(ctx('filteredSpecies().map(s => s.display)')) === JSON.stringify(['Pikachu']));
vm.runInContext('query = "59";', sandbox);
check('search "59" finds Arcanine by dex',
  JSON.stringify(ctx('filteredSpecies().map(s => s.display)')) === JSON.stringify(['Arcanine']));
vm.runInContext('query = ""; filter = "need";', sandbox);
check('filter "need" shows 3 species (Munchlax, Noctowl, Rockruff)',
  ctx('filteredSpecies().length') === 3, ctx('filteredSpecies().length'));
vm.runInContext('query = ""; filter = "all";', sandbox);

// 7. Toggle persists
const before = ctx('entryById("Alphabet::35") ? entryById("Alphabet::35").owned : null');
vm.runInContext('toggleEntry(entryById("Alphabet::35").id);', sandbox);
const after = ctx('entryById("Alphabet::35").owned');
check('toggle flips owned and persists to localStorage', before === true && after === false, { before, after });
check('localStorage has updated state', JSON.parse(store.get('pokedex-tracker-v1')).entries.find(e => e.id === 'Alphabet::35').owned === false);
// restore
vm.runInContext('toggleEntry(entryById("Alphabet::35").id);', sandbox);

// 8. TCGdex price parsing + species card fetch (mocked)
check('priceFromDetail reads TCGplayer USD + Cardmarket EUR',
  JSON.stringify(ctx('priceFromDetail(' + JSON.stringify(tcgMockCard) + ')')) === JSON.stringify({ usd: 1.01, eur: 0.87 }));
const cards = await vm.runInContext('fetchSpeciesCards(SPECIES.find(s => s.id === 59))', sandbox);
check('fetchSpeciesCards(Arcanine) returns the mocked card, dex-filtered', Array.isArray(cards) && cards.length === 1 && cards[0].id === 'swsh12-090', cards && cards.length);

// 9. Render paths do not throw
try {
  vm.runInContext('render(); renderDrawer(); updateProgress();', sandbox);
  check('render / renderDrawer / updateProgress do not throw', true);
} catch (e) {
  check('render / renderDrawer / updateProgress do not throw', false, String(e));
}

console.log(failures.length === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures.join(', '));
process.exit(failures.length === 0 ? 0 : 1);
