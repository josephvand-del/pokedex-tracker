/* Pokedex Tracker v11 harness.
   Loads app.js in a VM with a stub DOM + stub fetch/localStorage and asserts
   the data/logic layer: species load, v1->v2 state migration, species count,
   tracker counts, the off-by-one fix (card/image/region), price coverage,
   finishes, variant search/matching, variant images, fossil expansion,
   per-finish toggling, the scanner's name extraction, and the finish picker.
   v4 adds: the 9-key finish shape (full price ranges), Generations,
   completed/mastered counts, the progress ring, finish badge codes,
   Cardmarket-per-finish pricing, the card detail, and the bottom nav views.
   v5 adds: no Reset button, version in the drawer footer, per-finish card
   images (overlay — TCGdex has no per-finish image), and the owned-state
   sync fix (big tile toggle toggles the displayed finish; toggles refresh
   the open species grid). v8 REMOVES all of those overlays: every card
   shows its real TCGdex image and the finish is a text badge only.
   v6 adds: the Dex collection import (Dex is the source of truth for owned;
   1,207 new TCG Cards entries; a version-gated re-seed in loadState so the
   import takes effect over stored toggles for Dex-synced entries only), and
   the redesigned per-finish holo overlays (frame-only reverse holo with a
   gray star pattern and no rainbow; art-only holofoil; new Cosmos / Quick
   Ball / Love Ball / 30th Anniversary / Trick or Trade finishes) — all
   removed again in v8 (see above).
   v7 adds: the full species-registration audit (Noctowl + Rockruff were
   owned in TCG Cards/Dex but showed as need because registration read
   only the Alphabet base entry). Registration now derives from the WHOLE
   collection (any owned entry with that dex); the two Alphabet entries
   carry the Dex card + Reverse Holo finish; a version-gated
   registration_fix in loadState upgrades them on Joseph's stored state;
   and the Dex re-seed is gated to stored.version < dex_import.version so
   it does not re-run (and revert his toggles) on later version bumps.
   v8 removes: every holo pattern overlay (all .fin-ov-* classes, the
   --mask-frame/--mask-art variables, FINISH_OVERLAY and finishOverlayHtml).
   Cards show the real TCGdex image; the finish is a text badge only.
   v9 restores a REAL holo overlay — but only the real per-card, per-era
   foil mask from the index (Malie for SV/Mega, poke-holo for SWSH), never
   a generic pattern. The index is data/holo-masks.json (generated from
   data/holo-patterns.json, see holo-pattern-audit.md). A finish with no
   mask in the index renders badge-only. Asserts: a reverse holo card
   renders a real Malie/poke-holo mask (not a generic overlay), a card
   with no mask renders no overlay, and the mask URL/ID resolves for a
   sample SV card and a sample SWSH card.
   v11 removes the Card / Cameo / Grid / Split tabs — the detail is grid
   only, no tab bar. And it fixes the REAL reason the holo pattern was
   missing in "a TON of places" (reproduced 2026-12-07): the tile badge
   finish was the first owned finish (or first finish), and FINISH_ORDER
   puts 'normal' first, so almost every tile displayed Normal and never
   asked for a mask even when the card had a reverse holo. v11 adds
   displayFinish: the tile / card detail display the first owned finish
   with a real mask, else the first finish with a real mask, else the
   first owned, else the first — so tiles show the foil finish and its
   pattern. It also re-renders an open card detail when the masks index
   arrives (before v11 only the species grid re-rendered) and retries
   the masks fetch once on failure.
   v12 adds: the variant sort dropdown + Hide digital toggle in the variant
   detail (default cheapest first), the Burmy cloak / Furfrou trim variant
   map (green->Plant Cloak, white->Sandy Cloak, pink->Trash Cloak; Furfrou
   pink->B1-207 Heart, blue->B1-208 Pharaoh, red->B1a-065 Dandy,
   purple->B2-141 Debutante), the corrected tracked cards for those seven
   entries (Burmy dp3-78/79/80 with real prices; Furfrou Pocket trim
   cards), and the Android back-button history stack (each overlay pushes
   one entry; popstate closes the topmost overlay or restores the species
   detail beneath a variant).
   Run: node test-v12.mjs   (must end with ALL PASS)
*/
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const appSrc = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
const speciesJson = JSON.parse(fs.readFileSync(path.join(DIR, 'data/species.json'), 'utf8'));
const collectionJson = JSON.parse(fs.readFileSync(path.join(DIR, 'data/collection.json'), 'utf8'));
const holoMasksJson = JSON.parse(fs.readFileSync(path.join(DIR, 'data/holo-masks.json'), 'utf8'));
const holoPatternsJson = JSON.parse(fs.readFileSync(path.join(DIR, 'data/holo-patterns.json'), 'utf8'));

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

/* ----- pre-seed a v1-shaped state (Joseph's stored toggles) -----
   Build it from the v2 data stripped back to the v1 shape, with two entries
   toggled OFF, to prove the v1->v2 migration keeps his toggles and seeds
   per-finish ownership for entries that stayed owned. */
const v1Entries = [];
for (const tab of Object.keys(collectionJson.tabs)) {
  for (const e of collectionJson.tabs[tab].entries) {
    v1Entries.push({
      id: e.id, tab: e.tab, row: e.row, pokemon: e.pokemon, variant: e.variant,
      region: e.region, tcg_card: e.tcg_card, image_url: e.image_url,
      card_id: e.card_id, dex: e.dex, owned: e.owned,
      price_usd: e.price_usd, price_eur: e.price_eur,
    });
  }
}
for (const e of v1Entries) {
  // Toggle off two OWNED entries that are neither base-dex entries (which
  // would move the species count) nor in a tracker whose count is asserted
  // below, so the migration assertions stay clean.
  if (e.id === 'Other Formes::3' || e.id === 'Regional::4') e.owned = false;
}
// An entry Joseph added in the app (TCG Cards tab) that does not exist in the
// shipped data: the merge must keep it, owned, with finishes_owned seeded.
v1Entries.push({
  id: 'TCG Cards::99', tab: 'TCG Cards', row: 1, pokemon: 'Pikachu', variant: null,
  region: null, tcg_card: 'Pikachu', image_url: null, card_id: 'sv03.5-025',
  dex: 25, owned: true, price_usd: 0.5, price_eur: 0.4,
});
store.set('pokedex-tracker-v1', JSON.stringify({ version: 1, entries: v1Entries }));

/* ----- stub fetch: local data files + canned TCGdex cards ----- */
const tcgMockCard = {
  id: 'swsh12-090', name: 'Hisuian Arcanine V', dexId: [59],
  set: { name: 'Silver Tempest', id: 'swsh12' }, rarity: 'Holo Rare V',
  image: 'https://assets.tcgdex.net/en/swsh/swsh12/090',
  pricing: { tcgplayer: { unit: 'USD', holofoil: { marketPrice: 1.01 } }, cardmarket: { unit: 'EUR', avg: 0.87 } },
};
const multiFinishCard = {
  id: 'sv03.5-025', name: 'Pikachu', dexId: [25],
  set: { name: '151', id: 'sv03.5' }, rarity: 'Illustration Rare',
  image: 'https://assets.tcgdex.net/en/sv/sv03.5/025',
  pricing: {
    tcgplayer: {
      unit: 'USD',
      normal: { marketPrice: 0.5 },
      holofoil: { marketPrice: 2.0 },
      'reverse-holofoil': { marketPrice: 1.5 },
      'pokeball-pattern': { marketPrice: 5.0 },
      'masterball-pattern': { marketPrice: 25.0 },
    },
    cardmarket: { unit: 'EUR', avg: 0.4, 'avg-holo': 1.8 },
  },
};
const cardmarketOnlyCard = {
  id: 'swsh4.5sv-SV014', name: 'Appletun', dexId: [842],
  set: { name: 'Shining Fates', id: 'swsh4.5sv' }, rarity: 'Shiny Rare',
  image: null,
  pricing: { tcgplayer: null, cardmarket: { unit: 'EUR', avg: 3.4, 'avg-holo': 7.68 } },
};
const noPriceCard = {
  id: 'sma-SV37', name: 'Altaria', dexId: [334],
  set: { name: 'Hidden Fates', id: 'sma' }, rarity: 'Shiny Rare',
  image: 'https://assets.tcgdex.net/en/sm/sma/SV37',
  pricing: { tcgplayer: null, cardmarket: null },
};
// v5: a card with NO entry in the data, used to test the big-toggle
// "add a new card" path (it must add the DISPLAYED finish, not normal).
const noEntryCard = {
  id: 'sv05-051', name: 'Testmon', dexId: [25],
  set: { name: 'Test Set', id: 'sv05' }, rarity: 'Common',
  image: 'https://assets.tcgdex.net/en/sv/sv05/051',
  variants: { normal: true, holo: false, reverse: true, firstEdition: false },
  pricing: {
    tcgplayer: {
      unit: 'USD',
      normal: { marketPrice: 1.0, lowPrice: 0.5, midPrice: 0.8, highPrice: 2.0 },
      'reverse-holofoil': { marketPrice: 3.0, lowPrice: 2.0, midPrice: 2.5, highPrice: 4.0 },
    },
    cardmarket: { unit: 'EUR', avg: 0.9, 'avg-holo': 1.5 },
  },
};
function stubFetch(url) {
  if (url === 'data/species.json') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(speciesJson) });
  }
  if (url === 'data/collection.json') {
    // Deep copy: the real fetch returns a freshly parsed object, and
    // loadState mutates its entries in place — the harness's pristine copy
    // must not be polluted by the merge.
    return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(JSON.stringify(collectionJson))) });
  }
  if (url === 'data/holo-masks.json') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(JSON.parse(JSON.stringify(holoMasksJson))) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/series/tcgp') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'tcgp', name: 'Pokémon TCG Pocket', sets: [{ id: 'A1' }, { id: 'A2a' }, { id: 'B1' }, { id: 'B1a' }, { id: 'B2' }] }) });
  }
  if (url.startsWith('https://api.tcgdex.net/v2/en/cards?name=Burmy')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve([
      { id: 'dp3-78', localId: '78', name: 'Burmy Plant Cloak', image: 'https://assets.tcgdex.net/en/dp/dp3/78' },
      { id: 'dp3-79', localId: '79', name: 'Burmy Sandy Cloak', image: 'https://assets.tcgdex.net/en/dp/dp3/79' },
      { id: 'dp3-80', localId: '80', name: 'Burmy Trash Cloak', image: 'https://assets.tcgdex.net/en/dp/dp3/80' },
      { id: 'xy10-2', localId: '2', name: 'Burmy', image: 'https://assets.tcgdex.net/en/xy/xy10/2' },
    ]) });
  }
  if (url.startsWith('https://api.tcgdex.net/v2/en/cards?name=Furfrou')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve([
      { id: 'xy0-32', localId: '32', name: 'Furfrou', image: 'https://assets.tcgdex.net/en/xy/xy0/32' },
      { id: 'B1-207', localId: '207', name: 'Furfrou', image: 'https://assets.tcgdex.net/en/tcgp/B1/207' },
      { id: 'B1-208', localId: '208', name: 'Furfrou', image: 'https://assets.tcgdex.net/en/tcgp/B1/208' },
      { id: 'B1a-065', localId: '065', name: 'Furfrou', image: 'https://assets.tcgdex.net/en/tcgp/B1a/065' },
      { id: 'B2-141', localId: '141', name: 'Furfrou', image: 'https://assets.tcgdex.net/en/tcgp/B2/141' },
    ]) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/dp3-78') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'dp3-78', name: 'Burmy Plant Cloak', dexId: [412], set: { name: 'Secret Wonders', id: 'dp3' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/dp/dp3/78', variants: { normal: true, holo: false, reverse: true, firstEdition: false }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.89 }, 'reverse-holofoil': { marketPrice: 3.63 } }, cardmarket: { unit: 'EUR', avg: 0.21, 'avg-holo': 0.73 } } }) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/dp3-79') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'dp3-79', name: 'Burmy Sandy Cloak', dexId: [412], set: { name: 'Secret Wonders', id: 'dp3' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/dp/dp3/79', variants: { normal: true, holo: false, reverse: true, firstEdition: false }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.7 }, 'reverse-holofoil': { marketPrice: 2.44 } }, cardmarket: { unit: 'EUR', avg: 0.17, 'avg-holo': 0.95 } } }) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/dp3-80') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'dp3-80', name: 'Burmy Trash Cloak', dexId: [412], set: { name: 'Secret Wonders', id: 'dp3' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/dp/dp3/80', variants: { normal: true, holo: false, reverse: true, firstEdition: false }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 1.19 }, 'reverse-holofoil': { marketPrice: 4.17 } }, cardmarket: { unit: 'EUR', avg: 0.27, 'avg-holo': 0.3 } } }) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/B1-207') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'B1-207', name: 'Furfrou', dexId: [676], set: { name: 'Mega Rising', id: 'B1' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/tcgp/B1/207', variants: { normal: true, holo: false, reverse: false, firstEdition: false }, pricing: { tcgplayer: null, cardmarket: null } }) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/B1-208') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'B1-208', name: 'Furfrou', dexId: [676], set: { name: 'Mega Rising', id: 'B1' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/tcgp/B1/208', variants: { normal: true, holo: false, reverse: false, firstEdition: false }, pricing: { tcgplayer: null, cardmarket: null } }) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/B1a-065') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'B1a-065', name: 'Furfrou', dexId: [676], set: { name: 'Crimson Blaze', id: 'B1a' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/tcgp/B1a/065', variants: { normal: true, holo: false, reverse: false, firstEdition: false }, pricing: { tcgplayer: null, cardmarket: null } }) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/B2-141') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'B2-141', name: 'Furfrou', dexId: [676], set: { name: 'Fantastical Parade', id: 'B2' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/tcgp/B2/141', variants: { normal: true, holo: false, reverse: false, firstEdition: false }, pricing: { tcgplayer: null, cardmarket: null } }) });
  }
  if (url.startsWith('https://api.tcgdex.net/v2/en/cards?name=')) {
    return Promise.resolve({ ok: true, json: () => Promise.resolve([{ id: 'swsh12-090', localId: '090', name: 'Hisuian Arcanine V', image: 'https://assets.tcgdex.net/en/swsh/swsh12/090' }]) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/swsh12-090') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(tcgMockCard) });
  }
  if (url === 'https://api.tcgdex.net/v2/en/cards/sv05-051') {
    return Promise.resolve({ ok: true, json: () => Promise.resolve(noEntryCard) });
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
    head: makeEl(),
  },
  window: {
    _listeners: {},
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); },
    scrollTo() {},
  },
  navigator: {},
  location: { reload() {} },
  localStorage: localStorageStub,
  fetch: stubFetch,
};
sandbox.window = sandbox.window;
sandbox.globalThis = sandbox;
// v12: stub history. back()/go(-n) pop entries and synchronously fire the
// recorded popstate listeners, like the browser does for the back button.
function firePopstate() {
  (sandbox.window._listeners.popstate || []).slice().forEach(function (fn) { fn({}); });
}
sandbox.history = {
  _entries: [],
  get length() { return this._entries.length; },
  pushState(s) { this._entries.push(s); },
  back() { if (this._entries.length) { this._entries.pop(); firePopstate(); } },
  go(n) {
    if (n < 0) {
      const steps = Math.min(-n, this._entries.length);
      for (let i = 0; i < steps; i++) this._entries.pop();
      if (steps) firePopstate();
    }
  },
};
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

// 2. Data file counts, then state seed + v1->v2 migration (pre-seeded store
// had 2 entries toggled off + 1 app-added TCG Cards entry)
const fileEntries = Object.values(collectionJson.tabs).flatMap(t => t.entries);
check('data file = 3310 entries / 2537 owned / 773 need',
  fileEntries.length === 3310 &&
  fileEntries.filter(e => e.owned).length === 2537 &&
  fileEntries.filter(e => !e.owned).length === 773,
  { n: fileEntries.length, owned: fileEntries.filter(e => e.owned).length });
check('state version = 12', ctx("state.version") === 12, ctx('state.version'));
check('state entries = 3311 (3310 fresh + 1 kept app-added TCG Cards entry)', ctx('state.entries.length') === 3311, ctx('state.entries.length'));
check('owned = 2536 (2537 - 2 toggled off in the stored v1 state + 1 TCG Cards)', ctx('state.entries.filter(e => e.owned).length') === 2536, ctx('state.entries.filter(e => e.owned).length'));
check('need = 775', ctx('state.entries.filter(e => !e.owned).length') === 775);
check('migration keeps a v1 toggle-off (Regional::4 Basculin stays need)',
  ctx('entryById("Regional::4").owned') === false, ctx('entryById("Regional::4") && entryById("Regional::4").owned'));
check('migration clears finishes_owned for a toggled-off entry',
  JSON.stringify(ctx('entryById("Other Formes::3").finishes_owned')) === JSON.stringify({}));
check('migration seeds the primary finish for an entry that stayed owned (Radiant Alakazam)',
  JSON.stringify(ctx('entryById("Radiant Shiny::2").finishes_owned')) === JSON.stringify({ holofoil: true }),
  ctx('entryById("Radiant Shiny::2") && entryById("Radiant Shiny::2").finishes_owned'));
check('migration keeps a card added in the app (TCG Cards entry survives, owned)', (() => {
  const e = ctx('entryById("TCG Cards::99")');
  return e && e.owned === true && e.card_id === 'sv03.5-025';
})());

// 3. Species registered (Alphabet base)
check('species registered = 1024/1025', ctx('speciesOwnedCount()') === 1024, ctx('speciesOwnedCount()'));
check('species still need = Munchlax only',
  JSON.stringify(ctx('state.entries.filter(e => e.tab === "Alphabet" && e.dex && !e.variant && !e.owned).map(e => e.pokemon)')) === JSON.stringify(['Munchlax']));

// 4. Off-by-one fix (Regional Forms: card/image AND region shifted up one row)
check('Regional Forms row 3 Arcanine card = Hisuian Arcanine V',
  ctx('entryById("Regional Forms::3").tcg_card') === 'Hisuian Arcanine V',
  ctx('entryById("Regional Forms::3") && entryById("Regional Forms::3").tcg_card'));
check('Regional Forms row 3 Arcanine region = Hisuian (region column fixed too)',
  ctx('entryById("Regional Forms::3").region') === 'Hisuian',
  ctx('entryById("Regional Forms::3") && entryById("Regional Forms::3").region'));
check('Regional Forms row 4 Articuno region = Galarian',
  ctx('entryById("Regional Forms::4").region') === 'Galarian',
  ctx('entryById("Regional Forms::4") && entryById("Regional Forms::4").region'));
check('Regional Forms row 4 Articuno card = Galarian Articuno V',
  ctx('entryById("Regional Forms::4").tcg_card') === 'Galarian Articuno V',
  ctx('entryById("Regional Forms::4") && entryById("Regional Forms::4").tcg_card'));

// 5. Price coverage (audit fixes)
check('entries with a card = 2125 (was 920 before the v6 Dex import)',
  fileEntries.filter(e => e.card_id).length === 2125, fileEntries.filter(e => e.card_id).length);
check('entries with a price = 710 (was 711 before v12: +3 Burmy dp3 priced, -4 Furfrou Pocket unpriced)',
  fileEntries.filter(e => e.price_usd != null || e.price_eur != null).length === 710,
  fileEntries.filter(e => e.price_usd != null || e.price_eur != null).length);
check('swsh4.5sv rewrite: Alcremie card_id = swsh4.5sv-SV058',
  ctx('entryById("Radiant Shiny::3").card_id') === 'swsh4.5sv-SV058',
  ctx('entryById("Radiant Shiny::3") && entryById("Radiant Shiny::3").card_id'));
check('swsh4.5sv card has a Cardmarket EUR price (3.70) and no USD price',
  ctx('entryById("Radiant Shiny::3").price_eur') === 3.7 && ctx('entryById("Radiant Shiny::3").price_usd') === null,
  { eur: ctx('entryById("Radiant Shiny::3").price_eur'), usd: ctx('entryById("Radiant Shiny::3").price_usd') });
check('swsh4.5sv card finishes = [cardmarket]',
  JSON.stringify(ctx('entryById("Radiant Shiny::3").finishes')) === JSON.stringify(['cardmarket']));
check('Pocket card flagged: Arceus type form price_note = pocket',
  ctx('entryById("Other Formes::9").price_note') === 'pocket',
  ctx('entryById("Other Formes::9") && entryById("Other Formes::9").price_note'));

// 6. Name resolution (cards that had a name but no id in v1)
check('Mega Abomasnow ex resolved to me01-036',
  ctx('entryById("Mega / Gigantamax::3").card_id') === 'me01-036',
  ctx('entryById("Mega / Gigantamax::3") && entryById("Mega / Gigantamax::3").card_id'));
check('M Aggron-EX resolved to xy5-94',
  ctx('entryById("Mega / Gigantamax::7").card_id') === 'xy5-94',
  ctx('entryById("Mega / Gigantamax::7") && entryById("Mega / Gigantamax::7").card_id'));
check('Charizard VMAX resolved to swsh3-20',
  ctx('entryById("Mega / Gigantamax::31").card_id') === 'swsh3-20',
  ctx('entryById("Mega / Gigantamax::31") && entryById("Mega / Gigantamax::31").card_id'));
check('Unown A resolved to dp1-65',
  ctx('entryById("Alphabet::8").card_id') === 'dp1-65',
  ctx('entryById("Alphabet::8") && entryById("Alphabet::8").card_id'));
check('Cyclizar ex resolved to svp-018',
  ctx('entryById("crystal::2").card_id') === 'svp-018',
  ctx('entryById("crystal::2") && entryById("crystal::2").card_id'));

// 7. Fossils
check('fossil tab = 30 entries (25 species + 5 Silvally rows)',
  ctx('trackerEntries("fossil").length') === 30, ctx('trackerEntries("fossil").length'));
check('fossil tracker = 6/30 (v6 Dex import made 6 fossil cards owned)', ctx('trackerCount("fossil")') === '6/30', ctx('trackerCount("fossil")'));
check('fossil misspellings fixed: Shieldon (410) and Kabuto (140) present, sheldon/kabutos gone',
  ctx('state.entries.some(e => e.tab === "fossil" && e.pokemon === "Shieldon" && e.dex === 410)') &&
  ctx('state.entries.some(e => e.tab === "fossil" && e.pokemon === "Kabuto" && e.dex === 140)') &&
  !ctx('state.entries.some(e => (e.pokemon || "").toLowerCase() === "sheldon" || (e.pokemon || "").toLowerCase() === "kabutos")'));
check('all 25 fossil species have a card',
  ctx('["Omanyte","Omastar","Kabuto","Kabutops","Aerodactyl","Lileep","Cradily","Anorith","Armaldo","Cranidos","Rampardos","Shieldon","Bastiodon","Tirtouga","Carracosta","Archen","Archeops","Tyrunt","Tyrantrum","Amaura","Aurorus","Dracozolt","Arctozolt","Dracovish","Arctovish"].every(n => state.entries.some(e => e.tab === "fossil" && e.pokemon === n && e.card_id))'));
check('fossil Aerodactyl representative card = base3-1 (original Fossil set)',
  ctx('entryById("fossil::f-aerodactyl").card_id') === 'base3-1',
  ctx('entryById("fossil::f-aerodactyl") && entryById("fossil::f-aerodactyl").card_id'));

// 8. Tracker counts
check('Regional Forms tracker = 53/57', ctx('trackerCount("regional-forms")') === '53/57', ctx('trackerCount("regional-forms")'));
check('Mega tracker = 4/67 (v6 Dex import)', ctx('trackerCount("mega")') === '4/67', ctx('trackerCount("mega")'));
check('Gigantamax tracker = 3/81 (v6 Dex import)', ctx('trackerCount("gmax")') === '3/81', ctx('trackerCount("gmax")'));
check('Mega tab = 67 entries, Gigantamax tab = 81 entries',
  ctx('trackerEntries("mega").length') === 67 && ctx('trackerEntries("gmax").length') === 81,
  { mega: ctx('trackerEntries("mega").length'), gmax: ctx('trackerEntries("gmax").length') });
check('Mega + Gigantamax still total 148 (the split, not a loss)',
  ctx('trackerEntries("mega").length + trackerEntries("gmax").length') === 148);
check('Radiant/Shiny tracker = 7/195 (v6 Dex import)', ctx('trackerCount("radiant-shiny")') === '7/195', ctx('trackerCount("radiant-shiny")'));
check('Unown tracker = 28 entries', ctx('trackerEntries("unown").length') === 28, ctx('trackerEntries("unown").length'));

// 9. Finishes
check('priceFromDetail reads a single-finish card (holofoil $1.01, EUR 0.87)',
  JSON.stringify(ctx('priceFromDetail(' + JSON.stringify(tcgMockCard) + ')')) ===
  JSON.stringify({ list: [{ key: 'holofoil', label: 'Holofoil', usd: 1.01, eur: null, low: null, mid: null, high: null, cmLow: null, cmTrend: null }], usd: 1.01, eur: 0.87, eurHolo: null, source: 'tcgplayer' }),
  ctx('priceFromDetail(' + JSON.stringify(tcgMockCard) + ')'));
check('finishesFromDetail lists every finish incl. pokeball/masterball patterns, in order',
  JSON.stringify(ctx('finishesFromDetail(' + JSON.stringify(multiFinishCard) + ').list.map(f => f.key)')) ===
  JSON.stringify(['normal', 'holofoil', 'reverse-holofoil', 'pokeball-pattern', 'masterball-pattern']),
  ctx('finishesFromDetail(' + JSON.stringify(multiFinishCard) + ').list'));
check('finishesFromDetail prices each finish (masterball $25, pokeball $5)',
  ctx('finishesFromDetail(' + JSON.stringify(multiFinishCard) + ').list.find(f => f.key === "masterball-pattern").usd') === 25 &&
  ctx('finishesFromDetail(' + JSON.stringify(multiFinishCard) + ').list.find(f => f.key === "pokeball-pattern").usd') === 5);
check('finishesFromDetail gives a Cardmarket-only card a cardmarket finish (EUR 3.40, no USD) plus a cardmarket-holo finish (EUR 7.68)',
  JSON.stringify(ctx('finishesFromDetail(' + JSON.stringify(cardmarketOnlyCard) + ')')) ===
  JSON.stringify({ list: [{ key: 'cardmarket', label: 'Cardmarket avg', usd: null, eur: 3.4, low: null, mid: null, high: null, cmLow: null, cmTrend: null }, { key: 'cardmarket-holo', label: 'Cardmarket holo avg', usd: null, eur: 7.68, low: null, mid: null, high: null, cmLow: null, cmTrend: null }], usd: null, eur: 3.4, eurHolo: 7.68, source: 'cardmarket' }),
  ctx('finishesFromDetail(' + JSON.stringify(cardmarketOnlyCard) + ')'));
check('finishesFromDetail on a no-pricing card returns an empty list + source none',
  JSON.stringify(ctx('finishesFromDetail(' + JSON.stringify(noPriceCard) + ')')) ===
  JSON.stringify({ list: [], usd: null, eur: null, eurHolo: null, source: 'none' }));
check('cardImageUrl falls back to the swsh4.5 asset folder for swsh4.5sv cards',
  ctx('cardImageUrl(' + JSON.stringify(cardmarketOnlyCard) + ')') === 'https://assets.tcgdex.net/en/swsh/swsh4.5/SV014/high.webp',
  ctx('cardImageUrl(' + JSON.stringify(cardmarketOnlyCard) + ')'));

// 10. Variant name matching (v3: base-name search + client-side narrowing)
check('basePokemonName strips a region prefix and parentheticals',
  ctx('basePokemonName({ pokemon: "Calyrex (ice Rider)" })') === 'Calyrex' &&
  ctx('basePokemonName({ pokemon: "Darmanitan (galarian)" })') === 'Darmanitan' &&
  ctx('basePokemonName({ pokemon: "Charizard" })') === 'Charizard');
check('variantNameMatches: Hisuian Arcanine V belongs to its regional entry',
  ctx('variantNameMatches("Hisuian Arcanine V", entryById("Regional Forms::3"))') === true);
check('variantNameMatches: a Galarian card does NOT belong to a Hisuian entry',
  ctx('variantNameMatches("Galarian Articuno V", entryById("Regional Forms::3"))') === false);
check('variantNameMatches: Mega Charizard X ex AND old M Charizard EX both belong to Mega Charizard',
  ctx('variantNameMatches("Mega Charizard X ex", entryById("Mega / Gigantamax::29"))') === true &&
  ctx('variantNameMatches("M Charizard EX", entryById("Mega / Gigantamax::29"))') === true &&
  ctx('variantNameMatches("Primal Groudon EX", entryById("Mega / Gigantamax::75"))') === true);
check('variantNameMatches: a plain Charizard is NOT a Mega Charizard card',
  ctx('variantNameMatches("Charizard", entryById("Mega / Gigantamax::29"))') === false);
check('variantNameMatches: Charizard VMAX belongs to Gigantamax Charizard, a V does not',
  ctx('variantNameMatches("Charizard VMAX", entryById("Mega / Gigantamax::31"))') === true &&
  ctx('variantNameMatches("Charizard V", entryById("Mega / Gigantamax::31"))') === false);
check('variantNameMatches: Ice Rider Calyrex VMAX is not Shadow Rider Calyrex VMAX',
  ctx('variantNameMatches("Ice Rider Calyrex VMAX", entryById("Mega / Gigantamax::22"))') === true &&
  ctx('variantNameMatches("Shadow Rider Calyrex VMAX", entryById("Mega / Gigantamax::22"))') === false &&
  ctx('variantNameMatches("Shadow Rider Calyrex VMAX", entryById("Mega / Gigantamax::23"))') === true);
check('variantNameMatches: each Deoxys forme card belongs only to its own forme',
  ctx('variantNameMatches("Deoxys Normal Forme", entryById("Other Formes::37"))') === true &&
  ctx('variantNameMatches("Deoxys Defense Forme", entryById("Other Formes::37"))') === false &&
  ctx('variantNameMatches("Deoxys Attack Forme", entryById("Other Formes::39"))') === true &&
  ctx('variantNameMatches("Deoxys Speed Forme", entryById("Other Formes::39"))') === false);
check('variantNameMatches: a generic card is a valid representative for a forme with no forme-named card',
  ctx('variantNameMatches("Dialga", entryById("Other Formes::40"))') === true);

// 11. Variant images
check('variantImage: unique card image wins for Regional Forms (Hisuian Arcanine V)',
  ctx('variantImage(entryById("Regional Forms::3")).kind') === 'card',
  ctx('variantImage(entryById("Regional Forms::3"))'));
check('variantImage: shared card image loses to the form sprite (Aegislash Shield Forme)',
  ctx('variantImage(entryById("Other Formes::3")).kind') === 'form',
  ctx('variantImage(entryById("Other Formes::3"))'));
check('variantImage: shared Pocket card loses to the form sprite (Arceus Fire-Type)',
  ctx('variantImage(entryById("Other Formes::9")).kind') === 'form',
  ctx('variantImage(entryById("Other Formes::9"))'));
check('variantImage: park entry shows the base sprite (Wooloo)',
  ctx('variantImage(entryById("park::2")).kind') === 'sprite',
  ctx('variantImage(entryById("park::2"))'));
check('variantImage: Galarian Mr. Mime (park) shows the Galarian form sprite',
  ctx('variantImage(entryById("park::11")).kind') === 'form',
  ctx('variantImage(entryById("park::11"))'));

// 12. Variant card fetch (mocked TCGdex; the stub returns the same card for any name search)
const vCards = await vm.runInContext('fetchVariantCards(entryById("Regional Forms::3"))', sandbox);
check('fetchVariantCards(Hisuian Arcanine V) returns the mocked card, dex-filtered',
  vCards && Array.isArray(vCards.cards) && vCards.cards.length === 1 && vCards.cards[0].id === 'swsh12-090',
  vCards && vCards.cards && vCards.cards.length);
const vCardsMega = await vm.runInContext('fetchVariantCards(entryById("Mega / Gigantamax::29"))', sandbox);
check('fetchVariantCards(Mega Charizard) does NOT return a non-Mega Arcanine card',
  vCardsMega && Array.isArray(vCardsMega.cards) && vCardsMega.cards.length === 0,
  vCardsMega && vCardsMega.cards && vCardsMega.cards.length);

// 13. Per-finish toggling + value
const beforeVal = ctx('collectionValue().usd');
vm.runInContext('toggleFinish("Radiant Shiny::2", "holofoil");', sandbox);
check('toggleFinish off: Radiant Alakazam is no longer owned and the finish is cleared',
  ctx('entryById("Radiant Shiny::2").owned') === false &&
  JSON.stringify(ctx('entryById("Radiant Shiny::2").finishes_owned')) === JSON.stringify({}));
check('toggleFinish off: collection value drops by that finish price ($2.01)',
  Math.abs(ctx('collectionValue().usd') - (beforeVal - 2.01)) < 0.001,
  { before: beforeVal, after: ctx('collectionValue().usd') });
vm.runInContext('toggleFinish("Radiant Shiny::2", "holofoil");', sandbox);
check('toggleFinish on: Radiant Alakazam is owned again',
  ctx('entryById("Radiant Shiny::2").owned') === true &&
  JSON.stringify(ctx('entryById("Radiant Shiny::2").finishes_owned')) === JSON.stringify({ holofoil: true }));

// 14. Search filter (unchanged from v1)
vm.runInContext('query = "pika"; filter = "all";', sandbox);
check('search "pika" finds Pikachu only',
  JSON.stringify(ctx('filteredSpecies().map(s => s.display)')) === JSON.stringify(['Pikachu']));
vm.runInContext('query = "59";', sandbox);
check('search "59" finds Arcanine by dex',
  JSON.stringify(ctx('filteredSpecies().map(s => s.display)')) === JSON.stringify(['Arcanine']));
vm.runInContext('query = ""; filter = "need";', sandbox);
check('filter "need" shows 1 species (Munchlax)',
  ctx('filteredSpecies().length') === 1, ctx('filteredSpecies().length'));
vm.runInContext('query = ""; filter = "all";', sandbox);

// 15. Toggle persists (v1 behaviour, base entry with no finishes) — park
// Wooloo is owned in the data and was not toggled off in the pre-seed.
const before = ctx('entryById("park::2") ? entryById("park::2").owned : null');
vm.runInContext('toggleEntry(entryById("park::2").id);', sandbox);
const after = ctx('entryById("park::2").owned');
check('toggle flips owned and persists to localStorage', before === true && after === false, { before, after });
check('localStorage has updated state', JSON.parse(store.get('pokedex-tracker-v1')).entries.find(e => e.id === 'park::2').owned === false);
vm.runInContext('toggleEntry(entryById("park::2").id);', sandbox);

// 16. Scanner name extraction
check('extractCardName strips a trailing HP amount',
  ctx('extractCardName("Charizard 330 HP\\nStage 2\\nEvolves from Charmeleon")') === 'Charizard',
  ctx('extractCardName("Charizard 330 HP\\nStage 2")'));
check('extractCardName keeps a plain name',
  ctx('extractCardName("Pikachu\\nBasic Pokémon")') === 'Pikachu');
check('extractCardName keeps an ex suffix',
  ctx('extractCardName("Mewtwo ex\\nBasic Pokémon")') === 'Mewtwo ex');
check('extractCardName returns empty for unreadable text',
  ctx('extractCardName("")') === '' && ctx('extractCardName("123\\n!!!")') === '');

// 17. Finish picker renders
vm.runInContext('openFinishPicker(' + JSON.stringify(tcgMockCard) + ', null, 59);', sandbox);
const finishHtml = vm.runInContext('document.querySelector("#finishBody").innerHTML', sandbox);
check('finish picker shows the finish name and its price',
  typeof finishHtml === 'string' && finishHtml.indexOf('Holofoil') !== -1 && finishHtml.indexOf('$1.01') !== -1,
  finishHtml && finishHtml.slice(0, 200));
vm.runInContext('openFinishPicker(' + JSON.stringify(multiFinishCard) + ', null, 25);', sandbox);
const finishHtml2 = vm.runInContext('document.querySelector("#finishBody").innerHTML', sandbox);
check('finish picker shows pokeball and masterball patterns with prices',
  typeof finishHtml2 === 'string' && finishHtml2.indexOf('Poké Ball pattern') !== -1 &&
  finishHtml2.indexOf('$5.00') !== -1 && finishHtml2.indexOf('Master Ball pattern') !== -1 &&
  finishHtml2.indexOf('$25.00') !== -1,
  finishHtml2 && finishHtml2.slice(0, 300));

// 18. TCGdex price parsing + species card fetch (mocked)
const cards = await vm.runInContext('fetchSpeciesCards(SPECIES.find(s => s.id === 59))', sandbox);
check('fetchSpeciesCards(Arcanine) returns the mocked card, dex-filtered', Array.isArray(cards) && cards.length === 1 && cards[0].id === 'swsh12-090', cards && cards.length);

// 19. Render paths do not throw
try {
  vm.runInContext('render(); renderDrawer(); updateProgress();', sandbox);
  check('render / renderDrawer / updateProgress do not throw', true);
} catch (e) {
  check('render / renderDrawer / updateProgress do not throw', false, String(e));
}

// 20. Duplicate ids are gone, and the merge still honours an OLD stored
// state that carries the pre-v2 duplicate ids (Joseph's phone has one).
check('all entry ids are unique in the data file',
  new Set(fileEntries.map(e => e.id)).size === fileEntries.length,
  { n: fileEntries.length, unique: new Set(fileEntries.map(e => e.id)).size });
{
  // Simulate his v1 stored state: take the v2 entries and strip the 'b'
  // suffixes back off, recreating the old duplicate ids.
  const oldEntries = JSON.parse(JSON.stringify(fileEntries)).map(e => {
    const m = e.id.match(/^(.+::\d+)[b-z]$/);
    if (m) e.id = m[1];
    return e;
  });
  const savedStore = store.get('pokedex-tracker-v1');
  store.set('pokedex-tracker-v1', JSON.stringify({ version: 1, entries: oldEntries }));
  sandbox.__testCollection = JSON.parse(JSON.stringify(collectionJson));
  vm.runInContext('loadState(__testCollection);', sandbox);
  const basculin = ctx('entryById("Regional::4")');
  const tatsugiri = ctx('entryById("Regional::4b")');
  check('old-duplicate-id merge: Basculin (Regional::4) keeps owned=true',
    basculin && basculin.pokemon === 'Basculin' && basculin.owned === true,
    basculin && { pokemon: basculin.pokemon, owned: basculin.owned });
  check('old-duplicate-id merge: Tatsugiri Stretchy (Regional::4b) keeps owned=false',
    tatsugiri && tatsugiri.pokemon === 'Tatsugiri' && tatsugiri.owned === false,
    tatsugiri && { pokemon: tatsugiri.pokemon, owned: tatsugiri.owned });
  // Restore the real state.
  store.set('pokedex-tracker-v1', savedStore);
  sandbox.__testCollection = JSON.parse(JSON.stringify(collectionJson));
  vm.runInContext('loadState(__testCollection);', sandbox);
  check('state restored after the old-id merge test', ctx('state.entries.length') === 3311, ctx('state.entries.length'));
}


// 21. v3 data fixes: Regional Forms regions + Other Formes images (name-matched)
check('Regional Forms regions fixed by the card name (Darumaka Galarian, Dugtrio Alolan, Electrode Hisuian)',
  ctx('entryById("Regional Forms::9").region') === 'Galarian' &&
  ctx('entryById("Regional Forms::12").region') === 'Alolan' &&
  ctx('entryById("Regional Forms::13").region') === 'Hisuian' &&
  ctx('entryById("Regional Forms::28").region') === 'Galarian' &&
  ctx('entryById("Regional Forms::33").region') === 'Hisuian' &&
  ctx('entryById("Regional Forms::51").region') === 'Hisuian' &&
  ctx('entryById("Regional Forms::57").region') === 'Galarian');
check('Regional Forms Zorua now has its own card, not Zoroark’s',
  ctx('entryById("Regional Forms::59").tcg_card') === 'Hisuian Zorua',
  ctx('entryById("Regional Forms::59") && entryById("Regional Forms::59").tcg_card'));
check('Other Formes images fixed: Arceus, Cherrim, Eiscue, Meowstic, Palkia, Zebstrika',
  ctx('entryById("Other Formes::13").tcg_card') === 'Arceus' &&
  ctx('entryById("Other Formes::29").tcg_card') === 'Cherrim' &&
  ctx('entryById("Other Formes::43").tcg_card') === 'Eiscue ex' &&
  ctx('entryById("Other Formes::80").tcg_card') === 'Meowstic' &&
  ctx('entryById("Other Formes::100").tcg_card') === 'Origin Forme Palkia' &&
  ctx('entryById("Other Formes::145").tcg_card') === 'Zebstrika');
check('Other Formes Deoxys formes each carry their own forme card (the rotation is fixed)',
  ctx('entryById("Other Formes::36").tcg_card') === 'Deoxys Defense Forme' &&
  ctx('entryById("Other Formes::37").tcg_card') === 'Deoxys Normal Forme' &&
  ctx('entryById("Other Formes::38").tcg_card') === 'Deoxys Speed Forme' &&
  ctx('entryById("Other Formes::39").tcg_card') === 'Deoxys Attack Forme');
check('Other Formes has no card-less entries left',
  ctx('state.entries.filter(e => e.tab === "Other Formes" && !e.tcg_card).length') === 0,
  ctx('state.entries.filter(e => e.tab === "Other Formes" && !e.tcg_card).length'));
check('Mega split: Sableye is Mega with its Tag Team card; Appletun is Gigantamax',
  ctx('entryById("Mega / Gigantamax::117").variant') === 'Mega' &&
  ctx('entryById("Mega / Gigantamax::117").tcg_card') === 'Mega Sableye & Tyranitar GX' &&
  ctx('entryById("Mega / Gigantamax::13").variant') === 'Gigantamax' &&
  ctx('entryById("Mega / Gigantamax::13").tab') === 'Gigantamax');
check('Mega card images: the six mep promos and Deoxys VMAX / Mew VMAX now have an image',
  ['Mega / Gigantamax::49', 'Mega / Gigantamax::58', 'Mega / Gigantamax::66',
   'Mega / Gigantamax::85', 'Mega / Gigantamax::89', 'Mega / Gigantamax::93',
   'Mega / Gigantamax::42', 'Mega / Gigantamax::104'].every(function (id) {
    return ctx('entryById("' + id + '").image_url') != null;
  }));

// 22. Unown: all 28 letters have a form sprite and render an image
check('Unown "!" and "?" now have form sprites (201-exclamation / 201-question)',
  ctx('entryById("Alphabet::6").form_sprite_url') === 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/201-exclamation.png' &&
  ctx('entryById("Alphabet::7").form_sprite_url') === 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/201-question.png');
check('all 28 Unown letters have a form sprite and a card image',
  ctx('state.entries.filter(e => e.tab === "Alphabet" && e.pokemon === "Unown" && e.variant).every(e => e.form_sprite_url && e.image_url)') === true);
check('variantImage prefers the letter sprite for Unown (the letter is the identifier)',
  ctx('variantImage(entryById("Alphabet::8")).kind') === 'form' &&
  ctx('variantImage(entryById("Alphabet::6")).kind') === 'form');

// 23. XY Evolutions: exactly the 10 cards from his sheet (IMAGE formulas, rows 3-5), all need
check('XY Evolutions tab = 10 entries, all need, all with a card + image + price',
  ctx('trackerEntries("xy").length') === 10 &&
  ctx('trackerCount("xy")') === '0/10' &&
  ctx('trackerEntries("xy").every(e => e.card_id && e.image_url && (e.price_usd != null || e.price_eur != null))') === true);
check('XY Evolutions hunting list is the sheet’s 10 (Charizard, Ninetales, Poliwrath, Gyarados, Raichu, Magneton, Zapdos, Mew, Clefairy, Chansey)',
  JSON.stringify(ctx('trackerEntries("xy").map(e => e.pokemon).sort()')) ===
  JSON.stringify(['Chansey', 'Charizard', 'Clefairy', 'Gyarados', 'Magneton', 'Mew', 'Ninetales', 'Poliwrath', 'Raichu', 'Zapdos']));
check('XY Evolutions Charizard (xy12-11) is $98.23 with holofoil + reverse-holofoil finishes',
  ctx('entryById("xy evolutions::xy12-11").price_usd') === 98.23 &&
  JSON.stringify(ctx('entryById("xy evolutions::xy12-11").finishes')) === JSON.stringify(['holofoil', 'reverse-holofoil']));

// 24. Filter scoping (issues 1 + 2): the chips filter WITHIN the current tab and never navigate
{
  const viewEl = vm.runInContext('document.querySelector("#view")', sandbox);
  const countRows = () => {
    // A row div is <div class="trow..."> (space or quote after 'trow'); the
    // inner trow-info / trow-name / trow-sub / trow-card / trow-price divs
    // have a hyphen after 'trow' and must not be counted.
    const html = vm.runInContext('document.querySelector("#view").innerHTML', sandbox);
    return (typeof html === 'string' ? (html.match(/class="trow[\s"]/g) || []).length : -1);
  };
  vm.runInContext('currentView = { kind: "tracker", key: "other-formes" }; filter = "all";', sandbox);
  vm.runInContext('renderTracker(document.querySelector("#view"), "other-formes");', sandbox);
  check('renderTracker with filter=all shows all 146 Other Formes rows', countRows() === 146, countRows());
  // File has 44 need / 102 owned (v6 Dex import), but the harness
  // pre-seed toggled 'Other Formes::3' (Aegislash Shield Forme) off, so
  // the runtime state has 45 need / 101 owned.
  vm.runInContext('filter = "need";', sandbox);
  vm.runInContext('renderTracker(document.querySelector("#view"), "other-formes");', sandbox);
  check('renderTracker with filter=need shows only the 45 need rows, still on Other Formes', countRows() === 45, countRows());
  check('filter=need on a tracker does not navigate away (currentView still the tracker)',
    ctx('currentView.kind') === 'tracker' && ctx('currentView.key') === 'other-formes');
  vm.runInContext('filter = "owned";', sandbox);
  vm.runInContext('renderTracker(document.querySelector("#view"), "other-formes");', sandbox);
  check('renderTracker with filter=owned shows only the 101 owned rows', countRows() === 101, countRows());
  vm.runInContext('setFilter("all");', sandbox);
  check('setFilter("all") resets the filter and the chip state without navigating',
    ctx('filter') === 'all' && ctx('currentView.kind') === 'tracker' && ctx('currentView.key') === 'other-formes');
  vm.runInContext('filter = "all"; currentView = { kind: "home" };', sandbox);
}

// 25. Reverse holo on the main Pokedex (issue 9)
const midLowCard = {
  id: 'sv05-051', name: 'Testmon', dexId: [25],
  set: { name: 'Test Set', id: 'sv05' }, rarity: 'Common',
  image: 'https://assets.tcgdex.net/en/sv/sv05/051',
  variants: { normal: true, holo: false, reverse: true, firstEdition: false },
  pricing: {
    tcgplayer: {
      unit: 'USD',
      normal: { marketPrice: null, midPrice: 0.3, lowPrice: 0.05 },
      'reverse-holofoil': { marketPrice: null, midPrice: 0.75, lowPrice: 0.2 },
    },
    cardmarket: { unit: 'EUR', avg: 0.17 },
  },
};
check('finishesFromDetail falls back to mid price when market price is null (reverse holo $0.75)',
  ctx('finishesFromDetail(' + JSON.stringify(midLowCard) + ').list.find(f => f.key === "reverse-holofoil").usd') === 0.75 &&
  ctx('finishesFromDetail(' + JSON.stringify(midLowCard) + ').list.find(f => f.key === "normal").usd') === 0.3);
const pricelessReverseCard = {
  id: 'sv08-020', name: 'Castform', dexId: [351],
  set: { name: 'Test Set', id: 'sv08' }, rarity: 'Common',
  image: 'https://assets.tcgdex.net/en/sv/sv08/020',
  variants: { normal: true, holo: false, reverse: true, firstEdition: false },
  pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.1 } }, cardmarket: null },
};
check('finishesFromDetail lists a reverse holo the card has even with no reverse price at all',
  JSON.stringify(ctx('finishesFromDetail(' + JSON.stringify(pricelessReverseCard) + ').list.map(f => f.key)')) ===
  JSON.stringify(['normal', 'reverse-holofoil']) &&
  ctx('finishesFromDetail(' + JSON.stringify(pricelessReverseCard) + ').list.find(f => f.key === "reverse-holofoil").usd') === null);
check('cardGridHtml shows the reverse holo finish inline with its price and a toggle',
  (() => {
    const h = vm.runInContext('cardGridHtml([' + JSON.stringify(multiFinishCard) + '], 25)', sandbox);
    return typeof h === 'string' && h.indexOf('Reverse holo') !== -1 && h.indexOf('$1.50') !== -1 &&
      h.indexOf('data-finish="reverse-holofoil"') !== -1 && h.indexOf('Poké Ball pattern') !== -1;
  })());
check('cardImageUrl falls back to the swsh12.5 asset folder for swsh12.5gg cards',
  ctx('cardImageUrl({ id: "swsh12.5gg-GG45", image: null })') === 'https://assets.tcgdex.net/en/swsh/swsh12.5/GG45/high.webp',
  ctx('cardImageUrl({ id: "swsh12.5gg-GG45", image: null })'));


// 26. Item 10: IMAGE-formula merge — the sheet's linked print wins (Mega/Gigantamax),
// and the two imageless Radiant Shiny rows resolve to their Radiant cards.
check('item 10: Mega print corrections — the sheet IMAGE print replaces the name-search fallback',
  ctx('entryById("Mega / Gigantamax::16").card_id') === 'xy12-22' &&   // Blastoise: Generations g1-18 -> XY Evolutions
  ctx('entryById("Mega / Gigantamax::30").card_id') === 'me02.5-022' && // Charizard Y: TCG Pocket B1a-014 -> Mega Evolution set
  ctx('entryById("Mega / Gigantamax::92").card_id') === 'me02-084' &&   // Lopunny: TCG Pocket B1a-042 -> Mega Evolution set
  ctx('entryById("Mega / Gigantamax::42").card_id') === 'swshp-SWSH267' && // Deoxys VMAX: Galarian Gallery -> SWSH promo
  ctx('entryById("Mega / Gigantamax::108").card_id') === 'swsh1-80' &&  // Morpeko VMAX: Shining Fates -> base set
  ctx('entryById("Mega / Gigantamax::114").card_id') === 'swsh7-111' && // Rayquaza VMAX: Crown Zenith -> Evolving Skies
  ctx('entryById("Mega / Gigantamax::149").card_id') === 'swshp-SWSH264'); // Zeraora VMAX: Crown Zenith -> SWSH promo
check('item 10: the corrected prints carry a real price (the two Pocket cards had none)',
  ctx('entryById("Mega / Gigantamax::30").price_usd') === 5.99 &&
  ctx('entryById("Mega / Gigantamax::92").price_usd') === 0.65);
check('item 10: Radiant Shiny is now fully imaged — Charjabug and Jirachi got their Radiant cards',
  ctx('entryById("Radiant Shiny::26").card_id') === 'swsh12.5-051' &&
  ctx('entryById("Radiant Shiny::26").tcg_card') === 'Radiant Charjabug' &&
  ctx('entryById("Radiant Shiny::98").card_id') === 'swsh12-120' &&
  ctx('entryById("Radiant Shiny::98").tcg_card') === 'Radiant Jirachi' &&
  ctx('entryById("Radiant Shiny::26").image_url') != null &&
  ctx('entryById("Radiant Shiny::98").image_url') != null &&
  ctx('state.entries.filter(e => e.tab === "Radiant Shiny" && !e.card_id).length') === 0);
check('item 10: the two Radiant cards are owned, so their holofoil finish is seeded owned',
  ctx('entryById("Radiant Shiny::26").owned') === true &&
  ctx('entryById("Radiant Shiny::98").owned') === true &&
  ctx('entryById("Radiant Shiny::26").finishes_owned.holofoil') === true);

// 27. v4: Dex look — Generations, counts, ring, badge codes, Cardmarket
// per finish, full price ranges, card-grid badges, bottom-nav views.
const cmRangeCard = {
  id: 'swsh4.5sv-SV014', name: 'Appletun', dexId: [842],
  set: { name: 'Shining Fates', id: 'swsh4.5sv' }, rarity: 'Shiny Rare',
  image: null,
  pricing: { tcgplayer: null, cardmarket: { unit: 'EUR', avg: 0.4, 'avg-holo': 1.8, trend: 0.5, 'trend-holo': 2.0, low: 0.3, 'low-holo': 1.5 } },
};
const rangeCard = {
  id: 'sv05-051', name: 'Testmon', dexId: [25],
  set: { name: 'Test Set', id: 'sv05' }, rarity: 'Common',
  image: 'https://assets.tcgdex.net/en/sv/sv05/051',
  variants: { normal: true, holo: false, reverse: true, firstEdition: false },
  pricing: {
    tcgplayer: {
      unit: 'USD',
      normal: { marketPrice: 1.0, lowPrice: 0.5, midPrice: 0.8, highPrice: 2.0 },
      'reverse-holofoil': { marketPrice: 3.0, lowPrice: 2.0, midPrice: 2.5, highPrice: 4.0 },
    },
    cardmarket: { unit: 'EUR', avg: 0.9, 'avg-holo': 1.5, trend: 1.0, 'trend-holo': 1.6, low: 0.7, 'low-holo': 1.2 },
  },
};
check('v4: GENERATIONS = 9, I 1–151 … IX 906–1025',
  ctx('GENERATIONS.length') === 9 &&
  JSON.stringify(ctx('GENERATIONS[0]')) === JSON.stringify({ name: 'Generation I', from: 1, to: 151 }) &&
  JSON.stringify(ctx('GENERATIONS[8]')) === JSON.stringify({ name: 'Generation IX', from: 906, to: 1025 }));
check('v4: generationOf maps dex numbers to the right generation (boundaries)',
  ctx('generationOf(1).name') === 'Generation I' &&
  ctx('generationOf(151).name') === 'Generation I' &&
  ctx('generationOf(152).name') === 'Generation II' &&
  ctx('generationOf(905).name') === 'Generation VIII' &&
  ctx('generationOf(906).name') === 'Generation IX' &&
  ctx('generationOf(1025).name') === 'Generation IX');
check('v7: completed = 1024 species with at least one owned card, mastered = 672 with nothing left (Noctowl is now mastered: both its entries owned)',
  ctx('completedCount()') === 1024 && ctx('masteredCount()') === 672,
  { completed: ctx('completedCount()'), mastered: ctx('masteredCount()') });
check('v4: ringHtml renders an SVG ring whose label is the percent (50% at half, 100% at full, 0% at none)',
  ctx('ringHtml(0.5, 96, "half")').indexOf('50%') !== -1 &&
  ctx('ringHtml(0.5, 96, "half")').indexOf('<svg') !== -1 &&
  ctx('ringHtml(1, 96, "full")').indexOf('100%') !== -1 &&
  ctx('ringHtml(0, 96, "none")').indexOf('0%') !== -1);
check('v4: finishBadgeCode gives short badge codes (N, H, R⁺, PB, MB, CM, CMH)',
  ctx('finishBadgeCode("normal")') === 'N' &&
  ctx('finishBadgeCode("holofoil")') === 'H' &&
  ctx('finishBadgeCode("reverse-holofoil")') === 'R⁺' &&
  ctx('finishBadgeCode("pokeball-pattern")') === 'PB' &&
  ctx('finishBadgeCode("masterball-pattern")') === 'MB' &&
  ctx('finishBadgeCode("cardmarket")') === 'CM' &&
  ctx('finishBadgeCode("cardmarket-holo")') === 'CMH');
check('v4: cardMarketForFinish picks the normal avg/trend/low for normal finishes and the holo set for holo finishes',
  JSON.stringify(ctx('cardMarketForFinish(' + JSON.stringify(cmRangeCard) + ', "normal")')) === JSON.stringify({ avg: 0.4, trend: 0.5, low: 0.3 }) &&
  JSON.stringify(ctx('cardMarketForFinish(' + JSON.stringify(cmRangeCard) + ', "holofoil")')) === JSON.stringify({ avg: 1.8, trend: 2.0, low: 1.5 }) &&
  JSON.stringify(ctx('cardMarketForFinish(' + JSON.stringify(cmRangeCard) + ', "reverse-holofoil")')) === JSON.stringify({ avg: 1.8, trend: 2.0, low: 1.5 }) &&
  JSON.stringify(ctx('cardMarketForFinish({pricing:null}, "normal")')) === JSON.stringify({ avg: null, trend: null, low: null }));
check('v4: finishesFromDetail carries the full TCGplayer range (low/mid/high) on each finish',
  (() => {
    const f = ctx('finishesFromDetail(' + JSON.stringify(rangeCard) + ').list.find(f => f.key === "normal")');
    const r = ctx('finishesFromDetail(' + JSON.stringify(rangeCard) + ').list.find(f => f.key === "reverse-holofoil")');
    return f && f.usd === 1.0 && f.low === 0.5 && f.mid === 0.8 && f.high === 2.0 && f.eur === 0.9 &&
      r && r.usd === 3.0 && r.low === 2.0 && r.mid === 2.5 && r.high === 4.0;
  })());
check('v4: finishesFromDetail carries the Cardmarket range (cmLow/cmTrend) on Cardmarket finishes',
  (() => {
    const list = ctx('finishesFromDetail(' + JSON.stringify(cmRangeCard) + ').list');
    const cm = list.find(f => f.key === 'cardmarket');
    const cmh = list.find(f => f.key === 'cardmarket-holo');
    return cm && cm.cmLow === 0.3 && cm.cmTrend === 0.5 && cm.eur === 0.4 &&
      cmh && cmh.cmLow === 1.5 && cmh.cmTrend === 2.0 && cmh.eur === 1.8;
  })());
check('v4: cardGridHtml shows a Dex finish badge on each card tile',
  (() => {
    const h = vm.runInContext('cardGridHtml([' + JSON.stringify(multiFinishCard) + '], 25)', sandbox);
    return typeof h === 'string' && h.indexOf('finish-badge') !== -1 && h.indexOf('Poké Ball pattern') !== -1;
  })());
check('v4: cardGridHtml shows the owned checkmark on an owned card (Pikachu sv03.5-025 is owned in the seeded state)',
  (() => {
    const h = vm.runInContext('cardGridHtml([' + JSON.stringify(multiFinishCard) + '], 25)', sandbox);
    return typeof h === 'string' && h.indexOf('owned-check') !== -1;
  })());
check('v4: renderDashboard produces the overview (registered, completed, mastered, value)',
  (() => {
    const h = vm.runInContext('(function(){ var v = { innerHTML: "", querySelectorAll: function () { return []; } }; renderDashboard(v); return v.innerHTML; })()', sandbox);
    return typeof h === 'string' && h.indexOf('Dashboard') !== -1 && h.indexOf('Pokémon registered') !== -1 &&
      h.indexOf('Completed') !== -1 && h.indexOf('Mastered') !== -1 && h.indexOf('Collection value') !== -1;
  })());
check('v4: renderExpansions lists the variant trackers',
  (() => {
    const h = vm.runInContext('(function(){ var v = { innerHTML: "", querySelectorAll: function () { return []; } }; renderExpansions(v); return v.innerHTML; })()', sandbox);
    return typeof h === 'string' && h.indexOf('Expansions') !== -1 && h.indexOf('Regional Forms') !== -1 &&
      h.indexOf('Mega') !== -1 && h.indexOf('Gigantamax') !== -1;
  })());

// 28. v5/v8: no Reset button, version in the drawer footer, NO holo
// pattern overlays (v8 removed them), and the owned-state sync fix.
const indexHtml = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const swSrc = fs.readFileSync(path.join(DIR, 'sw.js'), 'utf8');
const stylesSrc = fs.readFileSync(path.join(DIR, 'styles.css'), 'utf8');
check('v12: APP_VERSION = 12', ctx('APP_VERSION') === 12, ctx('APP_VERSION'));
check('v12: index.html has no Reset button, and the drawer footer shows Version v12',
  indexHtml.indexOf('resetBtn') === -1 &&
  indexHtml.indexOf('id="appVersion"') !== -1 &&
  indexHtml.indexOf('Version v12') !== -1 &&
  indexHtml.indexOf('Export backup') !== -1 && indexHtml.indexOf('Import backup') !== -1,
  { resetBtn: indexHtml.indexOf('resetBtn') });
check('v5: app.js has no resetBtn handler left', appSrc.indexOf('resetBtn') === -1);
check('v12: sw.js cache is pokedex-tracker-v12', swSrc.indexOf('pokedex-tracker-v12') !== -1 && swSrc.indexOf('pokedex-tracker-v11') === -1);
check('v9: styles.css has NO fake-pattern overlay classes (no fin-ov) but HAS the real .holo-mask rules',
  ['fin-ov-holofoil', 'fin-ov-reverse-holofoil', 'fin-ov-1st-edition-holofoil',
   'fin-ov-unlimited-holofoil', 'fin-ov-pokeball-pattern', 'fin-ov-masterball-pattern',
   'fin-ov-cosmos-holo', 'fin-ov-quickball-pattern', 'fin-ov-loveball-pattern',
   'fin-ov-cardmarket-holo', '--mask-frame', '--mask-art']
    .every(c => stylesSrc.indexOf(c) === -1) &&
  stylesSrc.indexOf('cd-img-wrap') !== -1 &&
  stylesSrc.indexOf('fin-ov') === -1 &&
  stylesSrc.indexOf('.holo-mask') !== -1 &&
  stylesSrc.indexOf('holo-sheen-silver') !== -1 &&
  stylesSrc.indexOf('holo-sheen-rainbow') !== -1);
check('v9: app.js has no fake-pattern code (no FINISH_OVERLAY, no finishOverlayHtml, no fin-ov) but HAS the real mask wiring',
  appSrc.indexOf('FINISH_OVERLAY') === -1 &&
  appSrc.indexOf('finishOverlayHtml') === -1 &&
  appSrc.indexOf('fin-ov') === -1 &&
  appSrc.indexOf('holoMaskHtml') !== -1 &&
  appSrc.indexOf('HOLO_MASKS') !== -1 &&
  appSrc.indexOf('holo-masks.json') !== -1);
// Tile: Noctowl (sm11-166) owned only on reverse holo and NOT in the
// v10 mask index (Sun & Moon has no per-card mask source) -> tile shows
// NO overlay, but still shows the R+ badge, and the big toggle carries
// data-finish=reverse-holofoil.
const noctowlCard = {
  id: 'sm11-166', name: 'Noctowl', dexId: [164],
  set: { name: 'Unified Minds', id: 'sm11' }, rarity: 'Rare',
  image: 'https://assets.tcgdex.net/en/sm/sm11/166',
  pricing: {
    tcgplayer: { unit: 'USD', normal: { marketPrice: 0.5 }, 'reverse-holofoil': { marketPrice: 1.0 } },
    cardmarket: { unit: 'EUR', avg: 0.4 },
  },
};
check('v9: card tile for a card with NO mask in the runtime index shows NO holo-mask (badge-only) but still shows the R+ badge',
  (() => {
    const h = vm.runInContext('cardGridHtml([' + JSON.stringify(noctowlCard) + '], 164)', sandbox);
    return typeof h === 'string' && h.indexOf('fin-ov') === -1 && h.indexOf('holo-mask') === -1 && h.indexOf('R⁺ Reverse holo') !== -1;
  })());
check('v5: card tile big toggle carries data-finish = the displayed (badge) finish',
  (() => {
    const h = vm.runInContext('cardGridHtml([' + JSON.stringify(multiFinishCard) + '], 25)', sandbox);
    return typeof h === 'string' && h.indexOf('data-finish="reverse-holofoil"') !== -1;
  })());
// Card detail modal (v9): the test-only multiFinishCard (sv03.5-025) is
// NOT in the runtime mask index (it only covers app collection cards), so
// it renders badge-only (no holo-mask, no fin-ov) for every variant.
// Real-mask rendering is asserted below with me01-002 and swsh1-108.
vm.runInContext('renderCardDetail(' + JSON.stringify(multiFinishCard) + ', entryForCard("sv03.5-025"), 25, "pokeball-pattern");', sandbox);
const cdHtml = vm.runInContext('document.querySelector("#cardBody").innerHTML', sandbox);
check('v9: card detail shows no mask overlay for a card with no mask entry (Poke Ball pattern, badge-only)',
  typeof cdHtml === 'string' && cdHtml.indexOf('cd-img-wrap') !== -1 && cdHtml.indexOf('fin-ov') === -1 && cdHtml.indexOf('holo-mask') === -1 &&
  cdHtml.indexOf('value="pokeball-pattern" selected') !== -1,
  cdHtml && cdHtml.slice(0, 300));
vm.runInContext('renderCardDetail(' + JSON.stringify(multiFinishCard) + ', entryForCard("sv03.5-025"), 25, "masterball-pattern");', sandbox);
const cdHtml2 = vm.runInContext('document.querySelector("#cardBody").innerHTML', sandbox);
check('v9: card detail shows no mask overlay when the variant changes to Master Ball (and the label follows)',
  typeof cdHtml2 === 'string' && cdHtml2.indexOf('fin-ov') === -1 && cdHtml2.indexOf('holo-mask') === -1 &&
  cdHtml2.indexOf('value="masterball-pattern" selected') !== -1 &&
  cdHtml2.indexOf('value="pokeball-pattern" selected') === -1);
vm.runInContext('renderCardDetail(' + JSON.stringify(noctowlCard) + ', entryForCard("sm11-166"), 164, "reverse-holofoil");', sandbox);
const cdHtml3 = vm.runInContext('document.querySelector("#cardBody").innerHTML', sandbox);
check('v9: card detail shows no mask overlay for Reverse Holo on a card with no mask entry',
  typeof cdHtml3 === 'string' && cdHtml3.indexOf('fin-ov') === -1 && cdHtml3.indexOf('holo-mask') === -1 &&
  cdHtml3.indexOf('value="reverse-holofoil" selected') !== -1);
vm.runInContext('renderCardDetail(' + JSON.stringify(multiFinishCard) + ', entryForCard("sv03.5-025"), 25, "normal");', sandbox);
const cdHtml4 = vm.runInContext('document.querySelector("#cardBody").innerHTML', sandbox);
check('v9: card detail shows no mask overlay for the normal print',
  typeof cdHtml4 === 'string' && cdHtml4.indexOf('fin-ov') === -1 && cdHtml4.indexOf('holo-mask') === -1);
// ---- v9: real holo masks (Malie / poke-holo) ----
// Wait for the async holo-masks.json load in init() (non-blocking, so it
// may lag the species/collection load the harness already waited for).
const masksReady = await waitFor(() => {
  const n = vm.runInContext('Object.keys(HOLO_MASKS).length', sandbox);
  return n > 0;
});
check('v9: holo mask index loads (HOLO_MASKS populated from data/holo-masks.json)', masksReady,
  vm.runInContext('Object.keys(HOLO_MASKS).length', sandbox));
check('v10: runtime mask index covers 5374 cards (TCGdex ids)', Object.keys(holoMasksJson.cards).length === 5374,
  Object.keys(holoMasksJson.cards).length);
check('v9: full pattern index covers 5517 cards (every Malie card + app cards)',
  Object.keys(holoPatternsJson.cards).length === 5517, Object.keys(holoPatternsJson.cards).length);

// Sample SV card: Ivysaur me01-002, reverse holo — real Malie mask.
check('v9: mask URL/ID resolves for a sample SV card (me01-002 Ivysaur reverse holo, Malie)',
  holoMasksJson.cards['me01-002'] &&
  holoMasksJson.cards['me01-002']['reverse-holofoil'] &&
  holoMasksJson.cards['me01-002']['reverse-holofoil'].s === 'malie' &&
  holoMasksJson.cards['me01-002']['reverse-holofoil'].t === 'FLAT_SILVER' &&
  holoMasksJson.cards['me01-002']['reverse-holofoil'].u ===
    'https://cdn.malie.io/file/malie-io/tcgl/cards/png/en/me1/me1_en_002_ph.foil.png',
  holoMasksJson.cards['me01-002']);
// Sample SWSH card: Silicobra swsh1-108, reverse holo — real poke-holo mask.
check('v9: mask URL/ID resolves for a sample SWSH card (swsh1-108 Silicobra reverse holo, poke-holo)',
  holoMasksJson.cards['swsh1-108'] &&
  holoMasksJson.cards['swsh1-108']['reverse-holofoil'] &&
  holoMasksJson.cards['swsh1-108']['reverse-holofoil'].s === 'poke-holo' &&
  holoMasksJson.cards['swsh1-108']['reverse-holofoil'].u ===
    'https://poke-holo.b-cdn.net/foils/swsh1/masks/upscaled/108_foil_holo_reverse_2x.webp' &&
  holoMasksJson.cards['swsh1-108']['reverse-holofoil'].f ===
    'https://poke-holo.b-cdn.net/foils/swsh1/foils/upscaled/108_foil_holo_reverse_2x.webp',
  holoMasksJson.cards['swsh1-108']);
// holoMaskHtml: SV reverse holo renders a REAL Malie mask (card-specific
// URL, luminance mode), not a generic overlay.
check('v9: a reverse holo SV card renders a real Malie mask (not a generic overlay)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("me01-002", "reverse-holofoil")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('cdn.malie.io/file/malie-io/tcgl/cards/png/en/me1/me1_en_002_ph.foil.png') !== -1 &&
      h.indexOf('mask-mode:luminance') !== -1 &&
      h.indexOf('fin-ov') === -1 && h.indexOf('star') === -1;
  })());
// holoMaskHtml: SWSH reverse holo renders a REAL poke-holo mask (alpha
// mode) plus the real per-card foil texture as the background.
check('v9: a reverse holo SWSH card renders a real poke-holo mask + foil texture (not a generic overlay)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("swsh1-108", "reverse-holofoil")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('poke-holo.b-cdn.net/foils/swsh1/masks/upscaled/108_foil_holo_reverse_2x.webp') !== -1 &&
      h.indexOf('poke-holo.b-cdn.net/foils/swsh1/foils/upscaled/108_foil_holo_reverse_2x.webp') !== -1 &&
      h.indexOf('mask-mode:alpha') !== -1 &&
      h.indexOf('fin-ov') === -1;
  })());
// holoMaskHtml: no mask -> no overlay (badge-only). Covers an older-era card
// with no mask source at all (XY Furfrou) and the normal finish of a masked card.
check('v9: a card with no mask renders no overlay (older-era card, badge-only)',
  vm.runInContext('holoMaskHtml("xy0-32", "reverse-holofoil")', sandbox) === '' &&
  vm.runInContext('holoMaskHtml("xy0-32", "holofoil")', sandbox) === '');
check('v9: the normal finish of a masked card renders no overlay',
  vm.runInContext('holoMaskHtml("me01-002", "normal")', sandbox) === '' &&
  vm.runInContext('holoMaskHtml("swsh1-108", "normal")', sandbox) === '');
// holoMaskHtml: a holofoil finish with a Malie mask renders the real mask.
check('v9: a holofoil SV card renders a real Malie mask (Venusaur me01-003, SV_ULTRA)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("me01-003", "holofoil")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('cdn.malie.io/file/malie-io/tcgl/cards/png/en/me1/me1_en_003_std.foil.png') !== -1 &&
      h.indexOf('mask-mode:luminance') !== -1;
  })());
// Tile + detail render the real mask for a masked card (Ivysaur reverse holo).
const ivysaurCard = {
  id: 'me01-002', name: 'Ivysaur', dexId: [2],
  set: { name: 'Mega Evolution', id: 'me01' }, rarity: 'Common',
  image: 'https://assets.tcgdex.net/en/me/me01/002',
  pricing: {
    tcgplayer: { unit: 'USD', normal: { marketPrice: 0.5 }, 'reverse-holofoil': { marketPrice: 1.0 } },
    cardmarket: { unit: 'EUR', avg: 0.4 },
  },
};
check('v9: card tile renders the real Malie mask for an owned reverse holo finish',
  (() => {
    const e = vm.runInContext('entryForCard("me01-002")', sandbox);
    if (!e) return false;
    // Save the shipped finishes_owned (v6 expects Normal owned below) and
    // restore it after rendering, so this test does not pollute later checks.
    const saved = JSON.stringify(vm.runInContext('entryForCard("me01-002").finishes_owned', sandbox));
    vm.runInContext('entryForCard("me01-002").finishes_owned = { "reverse-holofoil": true }; entryForCard("me01-002").owned = true;', sandbox);
    const h = vm.runInContext('cardGridHtml([' + JSON.stringify(ivysaurCard) + '], 2)', sandbox);
    const ok = typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('me1_en_002_ph.foil.png') !== -1 && h.indexOf('R⁺ Reverse holo') !== -1;
    vm.runInContext('entryForCard("me01-002").finishes_owned = ' + saved + ';', sandbox);
    return ok;
  })());
check('v9: card detail renders the real Malie mask for the selected reverse holo finish',
  (() => {
    vm.runInContext('renderCardDetail(' + JSON.stringify(ivysaurCard) + ', entryForCard("me01-002"), 2, "reverse-holofoil");', sandbox);
    const h = vm.runInContext('document.querySelector("#cardBody").innerHTML', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('me1_en_002_ph.foil.png') !== -1 &&
      h.indexOf('value="reverse-holofoil" selected') !== -1;
  })());
check('v9: card detail shows NO mask when the variant changes to normal (same card)',
  (() => {
    vm.runInContext('renderCardDetail(' + JSON.stringify(ivysaurCard) + ', entryForCard("me01-002"), 2, "normal");', sandbox);
    const h = vm.runInContext('document.querySelector("#cardBody").innerHTML', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') === -1 &&
      h.indexOf('value="normal" selected') !== -1;
  })());

// Item 4a: the big tile toggle toggles the DISPLAYED finish, not the
// primary finish (the v4 bug: owning only Reverse Holo, the big toggle
// ADDED 'normal' instead of removing Reverse Holo).
vm.runInContext('entryById("TCG Cards::99").finishes = ["normal","holofoil","reverse-holofoil","pokeball-pattern","masterball-pattern"]; entryById("TCG Cards::99").finishes_owned = { "reverse-holofoil": true }; entryById("TCG Cards::99").owned = true;', sandbox);
sandbox.__testBtn = {
  getAttribute: (k) => k === 'data-card' ? 'sv03.5-025' : k === 'data-finish' ? 'reverse-holofoil' : null,
  closest: () => null,
  setAttribute() {}, classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
  textContent: '', className: '', disabled: false,
};
vm.runInContext('toggleDetailCard(__testBtn, 25, ' + JSON.stringify(multiFinishCard) + ')', sandbox);
check('v5 item 4a: big toggle on a reverse-holo-only card REMOVES reverse holo (does not add normal)',
  JSON.stringify(ctx('entryById("TCG Cards::99").finishes_owned')) === JSON.stringify({}) &&
  ctx('entryById("TCG Cards::99").owned') === false,
  ctx('entryById("TCG Cards::99").finishes_owned'));
vm.runInContext('toggleDetailCard(__testBtn, 25, ' + JSON.stringify(multiFinishCard) + ')', sandbox);
check('v5 item 4a: big toggle again ADDS reverse holo back (not normal)',
  JSON.stringify(ctx('entryById("TCG Cards::99").finishes_owned')) === JSON.stringify({ 'reverse-holofoil': true }) &&
  ctx('entryById("TCG Cards::99").owned') === true,
  ctx('entryById("TCG Cards::99").finishes_owned'));
// Item 4a, no-entry path: adding a card via the big toggle uses the
// DISPLAYED finish, not the first finish.
check('v5 item 4a: no entry exists yet for Testmon (sv05-051)',
  ctx('entryForCard("sv05-051")') === null);
sandbox.__testBtn2 = {
  getAttribute: (k) => k === 'data-card' ? 'sv05-051' : k === 'data-finish' ? 'reverse-holofoil' : null,
  closest: () => null,
  setAttribute() {}, classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
  textContent: '', className: '', disabled: false,
};
vm.runInContext('toggleDetailCard(__testBtn2, 25, ' + JSON.stringify(noEntryCard) + ')', sandbox);
await new Promise(r => setTimeout(r, 500));
check('v5 item 4a: big toggle on a new card adds it with the DISPLAYED finish owned (reverse holo, not normal)',
  (() => {
    const e = ctx('entryForCard("sv05-051")');
    return e && e.owned === true && JSON.stringify(e.finishes_owned) === JSON.stringify({ 'reverse-holofoil': true });
  })(),
  ctx('entryForCard("sv05-051") && entryForCard("sv05-051").finishes_owned'));
// Item 4b: a finish toggle refreshes the open species grid (detailRefresh).
sandbox.__refreshCalled = false;
vm.runInContext('detailRefresh = function () { globalThis.__refreshCalled = true; };', sandbox);
vm.runInContext('toggleFinish("Radiant Shiny::2", "holofoil");', sandbox);
check('v5 item 4b: toggleFinish calls detailRefresh when a species grid is open',
  sandbox.__refreshCalled === true);
vm.runInContext('detailRefresh = null; toggleFinish("Radiant Shiny::2", "holofoil");', sandbox);
check('v5 item 4b: Radiant Alakazam is owned again after restoring the toggle',
  ctx('entryById("Radiant Shiny::2").owned') === true &&
  JSON.stringify(ctx('entryById("Radiant Shiny::2").finishes_owned')) === JSON.stringify({ holofoil: true }));


// 29. v6: Dex import + Dex re-seed (the v6 holo overlays were removed in v8).
check('v6: collection.json carries the dex_import marker (version 6)',
  collectionJson.dex_import && collectionJson.dex_import.version === 6 &&
  collectionJson.dex_import.source.indexOf('dex-collection.csv') !== -1,
  collectionJson.dex_import);
check('v6: TCG Cards tab has 1207 entries, all owned (the Dex-owned cards)',
  collectionJson.tabs['TCG Cards'] && collectionJson.tabs['TCG Cards'].entries.length === 1207 &&
  collectionJson.tabs['TCG Cards'].entries.every(e => e.owned === true),
  collectionJson.tabs['TCG Cards'] && collectionJson.tabs['TCG Cards'].counts);
check('v6: a Dex-owned card is in state as owned (Cacturne sv01-006, Normal owned, Reverse Holo not owned)',
  (() => {
    const e = ctx('entryForCard("sv01-006")');
    return e && e.owned === true && e.finishes_owned && e.finishes_owned.normal === true &&
      !e.finishes_owned['reverse-holofoil'] && e.dex_synced === true;
  })(),
  ctx('entryForCard("sv01-006") && entryForCard("sv01-006").finishes_owned'));
check('v6: a Dex-owned Mega card is in state (Ivysaur me01-002, Normal owned)',
  (() => {
    const e = ctx('entryForCard("me01-002")');
    return e && e.owned === true && e.finishes_owned && e.finishes_owned.normal === true;
  })());
check('v6: an existing entry updated by Dex is owned for the Dex finish (fossil Aurorus me03-024, Reverse Holo)',
  (() => {
    const e = ctx('entryById("fossil::f-aurorus")');
    return e && e.owned === true && e.finishes_owned && e.finishes_owned['reverse-holofoil'] === true;
  })(),
  ctx('entryById("fossil::f-aurorus") && entryById("fossil::f-aurorus").finishes_owned'));
check('v6: the 4 no-TCGdex Dex cards are present as owned TCG Cards entries (French McDonald Kangaskhan + 3 Battle Academy)',
  (() => {
    const list = ctx('state.entries.filter(e => e.tab === "TCG Cards" && !e.card_id)');
    return Array.isArray(list) && list.length === 4 && list.every(e => e.owned === true);
  })(),
  ctx('state.entries.filter(e => e.tab === "TCG Cards" && !e.card_id).map(e => e.tcg_card)'));
check('v6: entries not in Dex keep their prior state (an app-owned card not in Dex is still owned)',
  (() => {
    // A2a-023 Origin Forme Palkia is owned in the app and its card is not in the Dex CSV.
    const e = ctx('entryForCard("A2a-023")');
    return e && e.owned === true;
  })());
check('v6: every new TCG Cards entry has an image or a sprite fallback (none imageless)',
  collectionJson.tabs['TCG Cards'].entries.every(e => e.image_url || e.form_sprite_url));
check('v6: new finish keys exist in FINISH_LABELS / FINISH_ORDER / FINISH_BADGE',
  ['cosmos-holo', 'quickball-pattern', 'loveball-pattern', '30th-anniversary', 'trick-or-trade-2024']
    .every(k => ctx('FINISH_LABELS["' + k + '"]') && ctx('FINISH_ORDER.indexOf("' + k + '")') !== -1 &&
      ctx('FINISH_BADGE["' + k + '"]')));
check('v9: Trick or Trade 2024 still exists as a finish but has NO mask in the index (badge-only), while Cosmos Holo has a real mask where indexed',
  ctx('FINISH_LABELS["trick-or-trade-2024"]') && ctx('FINISH_LABELS["cosmos-holo"]') &&
  appSrc.indexOf('finishOverlayHtml') === -1 && stylesSrc.indexOf('fin-ov') === -1 &&
  ctx('holoMaskFor("sv03-130", "trick-or-trade-2024")') === null &&
  ctx('holoMaskFor("sv03-130", "trick-or-trade-2024")') === null);
// v9: no fake-pattern rules remain anywhere in styles.css (the .holo-mask
// rules are the real-mask overlay, not a pattern).
check('v9: styles.css has no fake-pattern mask variables and no fin-ov rules at all',
  stylesSrc.indexOf('--mask-frame') === -1 && stylesSrc.indexOf('--mask-art') === -1 &&
  stylesSrc.indexOf('.fin-ov') === -1 && stylesSrc.indexOf('fin-ov-') === -1 &&
  stylesSrc.indexOf('.holo-mask') !== -1);
// Dex re-seed: a stored v5 state must NOT hide the Dex import for
// dex_synced entries, but must keep stored toggles for non-Dex entries.
check('v6: Dex re-seed applied — a dex_synced entry shows the Dex finish even though the stored v1 state had it toggled off',
  (() => {
    // 'Other Formes::3' (Aegislash Shield, sm6-49) is NOT dex_synced, so it
    // stays toggled off (migration). A dex_synced entry that the stored
    // state had as not-owned would show the Dex state instead. Use the
    // fossil Aurorus (dex_synced, Dex-owned Reverse Holo): the v1 seed
    // stripped finishes_owned, so without the re-seed it would seed the
    // primary finish; with it, it shows the Dex Reverse Holo.
    const e = ctx('entryById("fossil::f-aurorus")');
    return e && e.finishes_owned && e.finishes_owned['reverse-holofoil'] === true && !e.finishes_owned.normal;
  })());
check('v6: Dex re-seed keeps stored toggles for non-Dex entries (Other Formes::3 stays need)',
  ctx('entryById("Other Formes::3").owned') === false);
check('v7: summary totals (3310 total / 2537 owned / 773 need / 2125 with card / 1024 registered / Munchlax only need)',
  collectionJson.summary.total === 3310 && collectionJson.summary.owned === 2537 &&
  collectionJson.summary.need === 773 && collectionJson.summary.entries_with_card === 2125 &&
  collectionJson.summary.species_registered === 1024 &&
  JSON.stringify(collectionJson.summary.species_need) === JSON.stringify(['Munchlax']),
  collectionJson.summary);


// ================= v7: species-registration audit =================
// Noctowl (#164) and Rockruff (#744) were owned in TCG Cards and in Dex
// but showed as NEED because registration read only the Alphabet base
// entry. Munchlax (#446) is the only species Joseph truly does not own.
check('v7: Alphabet Noctowl carries the Dex card + Reverse Holo owned', (() => {
  const e = ctx('entryById("Alphabet::645")');
  return e && e.owned === true && e.card_id === 'sm11-166' &&
    e.finishes_owned && e.finishes_owned['reverse-holofoil'] === true &&
    e.image_url === 'https://assets.tcgdex.net/en/sm/sm11/166/high.webp';
})());
check('v7: Alphabet Rockruff carries the Dex card + Reverse Holo owned', (() => {
  const e = ctx('entryById("Alphabet::769")');
  return e && e.owned === true && e.card_id === 'sm2-73' &&
    e.finishes_owned && e.finishes_owned['reverse-holofoil'] === true &&
    e.image_url === 'https://assets.tcgdex.net/en/sm/sm2/73/high.webp';
})());
check('v7: Alphabet Munchlax is still need with no card', (() => {
  const e = ctx('entryById("Alphabet::624")');
  return e && e.owned === false && e.card_id === null;
})());
check('v7: speciesRegistered is true for Noctowl + Rockruff, false for Munchlax',
  ctx('speciesRegistered(164)') === true && ctx('speciesRegistered(744)') === true &&
  ctx('speciesRegistered(446)') === false);
check('v7: registration derives from the whole collection — a stale Alphabet flag does not hide a species owned elsewhere', (() => {
  // Simulate Joseph's stale v6 stored flag: flip the Alphabet Noctowl
  // entry to need in the live state (TCG Cards still owns it).
  vm.runInContext('entryById("Alphabet::645").owned = false; entryById("Alphabet::645").finishes_owned = {}; query = ""; filter = "need";', sandbox);
  const reg = ctx('speciesOwnedCount()');
  const stillReg = ctx('speciesRegistered(164)');
  const needList = ctx('filteredSpecies().length');
  vm.runInContext('filter = "all";', sandbox);
  // Restore the fixed entry so later checks see the shipped data.
  vm.runInContext('entryById("Alphabet::645").owned = true; entryById("Alphabet::645").finishes_owned = {"reverse-holofoil": true};', sandbox);
  return reg === 1024 && stillReg === true && needList === 1;
})(), { reg: ctx('speciesOwnedCount()') });
// Registration-fix merge: a stored v6 state (Alphabet Noctowl/Rockruff
// need, a dex_synced fossil Aurorus toggled off) must come out of
// loadState with the two Alphabet entries upgraded to owned, the fossil
// Aurorus NOT re-seeded (the Dex re-seed must not re-run for a v6 store),
// and Other Formes::3 keeping its stored need.
check('v7: registration_fix upgrades the two Alphabet entries on a stored v6 state and does not re-run the Dex re-seed', (() => {
  const cur = JSON.parse(JSON.stringify(ctx('state.entries')));
  const stored = { version: 6, entries: cur.map((e) => {
    const c = { ...e };
    if (e.id === 'Alphabet::645' || e.id === 'Alphabet::769') { c.owned = false; c.finishes_owned = {}; }
    if (e.id === 'fossil::f-aurorus') { c.owned = false; c.finishes_owned = {}; }
    return c;
  }) };
  store.set('pokedex-tracker-v1', JSON.stringify(stored));
  sandbox.__v7collection = JSON.parse(JSON.stringify(collectionJson));
  vm.runInContext('loadState(__v7collection);', sandbox);
  const noc = ctx('entryById("Alphabet::645")');
  const roc = ctx('entryById("Alphabet::769")');
  const aur = ctx('entryById("fossil::f-aurorus")');
  const aeg = ctx('entryById("Other Formes::3")');
  return noc && noc.owned === true && noc.finishes_owned && noc.finishes_owned['reverse-holofoil'] === true &&
    roc && roc.owned === true && roc.finishes_owned && roc.finishes_owned['reverse-holofoil'] === true &&
    aur && aur.owned === false &&
    aeg && aeg.owned === false &&
    ctx('speciesOwnedCount()') === 1024 && ctx("state.version") === 12;
})());


// ================= v10: real TCGdex-id mask lookup, visible foil pattern,
// Cosmos as its own finish, full-screen detail, sort dropdown =============

// v10: the masks index is keyed by the app's REAL TCGdex ids (padded).
// No unpadded numeric localId may remain (v9's lookup bug, same class).
check('v10: no unpadded numeric localId in the masks index (all TCGdex ids)',
  Object.keys(holoMasksJson.cards).every(function (k) {
    var num = k.split('-').pop();
    return !/^\d+$/.test(num) || num.length === 3;
  }));
check('v10: mask renders for the app real TCGdex id me01-001 (Bulbasaur Mega Evolution, reverse holo)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("me01-001", "reverse-holofoil")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('cdn.malie.io/file/malie-io/tcgl/cards/png/en/me1/me1_en_001_ph.foil.png') !== -1 &&
      h.indexOf('mask-mode:luminance') !== -1;
  })());
check('v10: mask renders for the app real TCGdex id sv03.5-001 (Bulbasaur 151, reverse holo)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("sv03.5-001", "reverse-holofoil")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('cdn.malie.io/file/malie-io/tcgl/cards/png/en/sv3-5/sv3-5_en_001_ph.foil.png') !== -1;
  })());
check('v10: mask renders for the app real TCGdex id swsh1-108 (Silicobra, reverse holo, poke-holo)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("swsh1-108", "reverse-holofoil")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('poke-holo.b-cdn.net/foils/swsh1/masks/upscaled/108_foil_holo_reverse_2x.webp') !== -1 &&
      h.indexOf('mask-mode:alpha') !== -1;
  })());
check('v10: the id normalizer resolves an unpadded id as a safety net (swsh1-85 -> swsh1-085)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("swsh1-85", "holofoil")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1;
  })());
check('v10: the visible pattern — Malie reverse holo renders the foil PNG as a screen-blended background layer (not a flat sheen)',
  (() => {
    const h = vm.runInContext('holoMaskHtml("me01-001", "reverse-holofoil")', sandbox);
    return typeof h === 'string' &&
      h.indexOf('background-image:url(https://cdn.malie.io/file/malie-io/tcgl/cards/png/en/me1/me1_en_001_ph.foil.png)') !== -1;
  })());
check('v10: Cosmos finish uses the real cosmos texture, clipped by the reverse foil mask',
  (() => {
    const h = vm.runInContext('holoMaskHtml("sv03.5-001", "cosmos-holo")', sandbox);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 &&
      h.indexOf('data:image/png;base64,') !== -1 &&
      h.indexOf('cdn.malie.io/file/malie-io/tcgl/cards/png/en/sv3-5/sv3-5_en_001_ph.foil.png') !== -1;
  })());
check('v10: Reverse Holo and Reverse Holo (Cosmos) render DIFFERENT patterns for 151 Bulbasaur',
  (() => {
    const a = vm.runInContext('holoMaskHtml("sv03.5-001", "reverse-holofoil")', sandbox);
    const b = vm.runInContext('holoMaskHtml("sv03.5-001", "cosmos-holo")', sandbox);
    return typeof a === 'string' && typeof b === 'string' && a !== b &&
      a.indexOf('data:image/png;base64,') === -1 && b.indexOf('data:image/png;base64,') !== -1;
  })());
check('v10: cosmos texture file is bundled in the repo (img/foils/cosmos-bottom.png, PNG) and embedded as a data URI in app.js',
  (() => {
    const buf = fs.readFileSync(path.join(DIR, 'img/foils/cosmos-bottom.png'));
    return buf.length > 30000 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      appSrc.indexOf('COSMOS_TEXTURE') !== -1 && appSrc.indexOf('data:image/png;base64,') !== -1;
  })());
check('v10: COSMOS_CARDS embedded (255) and 151 Bulbasaur is in it',
  ctx('COSMOS_CARDS.length') === 255 && ctx('COSMOS_SET["sv03.5-001"]') === true,
  { n: ctx('COSMOS_CARDS.length'), bulb: ctx('COSMOS_SET["sv03.5-001"]') });
check('v10: SET_DATES embedded (221 sets) with real release dates',
  ctx('Object.keys(SET_DATES).length') === 221 &&
  ctx('SET_DATES["sv03.5"]') === '2023-09-22' &&
  ctx('SET_DATES["me01"]') === '2025-09-26' &&
  ctx('SET_DATES["swsh1"]') === '2020-02-07',
  { n: ctx('Object.keys(SET_DATES).length') });

// 151 Bulbasaur: finishesFromDetail must list BOTH Reverse Holo and
// Reverse Holo (Cosmos) as separate finishes; Cosmos carries NO price.
const bulb151 = {
  id: 'sv03.5-001', name: 'Bulbasaur', dexId: [1],
  set: { name: '151', id: 'sv03.5' }, rarity: 'Common',
  image: 'https://assets.tcgdex.net/en/sv/sv03.5/001',
  variants: { normal: true, holo: false, reverse: true, firstEdition: false },
  pricing: {
    tcgplayer: { unit: 'USD', normal: { marketPrice: 0.5 }, 'reverse-holofoil': { marketPrice: 0.37 } },
    cardmarket: { unit: 'EUR', avg: 0.4, 'avg-holo': 0.44 },
  },
};
check('v10: 151 Bulbasaur lists BOTH Reverse Holo and Reverse Holo (Cosmos) as separate finishes',
  JSON.stringify(ctx('finishesFromDetail(' + JSON.stringify(bulb151) + ').list.map(f => f.key)')) ===
  JSON.stringify(['normal', 'reverse-holofoil', 'cosmos-holo']),
  ctx('finishesFromDetail(' + JSON.stringify(bulb151) + ').list.map(f => f.key)'));
check('v10: the Cosmos finish label reads "Reverse Holo (Cosmos)" (Dex wording)',
  ctx('finishLabel("cosmos-holo")') === 'Reverse Holo (Cosmos)' &&
  ctx('finishesFromDetail(' + JSON.stringify(bulb151) + ').list.find(f => f.key === "cosmos-holo").label') === 'Reverse Holo (Cosmos)');
check('v10: the Cosmos finish carries NO price (TCGdex has none — never invent one)',
  ctx('finishesFromDetail(' + JSON.stringify(bulb151) + ').list.find(f => f.key === "cosmos-holo").usd') === null &&
  ctx('finishesFromDetail(' + JSON.stringify(bulb151) + ').list.find(f => f.key === "cosmos-holo").eur') === null);
check('v10: cardMarketForFinish treats cosmos-holo as holo (Cardmarket avg-holo)',
  JSON.stringify(ctx('cardMarketForFinish(' + JSON.stringify(bulb151) + ', "cosmos-holo")')) === JSON.stringify({ avg: 0.44, trend: null, low: null }));
check('v10: a card NOT in COSMOS_CARDS gets no cosmos finish (no false positives)',
  JSON.stringify(ctx('finishesFromDetail(' + JSON.stringify(multiFinishCard) + ').list.map(f => f.key)')) ===
  JSON.stringify(['normal', 'holofoil', 'reverse-holofoil', 'pokeball-pattern', 'masterball-pattern']));

// Ball-pattern finishes restored in the v10 masks index (v9 had them;
// the first v10 regeneration lost them by keeping the raw ph2 key).
check('v10: Love Ball / Quick Ball / Friend Ball / Dusk Ball masks are in the index',
  holoMasksJson.cards['me02.5-013'] && holoMasksJson.cards['me02.5-013']['loveball-pattern'] &&
  holoMasksJson.cards['me02.5-013']['loveball-pattern'].u ===
    'https://cdn.malie.io/file/malie-io/tcgl/cards/png/en/me2-5/me2-5_en_013_ph2.foil.png' &&
  holoMasksJson.cards['me02.5-034'] && holoMasksJson.cards['me02.5-034']['quickball-pattern'] &&
  holoMasksJson.cards['me02.5-016'] && holoMasksJson.cards['me02.5-016']['friendball-pattern'] &&
  holoMasksJson.cards['me02.5-091'] && holoMasksJson.cards['me02.5-091']['duskball-pattern']);
check('v10: new ball finish labels + badges exist (Friend Ball, Dusk Ball, Reverse holo (pattern))',
  ctx('finishLabel("friendball-pattern")') === 'Friend Ball pattern' &&
  ctx('finishLabel("duskball-pattern")') === 'Dusk Ball pattern' &&
  ctx('finishLabel("reverse-holofoil-pattern")') === 'Reverse holo (pattern)' &&
  ctx('finishBadgeCode("friendball-pattern")') === 'FB' &&
  ctx('finishBadgeCode("duskball-pattern")') === 'DB' &&
  ctx('finishBadgeCode("cosmos-holo")') === 'CH');
check('v10: PGO cards are in the index under padded TCGdex ids (swsh10.5-068, swsh10.5-024)',
  holoMasksJson.cards['swsh10.5-068'] && holoMasksJson.cards['swsh10.5-068']['reverse-holofoil'] &&
  holoMasksJson.cards['swsh10.5-024'] && holoMasksJson.cards['swsh10.5-024']['holofoil']);
check('v10: the masks load re-renders when it resolves (load-race fix: detailRefresh + render)',
  appSrc.indexOf("loadJson('data/holo-masks.json')") !== -1 &&
  appSrc.indexOf("if (typeof detailRefresh === 'function') detailRefresh();") !== -1 &&
  appSrc.indexOf("if (typeof render === 'function' && SPECIES && SPECIES.length) render();") !== -1);

// Sort dropdown: the bar has exactly the four options and defaults to
// Cheapest to Most Expensive; sortDetailCards actually reorders tiles.
check('v10: sort dropdown has exactly the four options, default Cheapest to Most Expensive',
  (() => {
    const h = vm.runInContext('sortBarHtml("price-asc")', sandbox);
    return typeof h === 'string' &&
      h.indexOf('id="detailSort"') !== -1 &&
      h.indexOf('value="price-asc" selected') !== -1 &&
      h.indexOf('Cheapest to Most Expensive') !== -1 &&
      h.indexOf('Most Expensive to Cheapest') !== -1 &&
      h.indexOf('Oldest to Newest') !== -1 &&
      h.indexOf('Newest to Oldest') !== -1 &&
      (h.match(/<option/g) || []).length === 4;
  })());
const sortA = { id: 'sv03.5-001', name: 'Bulbasaur', dexId: [1], set: { name: '151', id: 'sv03.5' }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.5 } }, cardmarket: null } };
const sortB = { id: 'me01-001', name: 'Bulbasaur', dexId: [1], set: { name: 'Mega Evolution', id: 'me01' }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 2.74 } }, cardmarket: null } };
const sortC = { id: 'swsh1-108', name: 'Silicobra', dexId: [843], set: { name: 'Sword & Shield', id: 'swsh1' }, pricing: { tcgplayer: null, cardmarket: { unit: 'EUR', avg: 1.5 } } };
const sortD = { id: 'xy0-32', name: 'Furfrou', dexId: [676], set: { name: 'XY', id: 'xy0' }, pricing: { tcgplayer: null, cardmarket: null } };
check('v10: sort Cheapest to Most Expensive orders by price, no-price cards last',
  JSON.stringify(ctx('sortDetailCards([' + JSON.stringify(sortB) + ',' + JSON.stringify(sortD) + ',' + JSON.stringify(sortC) + ',' + JSON.stringify(sortA) + '], "price-asc").map(d => d.id)')) ===
  JSON.stringify(['sv03.5-001', 'swsh1-108', 'me01-001', 'xy0-32']));
check('v10: sort Most Expensive to Cheapest reverses the order, no-price cards still last',
  JSON.stringify(ctx('sortDetailCards([' + JSON.stringify(sortA) + ',' + JSON.stringify(sortB) + ',' + JSON.stringify(sortC) + ',' + JSON.stringify(sortD) + '], "price-desc").map(d => d.id)')) ===
  JSON.stringify(['me01-001', 'swsh1-108', 'sv03.5-001', 'xy0-32']));
check('v10: sort Oldest to Newest orders by set release date (swsh1 2020, sv03.5 2023, me01 2025)',
  JSON.stringify(ctx('sortDetailCards([' + JSON.stringify(sortB) + ',' + JSON.stringify(sortA) + ',' + JSON.stringify(sortC) + '], "date-asc").map(d => d.id)')) ===
  JSON.stringify(['swsh1-108', 'sv03.5-001', 'me01-001']));
check('v10: sort Newest to Oldest reverses the date order',
  JSON.stringify(ctx('sortDetailCards([' + JSON.stringify(sortC) + ',' + JSON.stringify(sortA) + ',' + JSON.stringify(sortB) + '], "date-desc").map(d => d.id)')) ===
  JSON.stringify(['me01-001', 'sv03.5-001', 'swsh1-108']));

// Full-screen detail: the detail modal fills the screen with no dim
// backdrop and a visible back button top-left; finish/scan stay sheets.
check('v10: detail modal is a separate full-screen view (no dim backdrop, sheet fills the screen, no radius)',
  stylesSrc.indexOf('#detailModal') !== -1 &&
  stylesSrc.indexOf('background: var(--bg)') !== -1 &&
  stylesSrc.indexOf('#detailSheet') !== -1 &&
  stylesSrc.indexOf('height: 100%') !== -1 &&
  stylesSrc.indexOf('border-radius: 0') !== -1);
check('v10: finish and scan modals stay bottom sheets (dim backdrop kept)',
  stylesSrc.indexOf('#finishModal, #scanModal') !== -1 &&
  stylesSrc.indexOf('rgba(0,0,0,.55)') !== -1);
check('v10: the detail has a back button in the top left that returns to the grid',
  appSrc.indexOf('id="detailBack"') !== -1 &&
  appSrc.indexOf('aria-label="Back"') !== -1 &&
  appSrc.indexOf("back.addEventListener('click', function () { navBack(closeDetail); })") !== -1 &&
  stylesSrc.indexOf('.detail-back') !== -1);
check('v10: the sort dropdown is styled (detail-sort rules present)',
  stylesSrc.indexOf('.detail-sort') !== -1 && stylesSrc.indexOf('.detail-sort select') !== -1);

// ================= v11: grid-only detail + tile display finish ============
// No tab bar at all: no Card / Cameo / Grid / Split buttons, no tab state.
check('v11: detail has NO tab bar (no data-dtab buttons, no detail-tabs, no activeTab)',
  appSrc.indexOf('data-dtab') === -1 &&
  appSrc.indexOf('detail-tabs') === -1 &&
  appSrc.indexOf('activeTab') === -1 &&
  stylesSrc.indexOf('.dtab') === -1 &&
  stylesSrc.indexOf('.detail-tabs') === -1);
check('v11: detail always renders the compact grid (grid only, no view switching)',
  appSrc.indexOf("cardGridHtml(sortedFetched, dex).replace('<div class=\"card-grid\">', '<div class=\"card-grid compact\">')") !== -1);

// v11: the tile display finish prefers a finish with a real holo mask.
// Real TCGdex details for Joseph's three test cards (fetched live).
const v11Me01 = { id: 'me01-001', name: 'Bulbasaur', dexId: [1], set: { name: 'Mega Evolution', id: 'me01' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/me/me01/001', variants: { normal: true, holo: false, reverse: true, firstEdition: false }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.29 }, 'reverse-holofoil': { marketPrice: 0.39 } }, cardmarket: { unit: 'EUR', avg: 0.2, 'avg-holo': 0.35 } } };
const v11Sv035 = { id: 'sv03.5-001', name: 'Bulbasaur', dexId: [1], set: { name: '151', id: 'sv03.5' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/sv/sv03.5/001', variants: { normal: true, holo: false, reverse: true, firstEdition: false }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.37 }, 'reverse-holofoil': { marketPrice: 0.37 } }, cardmarket: { unit: 'EUR', avg: 0.25, 'avg-holo': 0.4 } } };
const v11Swsh108 = { id: 'swsh1-108', name: 'Silicobra', dexId: [843], set: { name: 'Sword & Shield', id: 'swsh1' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/swsh/swsh1/108', variants: { normal: true, holo: false, reverse: true, firstEdition: false }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.5 }, 'reverse-holofoil': { marketPrice: 1.0 } }, cardmarket: { unit: 'EUR', avg: 0.4, 'avg-holo': 0.8 } } };
function v11TileFor(gridHtml, cardId) {
  const re = new RegExp('<div class="tcg-card[^>]*data-cardid="' + cardId.replace('.', '\\.') + '"[\\s\\S]*?(?=<div class="tcg-card|$)');
  const m = gridHtml.match(re);
  return m ? m[0] : '';
}
const v11Grid = ctx('cardGridHtml([' + JSON.stringify(v11Me01) + ',' + JSON.stringify(v11Sv035) + ',' + JSON.stringify(v11Swsh108) + '], 1)');
check('v11: grid tile for me01-001 (no entry, reverse holo exists) shows the R+ Reverse holo badge AND a holo-mask div',
  (() => {
    const t = v11TileFor(v11Grid, 'me01-001');
    return t.indexOf('holo-mask') !== -1 && t.indexOf('R⁺ Reverse holo') !== -1 && t.indexOf('N Normal') === -1;
  })());
check('v11: grid tile for sv03.5-001 (owns Normal only) shows the R+ Reverse holo badge AND a holo-mask div — not Normal',
  (() => {
    const t = v11TileFor(v11Grid, 'sv03.5-001');
    return t.indexOf('holo-mask') !== -1 && t.indexOf('R⁺ Reverse holo') !== -1 && t.indexOf('N Normal') === -1;
  })());
check('v11: grid tile for swsh1-108 (owns Normal only, poke-holo) shows the R+ Reverse holo badge AND a holo-mask div',
  (() => {
    const t = v11TileFor(v11Grid, 'swsh1-108');
    return t.indexOf('holo-mask') !== -1 && t.indexOf('R⁺ Reverse holo') !== -1 && t.indexOf('N Normal') === -1;
  })());
check('v11: all three test tiles have a mask (3 holo-mask divs in the grid)',
  (v11Grid.match(/holo-mask/g) || []).length === 3, (v11Grid.match(/holo-mask/g) || []).length);
// The Cosmos variant is a detail-modal finish (the tile shows one pattern;
// the detail dropdown shows both). Assert the detail image renders the
// Cosmos texture for cosmos-holo and the Malie pattern for reverse-holofoil.
check('v11: detail image for sv03.5-001 cosmos-holo renders the Cosmos texture (not the plain reverse pattern)',
  (() => {
    const h = ctx(`holoMaskHtml('sv03.5-001', 'cosmos-holo')`);
    const r = ctx(`holoMaskHtml('sv03.5-001', 'reverse-holofoil')`);
    return typeof h === 'string' && h.indexOf('holo-mask') !== -1 && h.indexOf('data:image') !== -1 && h.indexOf('background-size:200%') !== -1 &&
      typeof r === 'string' && r.indexOf('holo-mask') !== -1 && r.indexOf('data:image') === -1 && r !== h;
  })());
// Load race, reproduced and fixed: render before the masks index arrives
// (badge-only), then set the index and re-render (masks appear).
check('v11: load race — tile shows NO mask before the masks index loads, and the mask appears after it loads',
  (() => {
    vm.runInContext('HOLO_MASKS = {};', sandbox);
    const before = ctx('cardGridHtml([' + JSON.stringify(v11Me01) + '], 1)');
    const noMaskBefore = before.indexOf('holo-mask') === -1;
    vm.runInContext('HOLO_MASKS = ' + JSON.stringify(holoMasksJson.cards) + ';', sandbox);
    const after = ctx('cardGridHtml([' + JSON.stringify(v11Me01) + '], 1)');
    const maskAfter = after.indexOf('holo-mask') !== -1;
    return noMaskBefore && maskAfter;
  })());
check('v11: masks load retries once on failure and re-renders an open card detail (cardDetailOpen)',
  appSrc.indexOf('loadMasks(true)') !== -1 &&
  appSrc.indexOf('cardDetailOpen') !== -1 &&
  appSrc.indexOf('renderCardDetail(cardDetailOpen.d') !== -1);
check('v11: displayFinish prefers a masked finish over Normal (helper exists and picks reverse-holofoil for sv03.5-001 owning Normal only)',
  ctx('typeof displayFinish') === 'function' &&
  (() => {
    const f = ctx('displayFinish(' + JSON.stringify(v11Sv035) + ', {normal:true}, priceFromDetail(' + JSON.stringify(v11Sv035) + '))');
    return f && f.key === 'reverse-holofoil';
  })());
check('v11: a card with NO mask in the index still renders badge-only (no holo-mask) — XY Furfrou (no entry, no mask: badge is Normal, no pattern)',
  (() => {
    const fur = { id: 'xy0-32', name: 'Furfrou', dexId: [676], set: { name: 'XY', id: 'xy0' }, rarity: 'Common', image: 'https://assets.tcgdex.net/en/xy/xy0/032', variants: { normal: true, holo: false, reverse: true, firstEdition: false }, pricing: { tcgplayer: { unit: 'USD', normal: { marketPrice: 0.5 }, 'reverse-holofoil': { marketPrice: 1.0 } }, cardmarket: null } };
    const h = ctx('cardGridHtml([' + JSON.stringify(fur) + '], 676)');
    return h.indexOf('holo-mask') === -1 && h.indexOf('N Normal') !== -1;
  })());


// ---------- v12 ----------
// Variant -> card map
check('v12: Burmy green maps to Plant Cloak', JSON.stringify(ctx('variantCardMap(entryById("Other Formes::19"))')) === JSON.stringify({ names: ['plant cloak'], label: 'Plant Cloak' }));
check('v12: Burmy white maps to Sandy Cloak', JSON.stringify(ctx('variantCardMap(entryById("Other Formes::21"))')) === JSON.stringify({ names: ['sandy cloak'], label: 'Sandy Cloak' }));
check('v12: Burmy pink maps to Trash Cloak', JSON.stringify(ctx('variantCardMap(entryById("Other Formes::20"))')) === JSON.stringify({ names: ['trash cloak'], label: 'Trash Cloak' }));
check('v12: Furfrou pink maps to B1-207 Heart Trim', JSON.stringify(ctx('variantCardMap(entryById("Other Formes::47"))')) === JSON.stringify({ ids: ['B1-207'], label: 'Heart Trim' }));
check('v12: Furfrou blue maps to B1-208 Pharaoh Trim', JSON.stringify(ctx('variantCardMap(entryById("Other Formes::48"))')) === JSON.stringify({ ids: ['B1-208'], label: 'Pharaoh Trim' }));
check('v12: Furfrou red maps to B1a-065 Dandy Trim', JSON.stringify(ctx('variantCardMap(entryById("Other Formes::49"))')) === JSON.stringify({ ids: ['B1a-065'], label: 'Dandy Trim' }));
check('v12: Furfrou purple maps to B2-141 Debutante Trim', JSON.stringify(ctx('variantCardMap(entryById("Other Formes::46"))')) === JSON.stringify({ ids: ['B2-141'], label: 'Debutante Trim' }));
check('v12: unmapped variant returns null', ctx('variantCardMap({pokemon:"Dialga",variant:"Origin Forme"})') === null);

// Digital detection (fallback list covers the stubbed series too)
check('v12: isDigitalCard true for TCG Pocket sets (B1, A2a)', ctx("isDigitalCard({set:{id:'B1'}})") === true && ctx("isDigitalCard({set:{id:'A2a'}})") === true);
check('v12: isDigitalCard false for physical sets (dp3, xy0)', ctx("isDigitalCard({set:{id:'dp3'}})") === false && ctx("isDigitalCard({set:{id:'xy0'}})") === false);
check('v12: isDigitalCard false with no set', ctx('isDigitalCard({})') === false);
check('v12: TCG Pocket series loads into tcgpSetIds', await waitFor(() => { try { return ctx('tcgpSetIds') !== null && ctx("tcgpSetIds['B1']") === true; } catch (e) { return false; } }));

// Mapped variant fetch: only the variant's own cards, never the fallback list
const burmyGreen = await ctx('fetchVariantCards(entryById("Other Formes::19"))');
check('v12: Burmy green fetch returns only the Plant Cloak card', burmyGreen.cards.length === 1 && burmyGreen.cards[0].id === 'dp3-78' && burmyGreen.mapped && burmyGreen.mapped.label === 'Plant Cloak', burmyGreen.cards.map(c => c.id));
const furPink = await ctx('fetchVariantCards(entryById("Other Formes::47"))');
check('v12: Furfrou pink fetch returns only B1-207 Heart Trim', furPink.cards.length === 1 && furPink.cards[0].id === 'B1-207' && furPink.mapped && furPink.mapped.label === 'Heart Trim', furPink.cards.map(c => c.id));
const furPurple = await ctx('fetchVariantCards(entryById("Other Formes::46"))');
check('v12: Furfrou purple fetch returns only B2-141 Debutante', furPurple.cards.length === 1 && furPurple.cards[0].id === 'B2-141', furPurple.cards.map(c => c.id));

// Corrected tracked cards in the shipped data
check('v12: Burmy green tracked card is dp3-78 Plant Cloak $0.89', ctx('entryById("Other Formes::19").card_id') === 'dp3-78' && ctx('entryById("Other Formes::19").price_usd') === 0.89 && ctx('entryById("Other Formes::19").tcg_card') === 'Burmy Plant Cloak');
check('v12: Burmy pink tracked card is dp3-80 Trash Cloak $1.19', ctx('entryById("Other Formes::20").card_id') === 'dp3-80' && ctx('entryById("Other Formes::20").price_usd') === 1.19);
check('v12: Burmy white tracked card is dp3-79 Sandy Cloak $0.70', ctx('entryById("Other Formes::21").card_id') === 'dp3-79' && ctx('entryById("Other Formes::21").price_usd') === 0.7);
check('v12: Furfrou pink tracked card is B1-207 Pocket, no price', ctx('entryById("Other Formes::47").card_id') === 'B1-207' && ctx('entryById("Other Formes::47").price_note') === 'pocket' && ctx('entryById("Other Formes::47").price_usd') === null);
check('v12: Furfrou purple tracked card is B2-141, still owned with Normal finish', ctx('entryById("Other Formes::46").card_id') === 'B2-141' && ctx('entryById("Other Formes::46").owned') === true && JSON.stringify(ctx('entryById("Other Formes::46").finishes_owned')) === JSON.stringify({ normal: true }));

// Variant detail render: sort dropdown (cheapest first) + Hide digital toggle
ctx('openVariantDetail("Other Formes::19")');
check('v12: variant detail renders sort + digital toggle + only the mapped card', await waitFor(() => {
  try {
    const h = ctx("document.querySelector('#tcgList').innerHTML");
    return h.indexOf('id="detailSort"') !== -1 && h.indexOf('value="price-asc" selected') !== -1 &&
      h.indexOf('id="digitalToggle"') !== -1 && h.indexOf('Hide digital') !== -1 &&
      h.indexOf('Burmy Plant Cloak') !== -1 && h.indexOf('Burmy Sandy Cloak') === -1 &&
      h.indexOf('Burmy Trash Cloak') === -1 && h.indexOf('only showing Plant Cloak cards') !== -1;
  } catch (e) { return false; }
}), ctx("document.querySelector('#tcgList').innerHTML").slice(0, 500));

// Back-button history: species detail -> variant -> back restores species -> back closes
ctx('navStack.length = 0');
ctx('history._entries.length = 0');
ctx('openDetail(59)');
check('v12: opening species detail pushes one history entry', ctx('navStack.length') === 1 && ctx('history._entries.length') === 1, { stack: ctx('navStack.length'), hist: ctx('history._entries.length') });
ctx('openVariantDetail("Other Formes::19")');
check('v12: opening a variant from the species detail pushes a second entry', ctx('navStack.length') === 2 && ctx('history._entries.length') === 2);
ctx("(function(){ var b = document.querySelector('#variantBack'); var fns = b._listeners.click || []; if (fns.length) fns[fns.length - 1](); })()");
check('v12: in-app back from a variant restores the species detail', ctx('navStack.length') === 1 && ctx('navStack[0].kind') === 'detail' && ctx('detailOpenDex') === 59, { stack: ctx('navStack.length'), dex: ctx('detailOpenDex') });
ctx('history.back()');
check('v12: Android back from the species detail closes it (stack empty)', ctx('navStack.length') === 0 && ctx('history._entries.length') === 0);

console.log(failures.length === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures.join(', '));
process.exit(failures.length === 0 ? 0 : 1);
