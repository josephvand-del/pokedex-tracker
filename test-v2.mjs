/* Pokedex Tracker v2 harness.
   Loads app.js in a VM with a stub DOM + stub fetch/localStorage and asserts
   the data/logic layer: species load, v1->v2 state migration, species count,
   tracker counts, the off-by-one fix (card/image/region), price coverage,
   finishes, variant search/matching, variant images, fossil expansion,
   per-finish toggling, the scanner's name extraction, and the finish picker.
   Run: node test-v2.mjs   (must end with ALL PASS)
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
    head: makeEl(),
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

// 2. Data file counts, then state seed + v1->v2 migration (pre-seeded store
// had 2 entries toggled off + 1 app-added TCG Cards entry)
const fileEntries = Object.values(collectionJson.tabs).flatMap(t => t.entries);
check('data file = 2093 entries / 1290 owned / 803 need',
  fileEntries.length === 2093 &&
  fileEntries.filter(e => e.owned).length === 1290 &&
  fileEntries.filter(e => !e.owned).length === 803,
  { n: fileEntries.length, owned: fileEntries.filter(e => e.owned).length });
check('state version = 2', ctx('state.version') === 2, ctx('state.version'));
check('state entries = 2094 (2093 fresh + 1 kept app-added TCG Cards entry)', ctx('state.entries.length') === 2094, ctx('state.entries.length'));
check('owned = 1289 (1290 - 2 toggled off in the stored v1 state + 1 TCG Cards)', ctx('state.entries.filter(e => e.owned).length') === 1289, ctx('state.entries.filter(e => e.owned).length'));
check('need = 805', ctx('state.entries.filter(e => !e.owned).length') === 805);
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
check('species registered = 1022/1025', ctx('speciesOwnedCount()') === 1022, ctx('speciesOwnedCount()'));
check('species still need = Munchlax, Noctowl, Rockruff',
  JSON.stringify(ctx('state.entries.filter(e => e.tab === "Alphabet" && e.dex && !e.variant && !e.owned).map(e => e.pokemon)')) === JSON.stringify(['Munchlax', 'Noctowl', 'Rockruff']));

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
check('entries with a card = 855 (was 650 in v1)',
  fileEntries.filter(e => e.card_id).length === 855, fileEntries.filter(e => e.card_id).length);
check('entries with a price = 655 (was 312 in v1)',
  fileEntries.filter(e => e.price_usd != null || e.price_eur != null).length === 655,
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
check('fossil tracker = 0/30', ctx('trackerCount("fossil")') === '0/30', ctx('trackerCount("fossil")'));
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
check('Mega/Gigantamax tracker = 4/148', ctx('trackerCount("mega-gmax")') === '4/148', ctx('trackerCount("mega-gmax")'));
check('Radiant/Shiny tracker = 4/195', ctx('trackerCount("radiant-shiny")') === '4/195', ctx('trackerCount("radiant-shiny")'));
check('Unown tracker = 28 entries', ctx('trackerEntries("unown").length') === 28, ctx('trackerEntries("unown").length'));

// 9. Finishes
check('priceFromDetail reads a single-finish card (holofoil $1.01, EUR 0.87)',
  JSON.stringify(ctx('priceFromDetail(' + JSON.stringify(tcgMockCard) + ')')) ===
  JSON.stringify({ list: [{ key: 'holofoil', label: 'Holofoil', usd: 1.01, eur: null }], usd: 1.01, eur: 0.87, eurHolo: null, source: 'tcgplayer' }),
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
  JSON.stringify({ list: [{ key: 'cardmarket', label: 'Cardmarket avg', usd: null, eur: 3.4 }, { key: 'cardmarket-holo', label: 'Cardmarket holo avg', usd: null, eur: 7.68 }], usd: null, eur: 3.4, eurHolo: 7.68, source: 'cardmarket' }),
  ctx('finishesFromDetail(' + JSON.stringify(cardmarketOnlyCard) + ')'));
check('finishesFromDetail on a no-pricing card returns an empty list + source none',
  JSON.stringify(ctx('finishesFromDetail(' + JSON.stringify(noPriceCard) + ')')) ===
  JSON.stringify({ list: [], usd: null, eur: null, eurHolo: null, source: 'none' }));
check('cardImageUrl falls back to the swsh4.5 asset folder for swsh4.5sv cards',
  ctx('cardImageUrl(' + JSON.stringify(cardmarketOnlyCard) + ')') === 'https://assets.tcgdex.net/en/swsh/swsh4.5/SV014/high.webp',
  ctx('cardImageUrl(' + JSON.stringify(cardmarketOnlyCard) + ')'));

// 10. Variant search names + matching
check('variantSearchName: Hisuian Arcanine V',
  ctx('variantSearchName(entryById("Regional Forms::3"))') === 'Hisuian Arcanine V');
check('variantSearchName: M Aggron-EX normalises the hyphen',
  ctx('variantSearchName(entryById("Mega / Gigantamax::7"))') === 'M Aggron EX');
check('variantSearchName: Alcremie Shiny strips the Shiny suffix',
  ctx('variantSearchName(entryById("Radiant Shiny::3"))') === 'Alcremie');
check('variantSearchName: Dark Charizard',
  ctx('variantSearchName(entryById("Dark::7"))') === 'Dark Charizard');
check('variantSearchName: Cyclizar ex',
  ctx('variantSearchName(entryById("crystal::2"))') === 'cyclizar ex');
check('variantCardMatches: the mocked Hisuian Arcanine V belongs to its variant entry',
  ctx('variantCardMatches(' + JSON.stringify(tcgMockCard) + ', entryById("Regional Forms::3"), "Hisuian Arcanine V")') === true);
check('variantCardMatches: the same card does NOT belong to a Charizard VMAX entry',
  ctx('variantCardMatches(' + JSON.stringify(tcgMockCard) + ', entryById("Mega / Gigantamax::31"), "Charizard VMAX")') === false);
check('variantCardMatches: a VMAX search keeps VMAX cards only',
  ctx('variantCardMatches({ id: "swsh3-20", name: "Charizard VMAX", dexId: [6] }, entryById("Mega / Gigantamax::31"), "Charizard VMAX")') === true &&
  ctx('variantCardMatches({ id: "swsh3-19", name: "Charizard", dexId: [6] }, entryById("Mega / Gigantamax::31"), "Charizard VMAX")') === false);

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

// 12. Variant card fetch (mocked TCGdex)
const vCards = await vm.runInContext('fetchVariantCards(entryById("Regional Forms::3"))', sandbox);
check('fetchVariantCards(Hisuian Arcanine V) returns the mocked card, dex-filtered',
  vCards && Array.isArray(vCards.cards) && vCards.cards.length === 1 && vCards.cards[0].id === 'swsh12-090',
  vCards && vCards.cards && vCards.cards.length);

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
check('filter "need" shows 3 species (Munchlax, Noctowl, Rockruff)',
  ctx('filteredSpecies().length') === 3, ctx('filteredSpecies().length'));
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
  check('state restored after the old-id merge test', ctx('state.entries.length') === 2094, ctx('state.entries.length'));
}

console.log(failures.length === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures.join(', '));
process.exit(failures.length === 0 ? 0 : 1);
