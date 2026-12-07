/* Pokedex Tracker v4 — Dex-style TCG tracker.
   Data: PokeAPI (species) + TCGdex (cards/prices), both free, no keys.
   Collection seeds from data/collection.json (Joseph's sheet import) and
   lives in localStorage after that. v2 added: per-finish collecting
   (holo / reverse holo / pokeball pattern / ...), a card scanner
   (Tesseract OCR + manual name search), variant detail pages that show
   only that variant's cards, variant images (card or form sprite),
   and honest "no price data" states. v3 adds: the All/Owned/Need filter
   scopes to the current drawer tab (it used to jump to the full Pokedex),
   Mega and Gigantamax are separate tabs, variant detail shows ALL cards
   for the variant (base-name search + client-side narrowing), reverse
   holo is surfaced inline on the species card grid with a price and a
   collect toggle, and finishes without a market price fall back to
   mid/low price or show price-less so none is hidden. v4 refines the
   look to match the Dex app (home stats card with % ring, Generation
   sections, type-tinted grid cards, detail stats card with ring and
   Card/Cameo/Grid/Split tabs, card detail with a Variant dropdown, an
   Owned stepper and a multi-source PRICES section, bottom nav), and
   every finish now carries its full price range (TCGplayer low/mid/high,
   Cardmarket trend/low) so the card detail can show several price
   options. No third free no-key pricing source exists: CardTrader
   returns 401 without a token and PokemonTCG.io requires a key, so the
   PRICES section shows TCGplayer + Cardmarket with their ranges. */
'use strict';

var TCG = 'https://api.tcgdex.net/v2/en';
var SPRITE = function (id) { return 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/' + id + '.png'; };
var LS_STATE = 'pokedex-tracker-v1';   // key kept from v1 on purpose: v2 migrates the stored state in place
var LS_CACHE = 'pokedex-tracker-cards-v1';
var LS_THEME = 'pokedex-tracker-theme';
var CARD_CACHE_TTL = 24 * 3600 * 1000;
var CARD_CACHE_MAX = 600;
var APP_VERSION = 9;

var SPECIES = [];
var NEEDS_REVIEW = [];
var state = null;               // { version: 2, entries: [...] }
var currentView = { kind: 'home' };
var filter = 'all';             // all | owned | need
var query = '';
var cardIdUseCount = {};        // "pokemon|card_id" -> entries sharing that card image

/* ---------- finishes ---------- */
var FINISH_LABELS = {
  'normal': 'Normal',
  'holofoil': 'Holofoil',
  'reverse-holofoil': 'Reverse holo',
  '1st-edition-holofoil': '1st edition holo',
  'unlimited-holofoil': 'Unlimited holo',
  '1st-edition': '1st edition',
  'unlimited': 'Unlimited',
  'pokeball-pattern': 'Poké Ball pattern',
  'masterball-pattern': 'Master Ball pattern',
  'cardmarket': 'Cardmarket avg',
  'cardmarket-holo': 'Cardmarket holo avg',
  'cosmos-holo': 'Cosmos holo',
  'quickball-pattern': 'Quick Ball pattern',
  'loveball-pattern': 'Love Ball pattern',
  '30th-anniversary': '30th Anniversary',
  'trick-or-trade-2024': 'Trick or Trade 2024'
};
var FINISH_ORDER = ['normal', 'holofoil', 'reverse-holofoil', '1st-edition-holofoil',
  'unlimited-holofoil', 'pokeball-pattern', 'masterball-pattern',
  'cosmos-holo', 'quickball-pattern', 'loveball-pattern',
  '1st-edition', 'unlimited', 'cardmarket', 'cardmarket-holo',
  '30th-anniversary', 'trick-or-trade-2024'];
/* Short badge codes for the finish pill on a card tile (Dex shows "N
   Normal", "R⁺ Reverse Holo", …). */
var FINISH_BADGE = {
  'normal': 'N', 'holofoil': 'H', 'reverse-holofoil': 'R⁺',
  '1st-edition-holofoil': '1H', 'unlimited-holofoil': 'UH',
  'pokeball-pattern': 'PB', 'masterball-pattern': 'MB',
  'cosmos-holo': 'CH', 'quickball-pattern': 'QB', 'loveball-pattern': 'LB',
  '1st-edition': '1', 'unlimited': 'U',
  'cardmarket': 'CM', 'cardmarket-holo': 'CMH',
  '30th-anniversary': '30', 'trick-or-trade-2024': 'TT'
};
function finishBadgeCode(k) {
  if (FINISH_BADGE[k]) return FINISH_BADGE[k];
  return String(k).charAt(0).toUpperCase();
}
function finishLabel(k) {
  if (FINISH_LABELS[k]) return FINISH_LABELS[k];
  return String(k).replace(/-/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
}
/* v8: no holo pattern overlays (removed Dec 7, 2026 — Joseph: drop the
   fake pattern). Every card shows its real TCGdex image; the finish is
   a text badge/label only. */
/* v9: real holo masks (Malie / poke-holo). The index in
   data/holo-masks.json (generated from data/holo-patterns.json, the full
   audit-backed index) maps card_id -> finish -> the REAL per-card foil
   mask for that card and finish. A finish with no entry has no real mask
   and renders badge-only — never a generic pattern. Malie masks are
   luminance masks (mask-mode: luminance); poke-holo masks are alpha
   masks (mask-mode: alpha). For poke-holo the paired foil webp is the
   real per-card foil texture; for Malie there is no per-card texture, so
   a subtle sheen gradient (chosen by foil type) is clipped by the real
   mask. See holo-pattern-audit.md for coverage and the audit. */
var HOLO_MASKS = {};   // card_id -> { finish: { s, t, m, u, f? } } (data/holo-masks.json)
function holoMaskFor(cardId, finishKey) {
  if (!cardId || !finishKey) return null;
  var byFin = HOLO_MASKS[cardId];
  if (!byFin) return null;
  return byFin[finishKey] || null;
}
function holoSheenClass(foilType) {
  if (foilType === 'FLAT_SILVER' || foilType === 'CRACKED_ICE') return 'holo-sheen-silver';
  if (foilType === 'ULTRA_GOLD_RAINBOW') return 'holo-sheen-gold';
  return 'holo-sheen-rainbow';
}
function holoMaskHtml(cardId, finishKey) {
  var m = holoMaskFor(cardId, finishKey);
  if (!m || !m.u) return '';
  var mode = (m.s === 'poke-holo') ? 'alpha' : 'luminance';
  var cls = 'holo-mask';
  var style = 'mask-image:url(' + m.u + ');-webkit-mask-image:url(' + m.u + ');' +
    'mask-mode:' + mode + ';-webkit-mask-mode:' + mode + ';';
  if (m.s === 'poke-holo' && m.f) {
    style += 'background-image:url(' + m.f + ');';
  } else {
    cls += ' ' + holoSheenClass(m.t);
  }
  return '<div class="' + cls + '" style="' + esc(style) + '" aria-hidden="true"></div>';
}
function setTileHoloMask(wrapEl, cardId, finishKey) {
  if (!wrapEl) return;
  var old = wrapEl.querySelector('.holo-mask');
  if (old) old.remove();
  var html = holoMaskHtml(cardId, finishKey);
  if (!html) return;
  var tmp = document.createElement('div');
  tmp.innerHTML = html;
  var node = tmp.firstChild;
  if (node) wrapEl.appendChild(node);
}
/* Every finish TCGdex lists for a card, with its own price AND its full
   price range. TCGplayer keys are the finishes (USD market price);
   Cardmarket gives avg (normal) and avg-holo (holo) in EUR. Each finish
   object carries the same shape so the card detail can show several
   price options per source:
     { key, label, usd, eur, low, mid, high, cmLow, cmTrend }
   - low/mid/high: TCGplayer lowPrice/midPrice/highPrice (USD) for that
     finish, null when TCGdex has none.
   - cmLow/cmTrend: Cardmarket low/trend (EUR) for the Cardmarket
     finishes, null for TCGplayer finishes.
   Cards with no TCGplayer finishes but a Cardmarket avg get a Cardmarket
   finish instead. A finish with no market price falls back to mid, then
   low price, so it is still listed with a price instead of being hidden;
   and a finish the card actually has (its `variants` object: normal /
   holo / reverse / firstEdition) is listed even when TCGdex has no price
   for it at all, with no price shown — so reverse holo is never
   silently missing. */
function mkFinish(key, usd, eur, low, mid, high, cmLow, cmTrend) {
  return {
    key: key, label: finishLabel(key),
    usd: usd == null ? null : usd,
    eur: eur == null ? null : eur,
    low: low == null ? null : low,
    mid: mid == null ? null : mid,
    high: high == null ? null : high,
    cmLow: cmLow == null ? null : cmLow,
    cmTrend: cmTrend == null ? null : cmTrend
  };
}
function finishesFromDetail(d) {
  var p = (d && d.pricing) || {};
  var tcp = p.tcgplayer || {};
  var cm = p.cardmarket || {};
  var list = [];
  Object.keys(tcp).forEach(function (k) {
    var v = tcp[k];
    if (v && typeof v === 'object') {
      var price = v.marketPrice != null ? v.marketPrice
        : v.midPrice != null ? v.midPrice
        : v.lowPrice != null ? v.lowPrice : null;
      if (price == null) return;
      var eur = null;
      if (k === 'normal' && cm.avg != null) eur = cm.avg;
      if (k === 'holofoil' && cm['avg-holo'] != null) eur = cm['avg-holo'];
      list.push(mkFinish(k, price, eur, v.lowPrice, v.midPrice, v.highPrice, null, null));
    }
  });
  // Finishes the card has but TCGdex prices none of: list them price-less
  // so they still show (and can be collected) instead of vanishing.
  var variants = (d && d.variants) || {};
  var variantKeys = [];
  if (variants.normal) variantKeys.push('normal');
  if (variants.holo) variantKeys.push('holofoil');
  if (variants.reverse) variantKeys.push('reverse-holofoil');
  variantKeys.forEach(function (k) {
    if (list.some(function (f) { return f.key === k; })) return;
    var eur = null;
    if (k === 'normal' && cm.avg != null) eur = cm.avg;
    if (k === 'holofoil' && cm['avg-holo'] != null) eur = cm['avg-holo'];
    list.push(mkFinish(k, null, eur, null, null, null, null, null));
  });
  if (!list.length && (cm.avg != null || cm['avg-holo'] != null)) {
    if (cm.avg != null) list.push(mkFinish('cardmarket', null, cm.avg, null, null, null, cm.low, cm.trend));
    if (cm['avg-holo'] != null) list.push(mkFinish('cardmarket-holo', null, cm['avg-holo'], null, null, null, cm['low-holo'], cm['trend-holo']));
  }
  list.sort(function (a, b) {
    var ia = FINISH_ORDER.indexOf(a.key), ib = FINISH_ORDER.indexOf(b.key);
    if (ia === -1) ia = 99;
    if (ib === -1) ib = 99;
    return ia - ib || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  });
  var usd = null;
  list.forEach(function (f) { if (usd == null && f.usd != null) usd = f.usd; });
  var eur = cm.avg != null ? cm.avg : null;
  var eurHolo = cm['avg-holo'] != null ? cm['avg-holo'] : null;
  var source = 'none';
  if (list.some(function (f) { return f.usd != null; })) source = 'tcgplayer';
  else if (eur != null || eurHolo != null) source = 'cardmarket';
  return { list: list, usd: usd, eur: eur, eurHolo: eurHolo, source: source };
}
function priceFromDetail(d) { return finishesFromDetail(d); }
function primaryFinishKey(e) {
  if (e && e.finishes && e.finishes.length) return e.finishes[0];
  return null;
}

/* ---------- helpers ---------- */
function $(sel) { return document.querySelector(sel); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmtUSD(n) { return n == null ? '—' : '$' + Number(n).toFixed(2); }
function fmtEUR(n) { return n == null ? '' : ' · €' + Number(n).toFixed(2); }
function toast(msg) {
  var t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(function () { t.classList.add('hidden'); }, 2600);
}
function loadJson(url) {
  return fetch(url).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
    return r.json();
  });
}
function fetchJsonRetry(url, tries) {
  tries = tries || 3;
  function attempt(n) {
    return fetch(url).then(function (r) {
      if (!r.ok) {
        if ((r.status === 429 || r.status >= 500) && n < tries) {
          return new Promise(function (res) { setTimeout(res, 800 * n); }).then(function () { return attempt(n + 1); });
        }
        throw new Error('HTTP ' + r.status);
      }
      return r.json();
    }).catch(function (err) {
      if (n < tries && (!err.message || err.message.indexOf('HTTP') !== 0)) {
        return new Promise(function (res) { setTimeout(res, 800 * n); }).then(function () { return attempt(n + 1); });
      }
      throw err;
    });
  }
  return attempt(1);
}

/* ---------- state ---------- */
function saveState() {
  try { localStorage.setItem(LS_STATE, JSON.stringify(state)); } catch (e) { /* storage full */ }
}
function normalizeEntry(e) {
  if (!e.prices || typeof e.prices !== 'object') e.prices = {};
  if (!Array.isArray(e.finishes)) e.finishes = [];
  if (!e.finishes_owned || typeof e.finishes_owned !== 'object') e.finishes_owned = {};
  if (e.price_usd === undefined) e.price_usd = null;
  if (e.price_eur === undefined) e.price_eur = null;
  if (e.price_eur_holo === undefined) e.price_eur_holo = null;
  if (!e.price_source) e.price_source = (e.price_usd != null || e.price_eur != null) ? 'tcgplayer' : 'none';
  if (e.price_note === undefined) e.price_note = null;
  if (e.form_sprite_url === undefined) e.form_sprite_url = null;
  return e;
}
/* Merge the fresh sheet import with Joseph's stored toggles: the import is
   the source of truth for cards/prices/images, localStorage for owned. */
function loadState(collection) {
  var fresh = [];
  Object.keys(collection.tabs).forEach(function (tab) {
    collection.tabs[tab].entries.forEach(function (e) { fresh.push(normalizeEntry(e)); });
  });
  var raw = null;
  try { raw = localStorage.getItem(LS_STATE); } catch (e) {}
  if (!raw) {
    state = { version: APP_VERSION, seededAt: new Date().toISOString(), entries: fresh };
    saveState();
    return;
  }
  var stored = null;
  try { stored = JSON.parse(raw); } catch (e) {}
  if (!stored || !Array.isArray(stored.entries)) {
    state = { version: APP_VERSION, seededAt: new Date().toISOString(), entries: fresh };
    saveState();
    return;
  }
  var byId = {};
  stored.entries.forEach(function (e) { byId[e.id] = e; });
  // Content index (tab | pokemon | variant) -> stored entry. Older stored
  // states can carry duplicate ids (the hidden Regional tab's three
  // interleaved lists shared row numbers), and v2 renamed the duplicates to
  // stay unique — so an id match alone can point at the wrong stored entry.
  // When the id-matched entry is for a different pokemon, fall back to the
  // content match so Joseph's toggles land on the right card.
  var byContent = {};
  stored.entries.forEach(function (e) {
    var k = (e.tab || '') + '|' + (e.pokemon || '') + '|' + (e.variant || '');
    if (!byContent[k]) byContent[k] = e;
  });
  var freshIds = {};
  fresh.forEach(function (e) { freshIds[e.id] = true; });
  /* v6 Dex import: Dex is the source of truth for what Joseph owns. The
     normal merge lets localStorage win for owned, which would hide the
     import on his phone (his stored toggles predate it). So when the stored
     state predates the Dex import version AND the fresh import carries a
     dex_import marker, re-seed owned state from the fresh import — but
     ONLY for entries the import synced (dex_synced: true). Entries Dex
     does not cover keep Joseph's stored toggles, and cards he added in the
     app (stored entries not in fresh) are appended below, untouched. The
     re-seed runs only while the stored state predates the import version
     (stored.version < dex_import.version), so a later app version does
     NOT re-run it and revert toggles he made after the import. */
  var dexReseed = !!(collection.dex_import && collection.dex_import.version &&
    stored.version < collection.dex_import.version);
  /* Snapshot the fresh owned state BEFORE the merge below mutates `fresh`
     in place (its map callback overwrites e.owned / e.finishes_owned from
     stored). The v7 registration fix needs the ORIGINAL fresh owned state. */
  var freshOwned = {};
  fresh.forEach(function (e) {
    if (e.owned) freshOwned[e.id] = Object.assign({}, e.finishes_owned || {});
  });
  var merged = fresh.map(function (e) {
    var s = byId[e.id];
    if (s && s.pokemon && e.pokemon && s.pokemon !== e.pokemon) s = null;
    if (!s) s = byContent[(e.tab || '') + '|' + (e.pokemon || '') + '|' + (e.variant || '')];
    if (!s) s = byId[e.id];
    if (!s) return e;
    if (dexReseed && e.dex_synced) {
      /* Fresh (Dex) owned state wins for this entry. */
      if (!e.owned) e.finishes_owned = {};
      if (e.owned && e.finishes && e.finishes.length && !Object.keys(e.finishes_owned).length) {
        e.finishes_owned = {};
        e.finishes_owned[e.finishes[0]] = true;
      }
      return e;
    }
    e.owned = !!s.owned;
    if (s.finishes_owned && typeof s.finishes_owned === 'object') e.finishes_owned = s.finishes_owned;
    else e.finishes_owned = {};
    if (!e.owned) e.finishes_owned = {};
    if (e.owned && e.finishes && e.finishes.length && !Object.keys(e.finishes_owned).length) {
      e.finishes_owned = {};
      e.finishes_owned[e.finishes[0]] = true;
    }
    return e;
  });
  stored.entries.forEach(function (s) {
    if (!freshIds[s.id]) merged.push(normalizeEntry(s)); // cards he added in the app
  });
  /* v7 registration fix: the v6 Dex import put owned cards in TCG Cards
     without marking the Alphabet base entry, so Noctowl and Rockruff
     showed as need even though he owns both. The shipped data now has
     their Alphabet entries owned, but a stored state predating v7 still
     has them as need — and the normal merge lets stored owned win. So on
     a version change, upgrade the Alphabet entries listed in
     collection.registration_fix to the fresh owned state. Only upgrades
     (need -> owned), never downgrades, so no stored toggle is ever lost. */
  if (collection.registration_fix && collection.registration_fix.fixed &&
      stored.version !== APP_VERSION) {
    var mergedById = {};
    merged.forEach(function (e) { mergedById[e.id] = e; });
    collection.registration_fix.fixed.forEach(function (id) {
      var m = mergedById[id];
      var fo = freshOwned[id];
      if (m && fo && !m.owned) {
        m.owned = true;
        m.finishes_owned = Object.assign({}, fo);
        if (!Object.keys(m.finishes_owned).length) {
          var f = null;
          fresh.forEach(function (e) { if (e.id === id) f = e; });
          if (f && f.finishes && f.finishes.length) {
            m.finishes_owned = {};
            m.finishes_owned[f.finishes[0]] = true;
          }
        }
      }
    });
  }
  state = { version: APP_VERSION, mergedAt: new Date().toISOString(), entries: merged };
  saveState();
}
function computeCardSharing() {
  var counts = {};
  state.entries.forEach(function (e) {
    if (!e.card_id || !e.pokemon) return;
    var k = e.pokemon + '|' + e.card_id;
    counts[k] = (counts[k] || 0) + 1;
  });
  cardIdUseCount = counts;
}
function entryById(id) {
  for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === id) return state.entries[i];
  return null;
}
function entriesByTab(tab) {
  return state.entries.filter(function (e) { return e.tab === tab; });
}
function toggleEntry(id) {
  var e = entryById(id);
  if (!e) return;
  var key = primaryFinishKey(e);
  if (key) { toggleFinish(id, key); return; }
  e.owned = !e.owned; // no finishes on record (no pricing): plain toggle
  saveState();
  updateProgress();
  renderDrawer();
  render();
}
/* v5: refresh for the open species-detail card grid. Set by openDetail
   (the species modal) to a function that re-renders its grid + stats
   from state; cleared when that modal closes or is replaced by a variant
   detail. Card-finish toggles call it (via toggleFinish / addCardEntry)
   so a toggle inside the card modal updates the tile behind it at once,
   and the tile, the modal and the stepper always agree. Null when no
   species grid is open. */
var detailRefresh = null;
function toggleFinish(id, key) {
  var e = entryById(id);
  if (!e) return;
  e.finishes_owned = e.finishes_owned || {};
  if (e.finishes_owned[key]) delete e.finishes_owned[key];
  else e.finishes_owned[key] = true;
  e.owned = Object.keys(e.finishes_owned).length > 0;
  saveState();
  updateProgress();
  renderDrawer();
  render();
  if (detailRefresh) detailRefresh();
}

/* Alphabet base entry per dex (variant == null) -> owned map */
function alphabetBase() {
  var map = {};
  state.entries.forEach(function (e) {
    if (e.tab === 'Alphabet' && e.dex && !e.variant) map[e.dex] = e;
  });
  return map;
}
/* Registration derives from the WHOLE collection (v7 fix): a species is
   registered if ANY entry with that dex is owned, in any tab — not only
   the Alphabet base entry. (v6 put Dex-owned cards in TCG Cards without
   marking the Alphabet entry, so Noctowl and Rockruff showed as need
   even though he owns both.) */
function ownedDexSet() {
  var set = {};
  state.entries.forEach(function (e) {
    if (e.owned && e.dex >= 1 && e.dex <= 1025) set[e.dex] = true;
  });
  return set;
}
function speciesRegistered(dex) {
  return !!ownedDexSet()[dex];
}
function speciesOwnedCount() {
  return Object.keys(ownedDexSet()).length;
}
/* Collection value = sum of the market prices of the finishes actually owned. */
function collectionValue() {
  var usd = 0, eur = 0, pricedUsd = 0, pricedEur = 0;
  state.entries.forEach(function (e) {
    if (!e.owned) return;
    var fins = e.finishes_owned || {};
    var keys = Object.keys(fins).filter(function (k) { return fins[k]; });
    if (!keys.length && e.finishes && e.finishes.length) keys = [e.finishes[0]]; // legacy owned entry
    keys.forEach(function (k) {
      var p = (e.prices || {})[k];
      if (p != null) { usd += Number(p); pricedUsd++; }
      if (k === 'normal' && e.price_eur != null) { eur += Number(e.price_eur); pricedEur++; }
      if (k === 'holofoil' && e.price_eur_holo != null) { eur += Number(e.price_eur_holo); pricedEur++; }
      if (k === 'cardmarket' && e.price_eur != null) { eur += Number(e.price_eur); pricedEur++; }
      if (k === 'cardmarket-holo' && e.price_eur_holo != null) { eur += Number(e.price_eur_holo); pricedEur++; }
    });
  });
  return { usd: usd, eur: eur, pricedUsd: pricedUsd, pricedEur: pricedEur };
}

/* ---------- generations + home stats (Dex look) ---------- */
var GENERATIONS = [
  { name: 'Generation I', from: 1, to: 151 },
  { name: 'Generation II', from: 152, to: 251 },
  { name: 'Generation III', from: 252, to: 386 },
  { name: 'Generation IV', from: 387, to: 493 },
  { name: 'Generation V', from: 494, to: 649 },
  { name: 'Generation VI', from: 650, to: 721 },
  { name: 'Generation VII', from: 722, to: 809 },
  { name: 'Generation VIII', from: 810, to: 905 },
  { name: 'Generation IX', from: 906, to: 1025 }
];
function generationOf(id) {
  for (var i = 0; i < GENERATIONS.length; i++) {
    if (id >= GENERATIONS[i].from && id <= GENERATIONS[i].to) return GENERATIONS[i];
  }
  return GENERATIONS[GENERATIONS.length - 1];
}
/* Completed: a species with at least one owned card/variant entry.
   Mastered: a species where every entry for it (base + all variants) is
   owned — nothing left to find for that species. */
function completedCount() {
  var byDex = {};
  state.entries.forEach(function (e) {
    if (e.owned && e.dex && e.dex >= 1 && e.dex <= 1025) byDex[e.dex] = true;
  });
  return Object.keys(byDex).length;
}
function masteredCount() {
  var byDex = {};
  state.entries.forEach(function (e) {
    if (!e.dex || e.dex < 1 || e.dex > 1025) return;
    (byDex[e.dex] = byDex[e.dex] || []).push(e);
  });
  var n = 0;
  Object.keys(byDex).forEach(function (d) {
    var list = byDex[d];
    if (list.length && list.every(function (e) { return e.owned; })) n++;
  });
  return n;
}
/* SVG progress ring (Dex-style): pct 0..1, size in px. The ring is a
   background circle + a foreground arc; the % sits in the middle. */
function ringHtml(pct, size, label) {
  size = size || 96;
  var r = (size - 12) / 2, c = 2 * Math.PI * r;
  var p = Math.max(0, Math.min(1, pct));
  var dash = (c * p).toFixed(1) + ' ' + c.toFixed(1);
  return '<svg class="ring" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" aria-label="' + esc(label || '') + '">' +
    '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--ring-track)" stroke-width="9"/>' +
    '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--ring)" stroke-width="9" stroke-linecap="round" stroke-dasharray="' + dash + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>' +
    '<text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" class="ring-text">' + Math.round(p * 1000) / 10 + '%</text></svg>';
}

/* ---------- variant images ---------- */
/* The variant's own image: the variant card when it depicts that variant,
   else the variant form's sprite (PokeAPI), else the card image, else the
   base sprite only for lists where the entry IS the base Pokemon (park),
   else no image (placeholder). A card image shared by 2+ entries of the
   same Pokemon does not depict the variant (e.g. Aegislash Shield/Blade
   both use the same Aegislash card), so the form sprite wins there. */
function variantImage(e) {
  if (!e) return null;
  // Unown: the letter sprite IS the identifier (a card thumbnail hides the
  // letter), so the form sprite wins over the card image for Unown rows.
  if (e.pokemon === 'Unown' && e.form_sprite_url) return { src: e.form_sprite_url, kind: 'form' };
  var shared = e.card_id && e.pokemon && (cardIdUseCount[e.pokemon + '|' + e.card_id] || 0) > 1;
  if (e.form_sprite_url && (!e.image_url || shared)) return { src: e.form_sprite_url, kind: 'form' };
  if (e.image_url) return { src: e.image_url, kind: 'card' };
  if (e.form_sprite_url) return { src: e.form_sprite_url, kind: 'form' };
  if (e.dex && !e.variant && !e.region && !e.tcg_card) return { src: SPRITE(e.dex), kind: 'sprite' };
  return null;
}
function entryPriceHtml(e) {
  if (e.price_usd != null || e.price_eur != null) {
    return '<div class="trow-price">' + fmtUSD(e.price_usd) + '<span class="eur">' + fmtEUR(e.price_eur) + '</span></div>';
  }
  if (e.card_id) {
    var note = e.price_note === 'pocket' ? 'TCG Pocket — no market price' : 'No price data';
    return '<div class="trow-price no-price">' + note + '</div>';
  }
  return '';
}

/* ---------- progress + drawer ---------- */
/* The All/Owned/Need filter. It scopes to whatever view is showing — the
   Pokedex, a drawer tracker, or the Needs list — and never navigates away.
   Entering a view from the drawer resets it to All so the chips match the
   list shown. */
function setFilter(f) {
  filter = f;
  document.querySelectorAll('#filterRow .chip').forEach(function (c) {
    c.classList.toggle('active', c.getAttribute('data-filter') === f);
  });
}
/* Refresh the numbers on the Dex stats card (home) and the value card.
   Every write is guarded: the stats card only exists while the home view
   is showing, and updateProgress is also called from tracker views. */
function updateProgress() {
  var owned = 0, need = 0;
  state.entries.forEach(function (e) { if (e.owned) owned++; else need++; });
  var reg = speciesOwnedCount();
  var comp = completedCount();
  var mast = masteredCount();
  var v = collectionValue();
  var valUsd = '$' + Math.round(v.usd).toLocaleString();
  function setText(id, txt) { var el = $(id); if (el) el.textContent = txt; }
  function setHtml(id, html) { var el = $(id); if (el) el.innerHTML = html; }
  setText('#statRegNum', String(reg));
  setText('#statRegPct', (Math.round(reg / 1025 * 1000) / 10) + '%');
  setText('#statCompleted', 'Completed  ' + comp + ' of 1,025');
  setText('#statMastered', 'Mastered  ' + mast + ' of 1,025');
  setText('#statValueNum', valUsd);
  setText('#statValueSub', v.pricedUsd + ' owned finishes priced · ' + need + ' cards to find');
  setText('#statNeedsNum', String(need));
  setHtml('#statRingWrap', ringHtml(reg / 1025, 96, 'Registered ' + reg + ' of 1025'));
  var cb = $('#statCompletedFill');
  if (cb) cb.style.width = (comp / 1025 * 100) + '%';
  var mb = $('#statMasteredFill');
  if (mb) mb.style.width = (mast / 1025 * 100) + '%';
}

var TRACKERS = [
  { key: 'regional-forms', label: 'Regional Forms', tab: 'Regional Forms' },
  { key: 'other-formes', label: 'Other Formes', tab: 'Other Formes' },
  { key: 'mega', label: 'Mega', tab: 'Mega' },
  { key: 'gmax', label: 'Gigantamax', tab: 'Gigantamax' },
  { key: 'radiant-shiny', label: 'Radiant / Shiny', tab: 'Radiant Shiny' },
  { key: 'dark', label: 'Dark', tab: 'Dark' },
  { key: 'fossil', label: 'Fossil', tab: 'fossil' },
  { key: 'crystal', label: 'Crystal', tab: 'crystal' },
  { key: 'xy', label: 'XY Evolutions', tab: 'xy evolutions' },
  { key: 'unown', label: 'Unown', tab: '__unown__' },
  { key: 'park', label: 'Park', tab: 'park' },
  { key: 'connect', label: 'Connect', tab: 'connect' },
  { key: 'tcg-cards', label: 'TCG Cards', tab: 'TCG Cards' }
];

function trackerEntries(key) {
  var t = null;
  TRACKERS.forEach(function (x) { if (x.key === key) t = x; });
  if (!t) return [];
  if (t.tab === '__unown__') {
    // The 28 Unown letter forms (A–Z, !, ?). The base Unown (dex 201, no
    // variant) is already in the main grid, so it is excluded here.
    return state.entries.filter(function (e) { return e.tab === 'Alphabet' && e.pokemon === 'Unown' && e.variant; });
  }
  return entriesByTab(t.tab);
}
function trackerCount(key) {
  var list = trackerEntries(key);
  var owned = list.filter(function (e) { return e.owned; }).length;
  return owned + '/' + list.length;
}

function renderDrawer() {
  var nav = $('#drawerNav');
  var html = '';
  html += '<div class="nav-sec">Browse</div>';
  html += navItem('home', '◉ Pokédex (1025)', speciesOwnedCount() + '/1025');
  html += navItem('needs', '◎ Needs list', state.entries.filter(function (e) { return !e.owned; }).length + ' to find');
  html += navItem('scan', '📷 Scan a card', '');
  html += '<div class="nav-sec">Variant trackers</div>';
  TRACKERS.forEach(function (t) {
    if (t.key === 'tcg-cards' && trackerEntries('tcg-cards').length === 0) return; // only show once used
    html += navItem('tracker:' + t.key, '▸ ' + t.label, trackerCount(t.key));
  });
  html += '<div class="nav-sec">Data</div>';
  html += navItem('review', '⚠ Review needed', NEEDS_REVIEW.length + ' items');
  nav.innerHTML = html;
  function navItem(view, label, count) {
    var active = (currentView.kind === 'home' && view === 'home') ||
      (currentView.kind === 'needs' && view === 'needs') ||
      (currentView.kind === 'tracker' && view === 'tracker:' + currentView.key) ||
      (currentView.kind === 'review' && view === 'review');
    return '<button class="nav-item' + (active ? ' active' : '') + '" data-view="' + esc(view) + '">' +
      '<span>' + esc(label) + '</span><span class="count">' + esc(count) + '</span></button>';
  }
  nav.querySelectorAll('.nav-item').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var v = btn.getAttribute('data-view');
      closeDrawer();
      if (v === 'scan') { openScanner(); return; }
      setFilter('all');
      if (v === 'home') currentView = { kind: 'home' };
      else if (v === 'needs') currentView = { kind: 'needs' };
      else if (v === 'review') currentView = { kind: 'review' };
      else if (v.indexOf('tracker:') === 0) currentView = { kind: 'tracker', key: v.slice(8) };
      render();
      window.scrollTo(0, 0);
    });
  });
}

/* ---------- views ---------- */
function render() {
  var view = $('#view');
  if (!state) { view.innerHTML = '<p class="loading">Loading…</p>'; return; }
  if (currentView.kind === 'home') renderHome(view);
  else if (currentView.kind === 'tracker') renderTracker(view, currentView.key);
  else if (currentView.kind === 'needs') renderNeeds(view);
  else if (currentView.kind === 'cardsearch') renderCardSearch(view, currentView.q);
  else if (currentView.kind === 'review') renderReview(view);
  else if (currentView.kind === 'dashboard') renderDashboard(view);
  else if (currentView.kind === 'expansions') renderExpansions(view);
  updateCardSearchRow();
  setBottomNav();
}

/* Bottom nav (Dex): Dashboard, Pokédex, Expansions, Folders, Search.
   Pokédex = home; Expansions = the variant trackers; Folders = Needs
   list; Search focuses the search box; Dashboard = overview. */
function setBottomNav() {
  var map = { home: 'pokedex', tracker: 'expansions', needs: 'folders', dashboard: 'dashboard', expansions: 'expansions', review: 'folders', cardsearch: 'search' };
  var active = map[currentView.kind] || 'pokedex';
  document.querySelectorAll('#bottomNav .bnav-btn').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-nav') === active);
  });
}
function goNav(key) {
  setFilter('all');
  if (key === 'pokedex') currentView = { kind: 'home' };
  else if (key === 'dashboard') currentView = { kind: 'dashboard' };
  else if (key === 'expansions') currentView = { kind: 'expansions' };
  else if (key === 'folders') currentView = { kind: 'needs' };
  else if (key === 'search') {
    currentView = { kind: 'home' };
    render();
    var si = $('#search');
    if (si) { si.focus(); si.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    window.scrollTo(0, 0);
    return;
  }
  render();
  window.scrollTo(0, 0);
}
function renderDashboard(view) {
  var reg = speciesOwnedCount();
  var comp = completedCount();
  var mast = masteredCount();
  var v = collectionValue();
  var need = state.entries.filter(function (e) { return !e.owned; }).length;
  var html = '<h2 class="view-title">Dashboard</h2>' +
    '<p class="view-sub">Your collection at a glance.</p>' +
    '<div class="dash-grid">' +
    '<div class="dash-card"><div class="dash-num">' + reg + ' / 1,025</div><div class="dash-label">Pokémon registered</div>' +
    '<div class="dash-bar"><div class="dash-fill" style="width:' + (reg / 1025 * 100) + '%"></div></div></div>' +
    '<div class="dash-card"><div class="dash-num">' + comp + ' / 1,025</div><div class="dash-label">Completed — at least one card owned</div>' +
    '<div class="dash-bar"><div class="dash-fill" style="width:' + (comp / 1025 * 100) + '%"></div></div></div>' +
    '<div class="dash-card"><div class="dash-num">' + mast + ' / 1,025</div><div class="dash-label">Mastered — nothing left for that species</div>' +
    '<div class="dash-bar"><div class="dash-fill" style="width:' + (mast / 1025 * 100) + '%"></div></div></div>' +
    '<div class="dash-card"><div class="dash-num">$' + Math.round(v.usd).toLocaleString() + '</div><div class="dash-label">Collection value · ' + v.pricedUsd + ' owned finishes priced</div></div>' +
    '<div class="dash-card"><div class="dash-num">' + need + '</div><div class="dash-label">Cards still to find</div></div>' +
    '<div class="dash-card"><div class="dash-num">' + NEEDS_REVIEW.length + '</div><div class="dash-label">Rows needing review</div></div>' +
    '</div>' +
    '<div class="dash-actions">' +
    '<button class="dash-btn" id="dashScan">📷 Scan a card</button>' +
    '<button class="dash-btn" id="dashNeeds">◎ View needs list</button>' +
    '<button class="dash-btn" id="dashReview">⚠ Review needed</button>' +
    '</div>';
  view.innerHTML = html;
  $('#resultCount').textContent = '';
  var s = $('#dashScan'); if (s) s.addEventListener('click', openScanner);
  var n = $('#dashNeeds'); if (n) n.addEventListener('click', function () { goNav('folders'); });
  var r = $('#dashReview'); if (r) r.addEventListener('click', function () { currentView = { kind: 'review' }; render(); window.scrollTo(0, 0); });
}
function renderExpansions(view) {
  var html = '<h2 class="view-title">Expansions</h2>' +
    '<p class="view-sub">Variant trackers — tap one to open it.</p><div class="row-list">';
  TRACKERS.forEach(function (t) {
    if (t.key === 'tcg-cards' && trackerEntries('tcg-cards').length === 0) return;
    html += '<div class="trow exp-row" data-tracker="' + esc(t.key) + '">' +
      '<div class="trow-info"><div class="trow-name">' + esc(t.label) + '</div>' +
      '<div class="trow-sub">' + esc(trackerCount(t.key)) + ' owned</div></div>' +
      '<span class="exp-arrow">›</span></div>';
  });
  html += '</div>';
  view.innerHTML = html;
  $('#resultCount').textContent = '';
  view.querySelectorAll('.exp-row').forEach(function (row) {
    row.addEventListener('click', function () {
      setFilter('all');
      currentView = { kind: 'tracker', key: row.getAttribute('data-tracker') };
      render();
      window.scrollTo(0, 0);
    });
  });
}

function updateCardSearchRow() {
  var row = $('#cardSearchRow'), btn = $('#cardSearchBtn');
  var q = query.trim();
  if (q.length >= 2 && currentView.kind === 'home') {
    row.classList.remove('hidden');
    btn.textContent = 'Search TCG cards for "' + q + '" →';
  } else {
    row.classList.add('hidden');
  }
}

function filteredSpecies() {
  var q = query.trim().toLowerCase();
  var ownedDex = ownedDexSet();
  return SPECIES.filter(function (s) {
    var owned = !!ownedDex[s.id];
    if (filter === 'owned' && !owned) return false;
    if (filter === 'need' && owned) return false;
    if (!q) return true;
    if (String(s.id) === q) return true;
    if (s.display.toLowerCase().indexOf(q) !== -1) return true;
    if (s.name.toLowerCase().indexOf(q) !== -1) return true;
    return s.types.some(function (t) { return t.indexOf(q) !== -1; });
  });
}

/* Dex-style home: a stats card carousel (Registered + ring, then
   collection value), carousel dots + View All, then the Pokedex split
   into Generation sections. Each species card sits on a soft tint of
   its primary type, with the dex number top-right and the name below —
   no type badges on the grid (the tint is the type). The owned dot
   stays top-left so owned vs need is still visible at a glance. */
function renderHome(view) {
  var list = filteredSpecies();
  var ownedDex = ownedDexSet();
  var reg = speciesOwnedCount();
  var comp = completedCount();
  var mast = masteredCount();
  var v = collectionValue();
  var need = state.entries.filter(function (e) { return !e.owned; }).length;
  var html = '<div class="stat-carousel" id="statCarousel">' +
    '<div class="stat-card">' +
      '<div class="stat-card-top">' +
        '<div class="stat-reg"><div class="stat-reg-num" id="statRegNum">' + reg + '</div>' +
        '<div class="stat-reg-of"><span class="stat-reg-label">Registered</span> of 1,025<br><span class="stat-reg-sub">Pokémon</span></div></div>' +
        '<div class="stat-ring" id="statRingWrap">' + ringHtml(reg / 1025, 96, 'Registered ' + reg + ' of 1025') + '</div>' +
      '</div>' +
      '<div class="stat-bar-row"><span class="stat-bar-label" id="statCompleted">Completed&nbsp;&nbsp;' + comp + ' of 1,025</span>' +
      '<div class="stat-bar"><div class="stat-bar-fill" id="statCompletedFill" style="width:' + (comp / 1025 * 100) + '%"></div></div></div>' +
      '<div class="stat-bar-row"><span class="stat-bar-label" id="statMastered">Mastered&nbsp;&nbsp;' + mast + ' of 1,025</span>' +
      '<div class="stat-bar"><div class="stat-bar-fill" id="statMasteredFill" style="width:' + (mast / 1025 * 100) + '%"></div></div></div>' +
    '</div>' +
    '<div class="stat-card">' +
      '<div class="stat-card-top">' +
        '<div class="stat-reg"><div class="stat-reg-num" id="statValueNum">$' + Math.round(v.usd).toLocaleString() + '</div>' +
        '<div class="stat-reg-of"><span class="stat-reg-label">Collection value</span><br><span class="stat-reg-sub">TCGplayer market</span></div></div>' +
        '<div class="stat-ring stat-ring-value">$</div>' +
      '</div>' +
      '<div class="stat-bar-row"><span class="stat-bar-label" id="statValueSub">' + v.pricedUsd + ' owned finishes priced · <span id="statNeedsNum">' + need + '</span> cards to find</span></div>' +
      '<div class="stat-bar-row"><button class="view-all-btn" id="viewNeedsBtn">View needs ›</button></div>' +
    '</div>' +
  '</div>' +
  '<div class="carousel-row"><div class="carousel-dots" id="statDots"><span class="cdot active"></span><span class="cdot"></span></div>' +
  '<button class="view-all-btn" id="viewAllBtn">View All ›</button></div>';
  if (!list.length) {
    html += '<p class="empty-note">No Pokémon match that search.</p>';
  } else {
    GENERATIONS.forEach(function (g) {
      var inGen = list.filter(function (s) { return s.id >= g.from && s.id <= g.to; });
      if (!inGen.length) return;
      html += '<h2 class="gen-title">' + g.name + '</h2><div class="grid">';
      inGen.forEach(function (s) {
        var owned = !!ownedDex[s.id];
        var tint = s.types && s.types[0] ? s.types[0] : 'normal';
        html += '<div class="species-card tint-' + tint + (owned ? ' owned' : '') + '" data-dex="' + s.id + '" role="button" tabindex="0">' +
          '<span class="species-dex-num">#' + String(s.id).padStart(4, '0') + '</span>' +
          (owned ? '<span class="species-owned-check">✓</span>' : '') +
          '<img src="' + SPRITE(s.id) + '" alt="' + esc(s.display) + '" loading="lazy">' +
          '<div class="species-name">' + esc(s.display) + '</div></div>';
      });
      html += '</div>';
    });
  }
  view.innerHTML = html;
  $('#resultCount').textContent = list.length + ' shown';
  var car = $('#statCarousel');
  if (car && car.addEventListener) {
    car.addEventListener('scroll', function () {
      var dots = document.querySelectorAll('#statDots .cdot');
      var idx = car.scrollLeft > (car.scrollWidth - car.clientWidth) / 2 ? 1 : 0;
      dots.forEach(function (d, i) { d.classList.toggle('active', i === idx); });
    });
  }
  var va = $('#viewAllBtn');
  if (va) va.addEventListener('click', function () {
    query = '';
    var si = $('#search');
    if (si) si.value = '';
    setFilter('all');
    render();
    var g0 = document.querySelector('.gen-title');
    if (g0 && g0.scrollIntoView) g0.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  var vn = $('#viewNeedsBtn');
  if (vn) vn.addEventListener('click', function () {
    setFilter('all');
    currentView = { kind: 'needs' };
    render();
    window.scrollTo(0, 0);
  });
  view.querySelectorAll('.species-card').forEach(function (el) {
    var open = function () { openDetail(Number(el.getAttribute('data-dex'))); };
    el.addEventListener('click', open);
    el.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') open(); });
  });
}

function trackerRowHtml(e) {
  var img = variantImage(e);
  var imgHtml = img
    ? '<img class="thumb" src="' + esc(img.src) + '" alt="" loading="lazy" onerror="this.remove()">'
    : '<div class="thumb-ph">◉</div>';
  var sub = [];
  if (e.variant) sub.push(esc(e.variant));
  if (e.region) sub.push(esc(e.region) + ' form');
  if (e.dex) sub.push('#' + String(e.dex).padStart(4, '0'));
  return '<div class="trow' + (e.owned ? ' owned' : '') + '" data-entry="' + esc(e.id) + '">' + imgHtml +
    '<div class="trow-info"><div class="trow-name">' + esc(e.pokemon || '?') + '</div>' +
    (sub.length ? '<div class="trow-sub">' + sub.join(' · ') + '</div>' : '') +
    (e.tcg_card ? '<div class="trow-card">' + esc(e.tcg_card) + '</div>' : '') +
    entryPriceHtml(e) + '</div>' +
    '<button class="toggle-btn ' + (e.owned ? 'owned' : 'need') + '" data-entry="' + esc(e.id) + '">' +
    (e.owned ? '✓ Owned' : 'Need') + '</button></div>';
}
function bindToggles(view) {
  view.querySelectorAll('[data-entry]').forEach(function (btn) {
    if (btn.tagName !== 'BUTTON') return;
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggleEntry(btn.getAttribute('data-entry'));
    });
  });
}
/* Tap a row to see that variant's cards (or the species, for base entries). */
function bindRowClicks(view) {
  view.querySelectorAll('.trow[data-entry]').forEach(function (row) {
    row.addEventListener('click', function () {
      var e = entryById(row.getAttribute('data-entry'));
      if (!e) return;
      if (!e.variant && !e.region && !e.tcg_card && e.dex) { openDetail(e.dex); return; }
      openVariantDetail(e.id);
    });
  });
}

function applyFilter(list) {
  if (filter === 'owned') return list.filter(function (e) { return e.owned; });
  if (filter === 'need') return list.filter(function (e) { return !e.owned; });
  return list;
}

function renderTracker(view, key) {
  var t = null;
  TRACKERS.forEach(function (x) { if (x.key === key) t = x; });
  if (!t) { renderHome(view); return; }
  var full = trackerEntries(key);
  var list = applyFilter(full);
  var owned = full.filter(function (e) { return e.owned; }).length;
  var html = '<h2 class="view-title">' + esc(t.label) + '</h2>' +
    '<p class="view-sub">' + owned + ' of ' + full.length + ' owned' +
    (filter !== 'all' ? ' · showing ' + (filter === 'owned' ? 'owned' : 'need') + ' only (' + list.length + ')' : '') +
    '. Tap a row to see that variant’s cards.</p>';
  if (!list.length) {
    html += '<p class="empty-note">' + (full.length ? 'Nothing here matches the ' + filter + ' filter — tap All to see the whole list.' : 'No entries in this tracker yet.') + '</p>';
  } else {
    html += '<div class="row-list">' + list.map(trackerRowHtml).join('') + '</div>';
  }
  view.innerHTML = html;
  $('#resultCount').textContent = list.length + ' of ' + full.length + ' entries';
  bindToggles(view);
  bindRowClicks(view);
}

function renderNeeds(view) {
  var all = state.entries.filter(function (e) { return !e.owned; });
  var list = applyFilter(all);
  // cheapest first; unpriced last
  list.sort(function (a, b) {
    var pa = a.price_usd == null ? (a.price_eur == null ? Infinity : a.price_eur * 1.1) : a.price_usd;
    var pb = b.price_usd == null ? (b.price_eur == null ? Infinity : b.price_eur * 1.1) : b.price_usd;
    return pa - pb;
  });
  var html = '<h2 class="view-title">Needs list</h2>' +
    '<p class="view-sub">' + list.length + ' cards to find, cheapest first. Prices are TCGplayer market (USD) or Cardmarket (EUR).</p>';
  if (!list.length) {
    html += '<p class="empty-note">' + (filter === 'owned' ? 'The Needs list only shows cards you still need — tap All to see everything.' : 'Nothing left to find — collection complete!') + '</p>';
  } else {
    html += '<div class="row-list">' + list.map(function (e) {
      var h = trackerRowHtml(e);
      return h.replace('<div class="trow', '<div class="trow" data-tab-label="' + esc(e.tab) + '"');
    }).join('') + '</div>';
  }
  view.innerHTML = html;
  $('#resultCount').textContent = list.length + ' to find';
  bindToggles(view);
  bindRowClicks(view);
}

function renderReview(view) {
  var html = '<h2 class="view-title">Review needed</h2>' +
    '<p class="view-sub">These rows from your sheet could not be imported cleanly. Nothing here was guessed — check them in the sheet and fix, then re-import.</p>';
  if (!NEEDS_REVIEW.length) html += '<p class="empty-note">Nothing to review.</p>';
  NEEDS_REVIEW.forEach(function (r) {
    html += '<div class="review-item"><div class="rtab">' + esc(r.tab) + '</div>' +
      '<div class="rrow">Sheet row ' + esc(r.row) + ' — ' + esc(r.issue) + '</div></div>';
  });
  view.innerHTML = html;
  $('#resultCount').textContent = NEEDS_REVIEW.length + ' items';
}

/* ---------- TCGdex ---------- */
function getCardCache() {
  try { return JSON.parse(localStorage.getItem(LS_CACHE) || '{}'); } catch (e) { return {}; }
}
function saveCardCache(c) {
  try {
    var keys = Object.keys(c);
    if (keys.length > CARD_CACHE_MAX) {
      keys.sort(function (a, b) { return c[a].ts - c[b].ts; });
      keys.slice(0, keys.length - CARD_CACHE_MAX).forEach(function (k) { delete c[k]; });
    }
    localStorage.setItem(LS_CACHE, JSON.stringify(c));
  } catch (e) { /* ignore */ }
}
function tcgCardDetail(id) {
  var cache = getCardCache();
  var hit = cache[id];
  if (hit && Date.now() - hit.ts < CARD_CACHE_TTL) return Promise.resolve(hit.data);
  return fetchJsonRetry(TCG + '/cards/' + encodeURIComponent(id)).then(function (data) {
    var c = getCardCache();
    c[id] = { ts: Date.now(), data: data };
    saveCardCache(c);
    return data;
  });
}
/* Card image URL. TCGdex gives d.image as a base URL; for a few cards it is
   null — the Shining Fates Shiny Vault subset (swsh4.5sv) has its images
   under the swsh4.5 asset folder instead, and the Crown Zenith Galarian
   Gallery subset (swsh12.5gg) has its images under swsh12.5. */
function cardImageUrl(d) {
  if (!d) return null;
  if (d.image) return d.image + '/high.webp';
  var parts = String(d.id || '').split('-');
  if (parts.length >= 2 && parts[0] === 'swsh4.5sv') {
    return 'https://assets.tcgdex.net/en/swsh/swsh4.5/' + parts.slice(1).join('-') + '/high.webp';
  }
  if (parts.length >= 2 && parts[0] === 'swsh12.5gg') {
    return 'https://assets.tcgdex.net/en/swsh/swsh12.5/' + parts.slice(1).join('-') + '/high.webp';
  }
  return null;
}
function fetchCardsByName(name) {
  return fetchJsonRetry(TCG + '/cards?name=' + encodeURIComponent(name));
}
function fetchSpeciesCards(species) {
  return fetchCardsByName(species.search).then(function (list) {
    var out = [];
    var batches = [];
    for (var i = 0; i < list.length; i += 12) batches.push(list.slice(i, i + 12));
    var chain = Promise.resolve();
    batches.forEach(function (batch) {
      chain = chain.then(function () {
        return Promise.all(batch.map(function (c) { return tcgCardDetail(c.id).catch(function () { return null; }); }))
          .then(function (details) {
            details.forEach(function (d) {
              if (d && (d.dexId || []).indexOf(species.id) !== -1) out.push(d);
            });
          });
      });
    });
    return chain.then(function () { return out; });
  });
}

/* ---------- variant detail ---------- */
/* The base Pokemon name for a variant entry: the region prefix and any
   parenthetical form note stripped, e.g. 'Calyrex (ice Rider)' -> 'Calyrex',
   'Darmanitan (galarian)' -> 'Darmanitan'. TCGdex name search is a
   substring match, so searching the base name returns every form's cards
   (Mega / M / Primal / VMAX / regional / forme-named), and the narrowing
   below picks the variant's own. */
function basePokemonName(e) {
  var p = String((e && e.pokemon) || '').trim();
  p = p.replace(/^(Galarian|Hisuian|Alolan|Paldean)\s+/i, '');
  p = p.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return p;
}
function formPrefix(e) {
  // The word that must precede the Pokemon name for rider / regional
  // Gigantamax cards: 'Ice Rider', 'Shadow Rider', 'Galarian', or ''.
  if (e && e.region) return String(e.region).split(' ')[0];
  var m = /\(([^)]+)\)/.exec(String((e && e.pokemon) || ''));
  if (m) {
    var w = m[1].trim();
    if (/^(ice|shadow) rider$/i.test(w)) return w;
    if (/^galarian$/i.test(w)) return 'Galarian';
  }
  return '';
}
/* Does a card name belong to this variant? The name must contain the base
   Pokemon name, and then the variant's own marker:
   - regional: the region word ('Galarian', 'Hisuian', ...)
   - Mega: 'Mega <name>' or 'M <name>' (old M-EX prints) or 'Primal <name>'
   - Gigantamax: '<name> VMAX' (with the rider/region prefix when the entry
     has one, so Ice and Shadow Rider Calyrex stay separate)
   - Radiant / Dark: 'Radiant <name>' / 'Dark <name>'
   - other formes: the forme word when the card is named for a forme
     ('Deoxys Defense Forme'), otherwise any card for the Pokemon. */
function variantNameMatches(cardName, e) {
  var name = String(cardName || '').toLowerCase();
  var poke = basePokemonName(e).toLowerCase();
  if (!poke || name.indexOf(poke) === -1) return false;
  if (e.region) {
    var r = String(e.region).toLowerCase().split(' ')[0];
    return name.indexOf(r) !== -1;
  }
  var v = String(e.variant || '');
  if (v === 'Mega') {
    return name.indexOf('mega ' + poke) !== -1 ||
      new RegExp('\\bm ' + poke.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(name) ||
      name.indexOf('primal ' + poke) !== -1;
  }
  if (v === 'Gigantamax') {
    var pre = formPrefix(e).toLowerCase();
    if (pre && name.indexOf(pre) === -1) return false;
    return name.indexOf(poke + ' vmax') !== -1;
  }
  if (/^Radiant/i.test(v)) return name.indexOf('radiant ' + poke) !== -1;
  if (/^Dark/i.test(v)) return name.indexOf('dark ' + poke) !== -1;
  var fm = /^(.*?)\s+Forme$/i.exec(v);
  if (fm) {
    var fw = fm[1].trim().toLowerCase();
    // A card named for a different forme is not this variant's card;
    // a card with no forme in its name is a valid representative.
    var other = name.match(/([a-z\-]+)\s+forme\b/);
    if (other && other[1] !== fw) return false;
    return true;
  }
  return true;
}
/* All cards that could be collected for a variant. Searches the base
   Pokemon name (substring match, so every form's cards come back),
   pre-filters the stubs by the variant's name marker so only the
   variant's cards get a detail fetch, then keeps the ones for this dex.
   If the narrow set is empty (the forme has no card named after it —
   e.g. Dialga Altered Forme), it falls back to every card for the
   Pokemon, so the detail still shows something collectible. */
function fetchVariantCards(e) {
  var base = basePokemonName(e);
  function sortCards(out) {
    out.sort(function (a, b) {
      var sa = (a.set && a.set.name) || '', sb = (b.set && b.set.name) || '';
      return sa < sb ? -1 : sa > sb ? 1 : String(a.localId).localeCompare(String(b.localId));
    });
    return out;
  }
  function detailsFor(stubs) {
    var out = [];
    var batches = [];
    for (var i = 0; i < stubs.length; i += 12) batches.push(stubs.slice(i, i + 12));
    var chain = Promise.resolve();
    batches.forEach(function (batch) {
      chain = chain.then(function () {
        return Promise.all(batch.map(function (c) { return tcgCardDetail(c.id).catch(function () { return null; }); }))
          .then(function (details) {
            details.forEach(function (d) {
              if (d && (!e.dex || (d.dexId || []).indexOf(e.dex) !== -1)) out.push(d);
            });
          });
      });
    });
    return chain.then(function () { return out; });
  }
  return fetchCardsByName(base).then(function (list) {
    var narrow = list.filter(function (c) { return variantNameMatches(c.name, e); });
    return detailsFor(narrow).then(function (cards) {
      if (cards.length) return { cards: sortCards(cards), fellBack: false };
      // No form-specific cards: show every card for this Pokemon.
      var rest = list.filter(function (c) { return narrow.indexOf(c) === -1; });
      return detailsFor(rest).then(function (all) {
        return { cards: sortCards(all), fellBack: true };
      });
    });
  });
}
function openVariantDetail(entryId) {
  var e = entryById(entryId);
  if (!e) return;
  detailRefresh = null; // v5: variant detail replaces the species grid
  var modal = $('#detailModal'), body = $('#detailBody');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  var img = variantImage(e);
  var sub = [];
  if (e.region) sub.push(e.region + ' form');
  if (e.variant) sub.push(e.variant);
  if (e.dex) sub.push('#' + String(e.dex).padStart(4, '0'));
  var html = '<div class="detail-head">' +
    (img && img.src
      ? '<img src="' + esc(img.src) + '" alt="" onerror="this.remove()">'
      : '<div class="img-ph big">◉</div>') +
    '<div><h2>' + esc(e.pokemon || '?') + '</h2>' +
    '<div class="dexline">' + sub.map(esc).join(' · ') + '</div>' +
    '<div class="dexline" style="margin-top:6px">' + (e.owned ? '✓ In your collection' : '○ Not collected yet') + '</div>' +
    '</div></div>';
  if (e.card_id) {
    html += '<div class="detail-sec">Tracked card</div><div class="row-list">' + trackerRowHtml(e) + '</div>';
  } else if (e.tcg_card) {
    html += '<div class="detail-sec">Tracked card</div><p class="view-sub">“' + esc(e.tcg_card) + '” — no TCGdex match yet, so no card image or price.</p>';
  }
  html += '<div class="detail-sec">All cards for this variant</div><div id="tcgList"><p class="loading">Loading cards from TCGdex…</p></div>';
  body.innerHTML = html;
  bindToggles(body);
  bindRowClicks(body);
  fetchVariantCards(e).then(function (res) {
    var list = $('#tcgList');
    if (!list) return;
    if (!res.cards.length) {
      list.innerHTML = '<p class="empty-note">No TCG cards found for this variant.</p>';
      return;
    }
    var h = cardGridHtml(res.cards, e.dex);
    if (res.fellBack) h += '<p class="view-sub" style="margin-top:10px">No form-specific cards found — showing all ' + esc(e.pokemon) + ' cards.</p>';
    else h += '<p class="view-sub" style="margin-top:10px">' + res.cards.length + ' cards · tap a card image for its finishes · prices: TCGplayer market USD, Cardmarket avg EUR.</p>';
    list.innerHTML = h;
    bindCardGrid(list, e.dex, res.cards);
  }).catch(function (err) {
    var list = $('#tcgList');
    if (list) list.innerHTML = '<p class="error-note">Could not load cards from TCGdex (' + esc(err.message) + '). Check your connection and try again.</p>';
  });
}

/* ---------- card grid (shared by species + variant detail) ----------
   Every finish is shown inline under its card, with its price and a
   collect toggle — reverse holo is visible here, not hidden behind a
   tap. Tapping anywhere else on the card opens the finish picker. */
function cardGridHtml(cards, dex) {
  var h = '<div class="card-grid">';
  cards.forEach(function (d) {
    var pr = priceFromDetail(d);
    var existing = null;
    state.entries.forEach(function (e) { if (e.card_id === d.id) existing = e; });
    var owned = existing ? existing.owned : false;
    var ownedFins = (existing && existing.finishes_owned) || {};
    var img = cardImageUrl(d);
    var priceHtml = (pr.usd != null || pr.eur != null)
      ? fmtUSD(pr.usd) + '<span class="eur">' + fmtEUR(pr.eur) + '</span>'
      : '<span class="no-price">No price data</span>';
    var finHtml = '';
    if (pr.list.length) {
      finHtml = '<div class="cfinishes">' + pr.list.map(function (f) {
        var fo = !!ownedFins[f.key];
        return '<button class="cfin' + (fo ? ' owned' : '') + '" data-finish="' + esc(f.key) + '" data-card="' + esc(d.id) + '" data-dex="' + dex + '">' +
          esc(f.label) + ' ' + (f.usd != null ? fmtUSD(f.usd) : '—') + (fo ? ' ✓' : '') + '</button>';
      }).join('') + '</div>';
    }
    // Dex-style finish badge overlapping the bottom of the image (the
    // primary finish — an owned one if there is one), and a white
    // checkmark over owned cards.
    var badgeFin = null;
    if (pr.list.length) {
      badgeFin = pr.list.filter(function (f) { return ownedFins[f.key]; })[0] || pr.list[0];
    }
    var badgeHtml = badgeFin
      ? '<span class="finish-badge">' + esc(finishBadgeCode(badgeFin.key)) + ' ' + esc(badgeFin.label) + '</span>'
      : '';
    var checkHtml = owned ? '<span class="owned-check">✓</span>' : '';
    // v9: real holo mask for the badge finish (per-card, per-era). No mask
    // in the index -> badge-only, no overlay.
    var maskHtml = badgeFin ? holoMaskHtml(d.id, badgeFin.key) : '';
    h += '<div class="tcg-card' + (owned ? ' owned' : '') + '" data-cardid="' + esc(d.id) + '">' +
      '<div class="img-wrap"><div class="img-ph">◉</div>' +
      (img ? '<img src="' + esc(img) + '" alt="' + esc(d.name) + '" loading="lazy" onerror="this.remove()">' : '') +
      maskHtml + badgeHtml + checkHtml +
      '</div>' +
      '<div class="cname">' + esc(d.name) + '</div>' +
      '<div class="cmeta">' + esc((d.set && d.set.name) || '') + (d.rarity ? ' · ' + esc(d.rarity) : '') + '</div>' +
      '<div class="cprice">' + priceHtml + '</div>' +
      finHtml +
      '<button class="toggle-btn ' + (owned ? 'owned' : 'need') + '" data-card="' + esc(d.id) + '" data-dex="' + dex + '"' +
      (badgeFin ? ' data-finish="' + esc(badgeFin.key) + '"' : '') + '>' +
      (owned ? '✓ Owned' : 'Need') + '</button></div>';
  });
  h += '</div>';
  return h;
}
function bindCardGrid(container, dex, cards) {
  var byId = {};
  (cards || []).forEach(function (d) { byId[d.id] = d; });
  container.querySelectorAll('.tcg-card').forEach(function (el) {
    var id = el.getAttribute('data-cardid');
    // The whole card opens the card detail (Dex-style), except the buttons on it.
    el.addEventListener('click', function (ev) {
      if (ev.target.closest('button')) return;
      var d = byId[id];
      if (d) openCardDetail(d, entryForCard(id), dex);
    });
  });
  container.querySelectorAll('.cfin').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var cardId = btn.getAttribute('data-card');
      var key = btn.getAttribute('data-finish');
      var d = byId[cardId];
      var e2 = toggleFinishByCard(cardId, key, d, dex);
      var owned2 = e2 && e2.finishes_owned && e2.finishes_owned[key];
      btn.classList.toggle('owned', !!owned2);
      // Re-render the chip label with its price and checkmark.
      var pr = d ? priceFromDetail(d) : null;
      var f = pr ? pr.list.filter(function (x) { return x.key === key; })[0] : null;
      btn.textContent = (f ? f.label + ' ' + (f.usd != null ? fmtUSD(f.usd) : '—') : finishLabel(key)) + (owned2 ? ' ✓' : '');
      // v5: badge, finish overlay, checkmark and big toggle all follow the
      // new state (updateTileCard); the species grid also re-renders via
      // detailRefresh inside toggleFinish.
      var card = btn.closest('.tcg-card');
      if (card && d) updateTileCard(card, d, dex);
    });
  });
  container.querySelectorAll('[data-card].toggle-btn').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggleDetailCard(btn, dex, byId[btn.getAttribute('data-card')]);
    });
  });
}
function entryForCard(cardId) {
  var found = null;
  state.entries.forEach(function (e) { if (e.card_id === cardId) found = e; });
  return found;
}
function speciesNameForDex(dex) {
  var s = null;
  SPECIES.forEach(function (x) { if (x.id === dex) s = x; });
  return s ? s.display : null;
}
function addCardEntry(d, dex, finishKey) {
  var pr = priceFromDetail(d);
  var e = {
    id: 'TCG Cards::' + d.id, tab: 'TCG Cards', row: 0,
    pokemon: speciesNameForDex(dex) || ((d.dexId && d.dexId.length === 1) ? null : null),
    variant: null, region: null,
    tcg_card: d.name, image_url: cardImageUrl(d),
    card_id: d.id, dex: dex || ((d.dexId && d.dexId[0]) || null),
    owned: true, price_usd: pr.usd, price_eur: pr.eur, price_eur_holo: pr.eurHolo,
    prices: {}, finishes: pr.list.map(function (f) { return f.key; }),
    price_source: pr.source, price_note: null, form_sprite_url: null,
    finishes_owned: {}
  };
  if (!e.pokemon) {
    var s = null;
    SPECIES.forEach(function (x) { if (x.id === e.dex) s = x; });
    e.pokemon = s ? s.display : d.name;
  }
  pr.list.forEach(function (f) { if (f.usd != null) e.prices[f.key] = f.usd; });
  if (finishKey) e.finishes_owned[finishKey] = true;
  else if (e.finishes.length) e.finishes_owned[e.finishes[0]] = true;
  state.entries.push(e);
  saveState();
  updateProgress();
  renderDrawer();
  if (detailRefresh) detailRefresh();
  return e;
}
function toggleFinishByCard(cardId, key, detail, dex) {
  var existing = entryForCard(cardId);
  if (existing) { toggleFinish(existing.id, key); return existing; }
  var e = addCardEntry(detail, dex, key);
  toast('Added ' + detail.name + ' (' + finishLabel(key) + ') to your collection');
  return e;
}
/* v5: recompute one card tile's badge / owned check /
   toggle button from state, after a finish toggle inside the tile.
   The species grid also re-renders via detailRefresh (called from
   toggleFinish / addCardEntry); this keeps the tile in sync in the
   other grids (variant detail, scanner, search) where there is no
   detailRefresh. */
function updateTileCard(cardEl, d, dex) {
  var existing = entryForCard(d.id);
  var ownedFins = (existing && existing.finishes_owned) || {};
  var pr = priceFromDetail(d);
  var badgeFin = null;
  if (pr.list.length) {
    badgeFin = pr.list.filter(function (f) { return ownedFins[f.key]; })[0] || pr.list[0];
  }
  var badge = cardEl.querySelector('.finish-badge');
  if (badge) {
    if (badgeFin) {
      badge.textContent = finishBadgeCode(badgeFin.key) + ' ' + badgeFin.label;
      badge.style.display = '';
    } else badge.style.display = 'none';
  }
  // v9: the mask follows the badge finish (the finish the tile displays).
  var wrap0 = cardEl.querySelector('.img-wrap');
  setTileHoloMask(wrap0, d.id, badgeFin ? badgeFin.key : null);
  var owned = !!(existing && existing.owned);
  var wrap = cardEl.querySelector('.img-wrap');
  var check = cardEl.querySelector('.owned-check');
  if (owned && !check && wrap) {
    var span = document.createElement('span');
    span.className = 'owned-check';
    span.textContent = '✓';
    wrap.appendChild(span);
  } else if (!owned && check) {
    check.remove();
  }
  cardEl.classList.toggle('owned', owned);
  var tog = cardEl.querySelector('[data-card].toggle-btn');
  if (tog) {
    tog.textContent = owned ? '✓ Owned' : 'Need';
    tog.className = 'toggle-btn ' + (owned ? 'owned' : 'need');
    if (badgeFin) tog.setAttribute('data-finish', badgeFin.key);
  }
}
function toggleDetailCard(btn, dex, d) {
  var cardId = btn.getAttribute('data-card');
  // v5: the big toggle toggles the finish the tile DISPLAYS (the badge
  // finish), not the primary finish. Before v5 it called toggleEntry,
  // which toggles finishes[0] ('normal'), so after owning only Reverse
  // Holo, tapping it ADDED 'normal' instead of removing Reverse Holo.
  var finishKey = btn.getAttribute('data-finish');
  var existing = entryForCard(cardId);
  if (existing) {
    var key = finishKey || primaryFinishKey(existing);
    if (key) toggleFinish(existing.id, key);
    else {
      existing.owned = !existing.owned;
      saveState();
      updateProgress();
      renderDrawer();
      render();
      if (detailRefresh) detailRefresh();
    }
    var card = btn.closest('.tcg-card');
    if (card && d) updateTileCard(card, d, dex);
    else if (card) {
      card.classList.toggle('owned', existing.owned);
      btn.textContent = existing.owned ? '✓ Owned' : 'Need';
      btn.className = 'toggle-btn ' + (existing.owned ? 'owned' : 'need');
    }
    return;
  }
  btn.disabled = true;
  tcgCardDetail(cardId).then(function (dd) {
    var pr = priceFromDetail(dd);
    var key2 = finishKey || (pr.list.length ? pr.list[0].key : null);
    addCardEntry(dd, dex, key2);
    btn.disabled = false;
    var card2 = btn.closest('.tcg-card');
    if (card2) updateTileCard(card2, dd, dex);
    toast('Added ' + dd.name + ' to your collection');
  }).catch(function () { btn.disabled = false; toast('Could not add that card right now'); });
}

/* ---------- favorites (Dex heart) ---------- */
var LS_FAVS = 'pokedex-tracker-favs';
function getFavs() {
  try { return JSON.parse(localStorage.getItem(LS_FAVS) || '{}'); } catch (e) { return {}; }
}
function saveFavs(f) {
  try { localStorage.setItem(LS_FAVS, JSON.stringify(f)); } catch (e) {}
}

/* ---------- detail modal (species, Dex-style) ----------
   Header: back arrow, name, heart (favorite, stored), menu (opens the
   drawer). Then the tab row (language flag + Card / Cameo / Grid /
   Split), a stats card (Complete Set X of Y + % ring, Master Set and
   Additional bars), and the card grid. The tabs are real:
   - Card: the full card tiles.
   - Cameo: cards where this Pokemon appears but is not the named
     subject (the card name does not start with the species name).
   - Grid: the same cards in a compact, denser grid.
   - Split: the cards split into "In your collection" / "Still to find".
   Tracked variants from the import stay below the card grid. */
function detailStatsHtml(s, cards, dex) {
  var total = cards.length;
  var owned = cards.filter(function (d) { var e = entryForCard(d.id); return e && e.owned; }).length;
  var tracked = state.entries.filter(function (e) {
    return e.tab !== 'Alphabet' && e.pokemon && e.pokemon.toLowerCase() === s.display.toLowerCase();
  });
  var trackedOwned = tracked.filter(function (e) { return e.owned; }).length;
  var trackedIds = {};
  tracked.forEach(function (e) { if (e.card_id) trackedIds[e.card_id] = true; });
  var extra = cards.filter(function (d) { return !trackedIds[d.id]; });
  var extraOwned = extra.filter(function (d) { var e = entryForCard(d.id); return e && e.owned; }).length;
  var pct = total ? owned / total : 0;
  return '<div class="stat-card detail-stats">' +
    '<div class="stat-card-top">' +
      '<div class="stat-reg"><div class="stat-reg-num">' + owned + '</div>' +
      '<div class="stat-reg-of"><span class="stat-reg-label">Complete set</span> of ' + total + '<br><span class="stat-reg-sub">Cards</span></div></div>' +
      '<div class="stat-ring">' + ringHtml(pct, 96, owned + ' of ' + total + ' cards') + '</div>' +
    '</div>' +
    '<div class="stat-bar-row"><span class="stat-bar-label">Master Set&nbsp;&nbsp;' + trackedOwned + ' of ' + tracked.length + '</span>' +
    '<div class="stat-bar"><div class="stat-bar-fill" style="width:' + (tracked.length ? trackedOwned / tracked.length * 100 : 0) + '%"></div></div></div>' +
    '<div class="stat-bar-row"><span class="stat-bar-label">Additional&nbsp;&nbsp;' + extraOwned + ' of ' + extra.length + '</span>' +
    '<div class="stat-bar"><div class="stat-bar-fill" style="width:' + (extra.length ? extraOwned / extra.length * 100 : 0) + '%"></div></div></div>' +
  '</div>';
}
function openDetail(dex) {
  var s = null;
  SPECIES.forEach(function (x) { if (x.id === dex) s = x; });
  if (!s) return;
  var modal = $('#detailModal'), body = $('#detailBody');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  var favs = getFavs();
  var isFav = !!favs[dex];
  var html = '<div class="detail-top">' +
    '<button class="icon-btn detail-back" id="detailBack" aria-label="Back">←</button>' +
    '<h2 class="detail-name">' + esc(s.display) + '</h2>' +
    '<button class="icon-btn detail-heart' + (isFav ? ' fav' : '') + '" id="detailFav" aria-label="Favorite">' + (isFav ? '♥' : '♡') + '</button>' +
    '<button class="icon-btn detail-menu" id="detailMenu" aria-label="Menu">⋮</button>' +
    '</div>' +
    '<div class="detail-tabs"><span class="lang-badge" title="English (US)">🇺🇸</span>' +
    '<button class="dtab active" data-dtab="card">Card</button>' +
    '<button class="dtab" data-dtab="cameo">Cameo</button>' +
    '<button class="dtab" data-dtab="grid">Grid</button>' +
    '<button class="dtab" data-dtab="split">Split</button></div>' +
    '<div class="detail-dexline">#' + String(dex).padStart(4, '0') + ' · ' +
    s.types.map(function (t) { return '<span class="type-badge type-' + t + '">' + t + '</span>'; }).join(' ') +
    (speciesRegistered(dex) ? ' · ✓ Registered in your Pokédex' : ' · ○ Not registered yet') + '</div>' +
    '<div id="detailStats"><p class="loading">Loading cards…</p></div>' +
    '<div id="tcgList"><p class="loading">Loading cards from TCGdex…</p></div>';
  var variants = state.entries.filter(function (e) {
    return e.tab !== 'Alphabet' && e.pokemon && e.pokemon.toLowerCase() === s.display.toLowerCase();
  });
  if (variants.length) {
    html += '<div class="detail-sec">Tracked variants</div><div class="row-list">' +
      variants.map(trackerRowHtml).join('') + '</div>';
  }
  body.innerHTML = html;
  bindToggles(body);
  bindRowClicks(body);
  var back = $('#detailBack');
  if (back) back.addEventListener('click', closeDetail);
  var fav = $('#detailFav');
  if (fav) fav.addEventListener('click', function () {
    var f2 = getFavs();
    if (f2[dex]) delete f2[dex]; else f2[dex] = true;
    saveFavs(f2);
    fav.textContent = f2[dex] ? '♥' : '♡';
    fav.classList.toggle('fav', !!f2[dex]);
  });
  var menu = $('#detailMenu');
  if (menu) menu.addEventListener('click', function () { openDrawer(); });
  var activeTab = 'card';
  var fetched = null;
  function renderDetailGrid() {
    var list = $('#tcgList');
    if (!list || !fetched) return;
    var note = '';
    if (activeTab === 'cameo') {
      var cameo = fetched.filter(function (d) {
        return d.name.toLowerCase().indexOf(s.display.toLowerCase()) !== 0;
      });
      if (!cameo.length) {
        list.innerHTML = '<p class="empty-note">No cameo cards found for ' + esc(s.display) + ' — every card here names it as the subject.</p>';
        return;
      }
      list.innerHTML = cardGridHtml(cameo, dex) +
        '<p class="view-sub" style="margin-top:10px">' + cameo.length + ' cameo cards · tap a card for its finishes and prices · prices: TCGplayer market USD, Cardmarket avg EUR.</p>';
      bindCardGrid(list, dex, cameo);
      return;
    }
    if (activeTab === 'split') {
      var ownedCards = fetched.filter(function (d) { var e = entryForCard(d.id); return e && e.owned; });
      var needCards = fetched.filter(function (d) { var e = entryForCard(d.id); return !(e && e.owned); });
      var h = '';
      if (ownedCards.length) h += '<div class="detail-sec">In your collection (' + ownedCards.length + ')</div>' + cardGridHtml(ownedCards, dex);
      if (needCards.length) h += '<div class="detail-sec">Still to find (' + needCards.length + ')</div>' + cardGridHtml(needCards, dex);
      if (!h) h = '<p class="empty-note">No cards.</p>';
      list.innerHTML = h + '<p class="view-sub" style="margin-top:10px">Prices: TCGplayer market USD, Cardmarket avg EUR.</p>';
      bindCardGrid(list, dex, fetched);
      return;
    }
    var gridHtml = cardGridHtml(fetched, dex);
    if (activeTab === 'grid') gridHtml = gridHtml.replace('<div class="card-grid">', '<div class="card-grid compact">');
    list.innerHTML = gridHtml +
      '<p class="view-sub" style="margin-top:10px">' + fetched.length + ' cards · tap a card for its finishes and prices · prices: TCGplayer market USD, Cardmarket avg EUR.</p>';
    bindCardGrid(list, dex, fetched);
  }
  // v5: refresh hook so a finish toggle inside the card modal (or the
  // finish picker) updates this grid — the tile behind the modal — at
  // once, with the scroll position kept.
  detailRefresh = function () {
    if (!fetched) return;
    var sheet = $('#detailSheet');
    var st = sheet ? sheet.scrollTop : 0;
    var statsEl = $('#detailStats');
    if (statsEl) statsEl.innerHTML = detailStatsHtml(s, fetched, dex);
    renderDetailGrid();
    if (sheet) sheet.scrollTop = st;
  };
  body.querySelectorAll('.dtab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      activeTab = btn.getAttribute('data-dtab');
      body.querySelectorAll('.dtab').forEach(function (b) { b.classList.toggle('active', b === btn); });
      renderDetailGrid();
    });
  });
  fetchSpeciesCards(s).then(function (cards) {
    var list = $('#tcgList');
    if (!list) return;
    if (!cards.length) {
      var st = $('#detailStats');
      if (st) st.innerHTML = '';
      list.innerHTML = '<p class="empty-note">No TCG cards found for this Pokémon.</p>';
      return;
    }
    cards.sort(function (a, b) {
      var sa = (a.set && a.set.name) || '', sb = (b.set && b.set.name) || '';
      return sa < sb ? -1 : sa > sb ? 1 : String(a.localId).localeCompare(String(b.localId));
    });
    fetched = cards;
    var statsEl = $('#detailStats');
    if (statsEl) statsEl.innerHTML = detailStatsHtml(s, cards, dex);
    renderDetailGrid();
  }).catch(function (err) {
    var list = $('#tcgList');
    if (list) list.innerHTML = '<p class="error-note">Could not load cards from TCGdex (' + esc(err.message) + '). Check your connection and try again.</p>';
  });
}
function closeDetail() {
  detailRefresh = null;
  $('#detailModal').classList.add('hidden');
  document.body.style.overflow = '';
  render();
}

/* ---------- finish picker ---------- */
function openFinishPicker(d, entry, dex) {
  var modal = $('#finishModal'), body = $('#finishBody');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  var pr = priceFromDetail(d);
  var img = cardImageUrl(d);
  var html = '<div class="finish-head">' +
    (img ? '<img src="' + esc(img) + '" alt="" onerror="this.remove()">' : '<div class="img-ph big">◉</div>') +
    '<div><h2>' + esc(d.name) + '</h2>' +
    '<div class="dexline">' + esc((d.set && d.set.name) || '') + (d.rarity ? ' · ' + esc(d.rarity) : '') + '</div>' +
    '<div class="dexline">Cardmarket avg ' + (pr.eur != null ? '€' + pr.eur.toFixed(2) : '—') +
    (pr.eurHolo != null ? ' · holo €' + pr.eurHolo.toFixed(2) : '') + '</div>' +
    '</div></div>';
  html += '<div class="detail-sec">Finishes — tap to collect</div>';
  if (!pr.list.length) {
    html += '<p class="empty-note">No price data for this card in TCGdex, so there is nothing to collect by finish. Use the Need / Owned toggle on the card instead.</p>';
  } else {
    html += '<div class="finish-list">';
    pr.list.forEach(function (f) {
      var owned = entry && entry.finishes_owned && entry.finishes_owned[f.key];
      html += '<div class="finish-row' + (owned ? ' owned' : '') + '">' +
        '<div class="finish-info"><div class="finish-name">' + esc(f.label) + '</div>' +
        '<div class="finish-price">' + (f.usd != null ? fmtUSD(f.usd) : '—') +
        (f.eur != null ? '<span class="eur"> · €' + f.eur.toFixed(2) + '</span>' : '') + '</div></div>' +
        '<button class="toggle-btn ' + (owned ? 'owned' : 'need') + '" data-finish="' + esc(f.key) + '" data-card="' + esc(d.id) + '">' +
        (owned ? '✓ Owned' : 'Add') + '</button></div>';
    });
    html += '</div>';
  }
  html += '<p class="view-sub">Prices: TCGplayer market (USD). Collecting a finish adds the card to your collection; each finish is tracked separately.</p>';
  body.innerHTML = html;
  body.querySelectorAll('[data-finish]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-finish');
      var cardId = btn.getAttribute('data-card');
      var e2 = toggleFinishByCard(cardId, key, d, dex);
      var owned2 = e2 && e2.finishes_owned && e2.finishes_owned[key];
      btn.textContent = owned2 ? '✓ Owned' : 'Add';
      btn.className = 'toggle-btn ' + (owned2 ? 'owned' : 'need');
      var row = btn.closest('.finish-row');
      if (row) row.classList.toggle('owned', !!owned2);
    });
  });
}
function closeFinishPicker() {
  $('#finishModal').classList.add('hidden');
  document.body.style.overflow = '';
}

/* ---------- card detail (Dex-style) ----------
   One card, large: image, name + set, a Variant dropdown (the finishes),
   an Owned stepper (- / +) for the selected finish, and a PRICES section
   with one price card per source (TCGplayer, Cardmarket) showing the
   full range for the selected finish — TCGplayer market/low/mid/high,
   Cardmarket avg/trend/low — plus the full finish list below.
   No third free no-key pricing source exists (CardTrader 401s without a
   token; PokemonTCG.io needs a key), so the two sources plus their
   ranges are the price options. Ownership is per finish (0 or 1), so
   the stepper shows 0/1 and -/+ toggles it. */
function openCardDetail(d, entry, dex) {
  var modal = $('#cardModal'), body = $('#cardBody');
  if (!modal || !body) return;
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  var pr = priceFromDetail(d);
  var key = null;
  if (entry && entry.finishes_owned) {
    var ownedKeys = Object.keys(entry.finishes_owned).filter(function (k) { return entry.finishes_owned[k]; });
    if (ownedKeys.length) key = ownedKeys[0];
  }
  if (!key && pr.list.length) key = pr.list[0].key;
  renderCardDetail(d, entry, dex, key);
}
function closeCardDetail() {
  var m = $('#cardModal');
  if (m) m.classList.add('hidden');
  document.body.style.overflow = '';
}
function cardMarketForFinish(d, finishKey) {
  var cm = (d && d.pricing && d.pricing.cardmarket) || {};
  var holo = finishKey === 'holofoil' || finishKey === 'reverse-holofoil' ||
    finishKey === '1st-edition-holofoil' || finishKey === 'unlimited-holofoil' ||
    finishKey === 'pokeball-pattern' || finishKey === 'masterball-pattern' ||
    finishKey === 'cardmarket-holo';
  if (holo) return { avg: cm['avg-holo'] != null ? cm['avg-holo'] : null, trend: cm['trend-holo'] != null ? cm['trend-holo'] : null, low: cm['low-holo'] != null ? cm['low-holo'] : null };
  return { avg: cm.avg != null ? cm.avg : null, trend: cm.trend != null ? cm.trend : null, low: cm.low != null ? cm.low : null };
}
function renderCardDetail(d, entry, dex, finishKey) {
  var body = $('#cardBody');
  if (!body) return;
  var pr = priceFromDetail(d);
  var img = cardImageUrl(d);
  var f = null;
  pr.list.forEach(function (x) { if (x.key === finishKey) f = x; });
  if (!f && pr.list.length) { f = pr.list[0]; finishKey = f.key; }
  var owned = !!(entry && entry.finishes_owned && entry.finishes_owned[finishKey]);
  var qty = owned ? 1 : 0;
  var cm = cardMarketForFinish(d, finishKey);
  var html = '<div class="card-detail">' +
    '<div class="cd-head"><button class="cd-back icon-btn" id="cardBack" aria-label="Back">←</button>' +
    '<button class="cd-share icon-btn" id="cardShare" aria-label="Share">↗</button></div>' +
    (img ? '<div class="cd-img-wrap"><img class="cd-img" src="' + esc(img) + '" alt="' + esc(d.name) + '" onerror="this.remove()">' + holoMaskHtml(d.id, finishKey) + '</div>' : '<div class="img-ph big">◉</div>') +
    '<h2 class="cd-name">' + esc(d.name) + '</h2>' +
    '<div class="cd-set">' + esc((d.set && d.set.name) || '') + (d.rarity ? ' · ' + esc(d.rarity) : '') + '</div>';
  // Variant dropdown
  if (pr.list.length) {
    html += '<label class="cd-variant"><span class="cd-variant-icon">' + esc(finishBadgeCode(finishKey)) + '</span>' +
      '<span class="cd-variant-text"><span class="cd-variant-label">Variant</span>' +
      '<select id="cardVariant" aria-label="Variant">' +
      pr.list.map(function (x) {
        return '<option value="' + esc(x.key) + '"' + (x.key === finishKey ? ' selected' : '') + '>' + esc(x.label) + '</option>';
      }).join('') + '</select></span>' +
      '<span class="cd-variant-chev">⌄</span></label>';
  }
  // Owned stepper (0/1 — ownership is per finish, boolean)
  html += '<div class="cd-stepper"><button class="cd-step-btn" id="cardMinus" aria-label="Remove">−</button>' +
    '<div class="cd-step-mid"><span class="cd-step-qty">' + qty + '</span><span class="cd-step-label">' + (owned ? 'Owned' : 'Not owned') + '</span></div>' +
    '<button class="cd-step-btn" id="cardPlus" aria-label="Add">+</button></div>';
  // PRICES section
  html += '<div class="detail-sec">Prices</div><div class="price-cards">';
  var tcp = f || { usd: null, low: null, mid: null, high: null };
  html += '<div class="price-card"><div class="price-src">TCGplayer</div>' +
    '<div class="price-big">' + (tcp.usd != null ? fmtUSD(tcp.usd) : '—') + '</div>' +
    '<div class="price-range">' +
    (tcp.low != null ? 'Low ' + fmtUSD(tcp.low) + ' · ' : '') +
    (tcp.mid != null ? 'Mid ' + fmtUSD(tcp.mid) + ' · ' : '') +
    (tcp.high != null ? 'High ' + fmtUSD(tcp.high) : '') +
    (tcp.low == null && tcp.mid == null && tcp.high == null ? 'No range data' : '') +
    '</div><div class="price-note">USD · market price</div></div>';
  html += '<div class="price-card"><div class="price-src">Cardmarket</div>' +
    '<div class="price-big">' + (cm.avg != null ? '€' + cm.avg.toFixed(2) : '—') + '</div>' +
    '<div class="price-range">' +
    (cm.trend != null ? 'Trend €' + cm.trend.toFixed(2) + ' · ' : '') +
    (cm.low != null ? 'Low €' + cm.low.toFixed(2) : '') +
    (cm.trend == null && cm.low == null ? 'No range data' : '') +
    '</div><div class="price-note">EUR · average price</div></div>';
  html += '</div>';
  if (!pr.list.length) {
    html += '<p class="empty-note">No price data for this card in TCGdex.</p>';
  } else {
    html += '<div class="detail-sec">All finishes</div><div class="finish-list">';
    pr.list.forEach(function (x) {
      var ow = !!(entry && entry.finishes_owned && entry.finishes_owned[x.key]);
      html += '<div class="finish-row' + (ow ? ' owned' : '') + '">' +
        '<div class="finish-info"><div class="finish-name">' + esc(x.label) + '</div>' +
        '<div class="finish-price">' + (x.usd != null ? fmtUSD(x.usd) : '—') +
        (x.eur != null ? '<span class="eur"> · €' + x.eur.toFixed(2) + '</span>' : '') + '</div></div>' +
        '<button class="toggle-btn ' + (ow ? 'owned' : 'need') + '" data-finish="' + esc(x.key) + '" data-card="' + esc(d.id) + '">' +
        (ow ? '✓ Owned' : 'Add') + '</button></div>';
    });
    html += '</div>';
  }
  html += '<p class="view-sub">Prices: TCGplayer market (USD) and Cardmarket average (EUR), via TCGdex. Collecting a finish adds the card to your collection; each finish is tracked separately.</p>';
  html += '</div>';
  body.innerHTML = html;
  var back = $('#cardBack');
  if (back) back.addEventListener('click', closeCardDetail);
  var share = $('#cardShare');
  if (share) share.addEventListener('click', function () {
    var txt = d.name + ' — ' + ((d.set && d.set.name) || '') + ' · ' + (f ? f.label : '') + ' · ' +
      (tcp.usd != null ? fmtUSD(tcp.usd) : 'no price');
    copyText(txt);
  });
  var sel = $('#cardVariant');
  if (sel) sel.addEventListener('change', function () {
    renderCardDetail(d, entryForCard(d.id), dex, sel.value);
  });
  function step(toOwned) {
    var e2 = entryForCard(d.id);
    var cur = !!(e2 && e2.finishes_owned && e2.finishes_owned[finishKey]);
    if (cur === toOwned) return;
    toggleFinishByCard(d.id, finishKey, d, dex);
    renderCardDetail(d, entryForCard(d.id), dex, finishKey);
  }
  var minus = $('#cardMinus');
  if (minus) minus.addEventListener('click', function () { step(false); });
  var plus = $('#cardPlus');
  if (plus) plus.addEventListener('click', function () { step(true); });
  body.querySelectorAll('[data-finish]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-finish');
      toggleFinishByCard(d.id, key, d, dex);
      renderCardDetail(d, entryForCard(d.id), dex, finishKey);
    });
  });
}
function copyText(txt) {
  function done() { toast('Copied to clipboard'); }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(txt).then(done, function () { toast('Could not copy'); });
  } else {
    var ta = document.createElement('textarea');
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('Could not copy'); }
    ta.remove();
  }
}

/* ---------- card scanner ---------- */
var scanStream = null;
function openScanner() {
  $('#scanModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  $('#scanResults').innerHTML = '';
  $('#scanStatus').textContent = '';
  var ocr = $('#scanOcr');
  ocr.classList.add('hidden');
  ocr.innerHTML = '';
}
function closeScanner() {
  stopCamera();
  $('#scanModal').classList.add('hidden');
  document.body.style.overflow = '';
}
function stopCamera() {
  if (scanStream) {
    scanStream.getTracks().forEach(function (t) { t.stop(); });
    scanStream = null;
  }
  var v = $('#scanVideo');
  if (v) v.srcObject = null;
  $('#scanStartBtn').classList.remove('hidden');
  $('#scanCaptureBtn').classList.add('hidden');
}
function startCamera() {
  var status = $('#scanStatus');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    status.textContent = 'Camera is not available in this browser — upload a photo or type the name instead.';
    return;
  }
  status.textContent = 'Starting camera…';
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (stream) {
    scanStream = stream;
    var v = $('#scanVideo');
    v.srcObject = stream;
    status.textContent = 'Camera on — frame the card name and take a photo.';
    $('#scanStartBtn').classList.add('hidden');
    $('#scanCaptureBtn').classList.remove('hidden');
  }).catch(function (err) {
    status.textContent = 'Could not open the camera (' + (err && err.name ? err.name : 'denied') + ') — upload a photo or type the name instead.';
  });
}
function capturePhoto() {
  var v = $('#scanVideo');
  if (!v || !v.videoWidth) {
    $('#scanStatus').textContent = 'Camera is not ready yet — wait a moment and try again.';
    return;
  }
  var canvas = $('#scanCanvas');
  var scale = Math.min(1, 1200 / v.videoWidth);
  canvas.width = Math.round(v.videoWidth * scale);
  canvas.height = Math.round(v.videoHeight * scale);
  canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
  runOCR(canvas.toDataURL('image/jpeg', 0.85));
}
function loadTesseract() {
  if (typeof Tesseract !== 'undefined') return Promise.resolve();
  return new Promise(function (resolve, reject) {
    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = function () { resolve(); };
    s.onerror = function () { reject(new Error('OCR library failed to load — check your connection')); };
    document.head.appendChild(s);
  });
}
function runOCR(dataUrl) {
  var status = $('#scanStatus');
  status.textContent = 'Reading the card… (first use downloads the reader, a few seconds)';
  loadTesseract().then(function () {
    return Tesseract.recognize(dataUrl, 'eng', {
      logger: function (m) {
        if (m.status === 'recognizing text') status.textContent = 'Reading the card… ' + Math.round((m.progress || 0) * 100) + '%';
      }
    });
  }).then(function (res) {
    var text = (res && res.data && res.data.text) || '';
    var name = extractCardName(text);
    var ocrBox = $('#scanOcr');
    ocrBox.classList.remove('hidden');
    ocrBox.innerHTML = '<div class="scan-ocr-label">Text read from the photo:</div><div class="scan-ocr-text">' +
      esc(text.trim() || '(nothing readable)') + '</div>';
    if (!name) {
      status.textContent = 'Could not read a card name from that photo — try again with the name well lit and in frame, or type the name below.';
      return;
    }
    $('#scanName').value = name;
    status.textContent = 'Read "' + name + '" — searching TCGdex…';
    scanSearch(name);
  }).catch(function (err) {
    status.textContent = 'Could not read the photo (' + (err && err.message ? err.message : 'OCR unavailable') + '). Type the name below to search instead.';
  });
}
/* The card name is usually the first line, top-left, largest text.
   Strip a trailing HP amount ('Charizard 330 HP' -> 'Charizard'). */
function extractCardName(text) {
  var lines = String(text || '').split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean);
  function clean(l) {
    var c = l.replace(/[^A-Za-z0-9'’\- !?.é]/g, ' ').replace(/\s+/g, ' ').trim();
    c = c.replace(/\s*\d{2,3}\s*HP\s*$/i, '').trim();
    return c;
  }
  for (var i = 0; i < Math.min(lines.length, 4); i++) {
    var c = clean(lines[i]);
    if (c && c.length >= 3 && /[A-Za-z]/.test(c)) return c;
  }
  return '';
}
function scanSearch(name) {
  var q = String(name || '').trim();
  var status = $('#scanStatus'), box = $('#scanResults');
  if (!q) { status.textContent = 'Type a card name first.'; return; }
  status.textContent = 'Searching TCGdex for "' + q + '"…';
  box.innerHTML = '<p class="loading">Searching…</p>';
  fetchCardsByName(q).then(function (list) {
    if (!list.length) {
      status.textContent = 'No cards match "' + q + '". Check the spelling, or try just the Pokémon name.';
      box.innerHTML = '';
      return;
    }
    status.textContent = list.length + ' match' + (list.length === 1 ? '' : 'es') +
      ' — tap one to see its finishes and price, then add it if you want it.';
    renderScanResults(list);
  }).catch(function (err) {
    status.textContent = 'Search failed (' + (err && err.message ? err.message : 'network error') + '). Try again.';
    box.innerHTML = '';
  });
}
function renderScanResults(list) {
  var box = $('#scanResults');
  var shown = list.slice(0, 30);
  var h = '<div class="card-grid">';
  shown.forEach(function (c) {
    var img = c.image ? c.image + '/low.webp' : null;
    h += '<div class="tcg-card scan-result" data-cs="' + esc(c.id) + '">' +
      '<div class="img-wrap"><div class="img-ph">◉</div>' +
      (img ? '<img src="' + esc(img) + '" alt="' + esc(c.name) + '" loading="lazy" onerror="this.remove()">' : '') + '</div>' +
      '<div class="cname">' + esc(c.name) + '</div>' +
      '<div class="cmeta">' + esc(c.id) + '</div>' +
      '<div class="cprice">…</div></div>';
  });
  h += '</div>';
  if (list.length > 30) h += '<p class="view-sub" style="margin-top:10px">Showing 30 of ' + list.length + ' matches — narrow the name to see more.</p>';
  box.innerHTML = h;
  enrichResultCards(box);
}
/* Fill in set + price for [data-cs] result cards and bind tap -> finish picker. */
function enrichResultCards(box) {
  var cards = Array.prototype.slice.call(box.querySelectorAll('[data-cs]'));
  var i = 0;
  function nextBatch() {
    var batch = cards.slice(i, i + 12);
    i += 12;
    if (!batch.length) return;
    Promise.all(batch.map(function (el) {
      return tcgCardDetail(el.getAttribute('data-cs')).catch(function () { return null; });
    })).then(function (details) {
      details.forEach(function (d, idx) {
        if (!d) return;
        var el = batch[idx];
        var pr = priceFromDetail(d);
        var meta = el.querySelector('.cmeta');
        var price = el.querySelector('.cprice');
        if (meta) meta.textContent = (d.set && d.set.name ? d.set.name + ' · ' : '') + (d.rarity || '');
        if (price) {
          price.innerHTML = (pr.usd != null || pr.eur != null)
            ? fmtUSD(pr.usd) + '<span class="eur">' + fmtEUR(pr.eur) + '</span>'
            : '<span class="no-price">No price data</span>';
        }
        el.addEventListener('click', function () {
          var dex = (d.dexId && d.dexId[0]) || null;
          openFinishPicker(d, entryForCard(d.id), dex);
        });
        el.style.cursor = 'pointer';
      });
      nextBatch();
    });
  }
  nextBatch();
}

/* ---------- card search ---------- */
function openCardSearch(q) {
  currentView = { kind: 'cardsearch', q: q };
  render();
  window.scrollTo(0, 0);
}
function renderCardSearch(view, q) {
  view.innerHTML = '<h2 class="view-title">TCG cards: “' + esc(q) + '”</h2>' +
    '<p class="view-sub">Matching cards from TCGdex. Tap one to see its finishes and price.</p>' +
    '<div id="csList"><p class="loading">Searching…</p></div>';
  $('#resultCount').textContent = '';
  fetchCardsByName(q).then(function (list) {
    var box = $('#csList');
    if (!box) return;
    if (!list.length) { box.innerHTML = '<p class="empty-note">No cards match that search.</p>'; return; }
    var shown = list.slice(0, 60);
    var h = '<div class="card-grid">';
    shown.forEach(function (c) {
      h += '<div class="tcg-card" data-cs="' + esc(c.id) + '">' +
        '<div class="img-wrap"><div class="img-ph">◉</div>' +
        '<img src="' + esc((c.image || '') + '/low.webp') + '" alt="' + esc(c.name) + '" loading="lazy" onerror="this.remove()">' + '</div>' +
        '<div class="cname">' + esc(c.name) + '</div>' +
        '<div class="cmeta">' + esc(c.id) + '</div>' +
        '<div class="cprice">…</div></div>';
    });
    h += '</div>';
    if (list.length > 60) h += '<p class="view-sub" style="margin-top:10px">Showing 60 of ' + list.length + ' matches — narrow your search to see more.</p>';
    box.innerHTML = h;
    enrichResultCards(box);
  }).catch(function (err) {
    var box = $('#csList');
    if (box) box.innerHTML = '<p class="error-note">Search failed (' + esc(err.message) + '). Try again.</p>';
  });
}

/* ---------- drawer / theme / backup ---------- */
function openDrawer() {
  renderDrawer();
  $('#drawer').classList.add('open');
  $('#backdrop').classList.remove('hidden');
}
function closeDrawer() {
  $('#drawer').classList.remove('open');
  $('#backdrop').classList.add('hidden');
}
function applyTheme() {
  var t = 'light';
  try { t = localStorage.getItem(LS_THEME) || 'light'; } catch (e) {}
  document.documentElement.setAttribute('data-theme', t);
  $('#themeBtn').textContent = t === 'dark' ? '☀️' : '🌙';
}
function exportBackup() {
  var blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'pokedex-tracker-backup.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  toast('Backup downloaded');
}
function importBackup(file) {
  var reader = new FileReader();
  reader.onload = function () {
    try {
      var data = JSON.parse(reader.result);
      var entries = data.entries || data;
      if (!Array.isArray(entries) || !entries.length || !entries[0].id) throw new Error('bad file');
      state = { version: APP_VERSION, importedAt: new Date().toISOString(), entries: entries.map(normalizeEntry) };
      saveState();
      computeCardSharing();
      updateProgress();
      renderDrawer();
      render();
      toast('Backup imported: ' + entries.length + ' entries');
    } catch (e) {
      toast('That file is not a valid backup');
    }
  };
  reader.readAsText(file);
}

/* ---------- init ---------- */
function init() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline not critical */ });
    });
  }
  applyTheme();
  $('#themeBtn').addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme') || 'light';
    var next = cur === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(LS_THEME, next); } catch (e) {}
    applyTheme();
  });
  $('#menuBtn').addEventListener('click', openDrawer);
  $('#filtersBtn').addEventListener('click', openDrawer);
  $('#scanBtn').addEventListener('click', openScanner);
  $('#drawerClose').addEventListener('click', closeDrawer);
  $('#backdrop').addEventListener('click', closeDrawer);
  $('#detailClose').addEventListener('click', closeDetail);
  $('#detailModal').addEventListener('click', function (ev) { if (ev.target === this) closeDetail(); });
  $('#finishClose').addEventListener('click', closeFinishPicker);
  $('#finishModal').addEventListener('click', function (ev) { if (ev.target === this) closeFinishPicker(); });
  $('#scanClose').addEventListener('click', closeScanner);
  $('#scanModal').addEventListener('click', function (ev) { if (ev.target === this) closeScanner(); });
  $('#cardClose').addEventListener('click', closeCardDetail);
  $('#cardModal').addEventListener('click', function (ev) { if (ev.target === this) closeCardDetail(); });
  document.querySelectorAll('#bottomNav .bnav-btn').forEach(function (b) {
    b.addEventListener('click', function () { goNav(b.getAttribute('data-nav')); });
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { closeDetail(); closeFinishPicker(); closeScanner(); closeDrawer(); closeCardDetail(); } });
  $('#search').addEventListener('input', function (ev) {
    query = ev.target.value;
    if (currentView.kind !== 'home') currentView = { kind: 'home' };
    render();
  });
  $('#cardSearchBtn').addEventListener('click', function () { openCardSearch(query.trim()); });
  document.querySelectorAll('#filterRow .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      setFilter(chip.getAttribute('data-filter'));
      render();
    });
  });
  // scanner controls
  $('#scanStartBtn').addEventListener('click', startCamera);
  $('#scanCaptureBtn').addEventListener('click', capturePhoto);
  $('#scanFile').addEventListener('change', function (ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () { runOCR(reader.result); };
    reader.readAsDataURL(file);
    ev.target.value = '';
  });
  $('#scanSearchBtn').addEventListener('click', function () { scanSearch($('#scanName').value); });
  $('#scanName').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') scanSearch(ev.target.value); });
  $('#exportBtn').addEventListener('click', function () { closeDrawer(); exportBackup(); });
  $('#importBtn').addEventListener('click', function () { $('#importFile').click(); });
  $('#importFile').addEventListener('change', function (ev) {
    if (ev.target.files && ev.target.files[0]) importBackup(ev.target.files[0]);
    ev.target.value = '';
  });
  // v5: show the app version in the drawer footer (set from APP_VERSION
  // so the footer always matches the build).
  var av = $('#appVersion');
  if (av) av.textContent = 'Version v' + APP_VERSION;

  // v9: holo mask index (data/holo-masks.json). Non-blocking: if it fails
  // to load, the app still works — cards just render badge-only.
  loadJson('data/holo-masks.json').then(function (m) {
    if (m && m.cards) HOLO_MASKS = m.cards;
  }).catch(function () { HOLO_MASKS = {}; });

  Promise.all([loadJson('data/species.json'), loadJson('data/collection.json')]).then(function (res) {
    SPECIES = res[0];
    var collection = res[1];
    NEEDS_REVIEW = collection.needs_review || [];
    loadState(collection);
    computeCardSharing();
    updateProgress();
    renderDrawer();
    render();
  }).catch(function (err) {
    $('#view').innerHTML = '<p class="error-note">Could not load app data (' + esc(err.message) + '). Reload to try again.</p>';
  });
}

init();
