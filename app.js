/* Pokedex Tracker v1 — Dex-style TCG tracker.
   Data: PokeAPI (species) + TCGdex (cards/prices), both free, no keys.
   Collection seeds from data/collection.json (Joseph's sheet import) and
   lives in localStorage after that. */
'use strict';

var TCG = 'https://api.tcgdex.net/v2/en';
var SPRITE = function (id) { return 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/' + id + '.png'; };
var LS_STATE = 'pokedex-tracker-v1';
var LS_CACHE = 'pokedex-tracker-cards-v1';
var LS_THEME = 'pokedex-tracker-theme';
var CARD_CACHE_TTL = 24 * 3600 * 1000;
var CARD_CACHE_MAX = 600;

var SPECIES = [];
var NEEDS_REVIEW = [];
var state = null;               // { version: 1, entries: [...] }
var currentView = { kind: 'home' };
var filter = 'all';             // all | owned | need
var query = '';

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

/* ---------- state ---------- */
function saveState() {
  try { localStorage.setItem(LS_STATE, JSON.stringify(state)); } catch (e) { /* storage full */ }
}
function seedState(collection) {
  var entries = [];
  Object.keys(collection.tabs).forEach(function (tab) {
    collection.tabs[tab].entries.forEach(function (e) { entries.push(e); });
  });
  state = { version: 1, seededAt: new Date().toISOString(), entries: entries };
  saveState();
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
  e.owned = !e.owned;
  saveState();
  updateProgress();
  renderDrawer();
  render();
}

/* Alphabet base entry per dex (variant == null) -> owned map */
function alphabetBase() {
  var map = {};
  state.entries.forEach(function (e) {
    if (e.tab === 'Alphabet' && e.dex && !e.variant) map[e.dex] = e;
  });
  return map;
}
function speciesOwnedCount() {
  var base = alphabetBase(), n = 0;
  Object.keys(base).forEach(function (d) { if (base[d].owned) n++; });
  return n;
}
function collectionValueUSD() {
  var sum = 0, priced = 0;
  state.entries.forEach(function (e) {
    if (e.owned && e.price_usd != null) { sum += Number(e.price_usd); priced++; }
  });
  return { sum: sum, priced: priced };
}

/* ---------- progress + drawer ---------- */
function updateProgress() {
  var owned = 0, need = 0;
  state.entries.forEach(function (e) { if (e.owned) owned++; else need++; });
  $('#statSpecies').textContent = speciesOwnedCount() + '/1025';
  $('#statOwned').textContent = owned;
  $('#statNeed').textContent = need;
  var v = collectionValueUSD();
  $('#statValue').textContent = '$' + Math.round(v.sum).toLocaleString();
  $('#statValue').title = 'Sum of TCGplayer market prices for ' + v.priced + ' owned cards with a known price';
}

var TRACKERS = [
  { key: 'regional-forms', label: 'Regional Forms', tab: 'Regional Forms' },
  { key: 'other-formes', label: 'Other Formes', tab: 'Other Formes' },
  { key: 'mega-gmax', label: 'Mega / Gigantamax', tab: 'Mega / Gigantamax' },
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
  updateCardSearchRow();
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
  var base = alphabetBase();
  return SPECIES.filter(function (s) {
    var owned = base[s.id] ? base[s.id].owned : false;
    if (filter === 'owned' && !owned) return false;
    if (filter === 'need' && owned) return false;
    if (!q) return true;
    if (String(s.id) === q) return true;
    if (s.display.toLowerCase().indexOf(q) !== -1) return true;
    if (s.name.toLowerCase().indexOf(q) !== -1) return true;
    return s.types.some(function (t) { return t.indexOf(q) !== -1; });
  });
}

function renderHome(view) {
  var list = filteredSpecies();
  var base = alphabetBase();
  var html = '<h2 class="view-title">Pokédex</h2>' +
    '<p class="view-sub">Tap a Pokémon to see every TCG card for it, with prices. ' +
    speciesOwnedCount() + ' of 1025 registered.</p>';
  html += '<div class="grid">';
  list.forEach(function (s) {
    var owned = base[s.id] ? base[s.id].owned : false;
    html += '<div class="species-card' + (owned ? ' owned' : '') + '" data-dex="' + s.id + '" role="button" tabindex="0">' +
      '<span class="dot ' + (owned ? 'owned' : 'need') + '"></span>' +
      '<img src="' + SPRITE(s.id) + '" alt="' + esc(s.display) + '" loading="lazy">' +
      '<div class="species-dex">#' + String(s.id).padStart(4, '0') + '</div>' +
      '<div class="species-name">' + esc(s.display) + '</div>' +
      '<div class="type-row">' + s.types.map(function (t) {
        return '<span class="type-badge type-' + t + '">' + t + '</span>';
      }).join('') + '</div></div>';
  });
  html += '</div>';
  if (!list.length) html += '<p class="empty-note">No Pokémon match that search.</p>';
  view.innerHTML = html;
  $('#resultCount').textContent = list.length + ' shown';
  view.querySelectorAll('.species-card').forEach(function (el) {
    var open = function () { openDetail(Number(el.getAttribute('data-dex'))); };
    el.addEventListener('click', open);
    el.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') open(); });
  });
}

function trackerRowHtml(e) {
  var img = e.image_url
    ? '<img class="thumb" src="' + esc(e.image_url) + '" alt="" loading="lazy">'
    : '<div class="thumb-ph">◉</div>';
  var sub = [];
  if (e.variant) sub.push(esc(e.variant));
  if (e.region) sub.push(esc(e.region) + ' form');
  if (e.dex) sub.push('#' + String(e.dex).padStart(4, '0'));
  var price = (e.price_usd != null)
    ? '<div class="trow-price">' + fmtUSD(e.price_usd) + '<span class="eur">' + fmtEUR(e.price_eur) + '</span></div>'
    : '';
  return '<div class="trow' + (e.owned ? ' owned' : '') + '">' + img +
    '<div class="trow-info"><div class="trow-name">' + esc(e.pokemon || '?') + '</div>' +
    (sub.length ? '<div class="trow-sub">' + sub.join(' · ') + '</div>' : '') +
    (e.tcg_card ? '<div class="trow-card">' + esc(e.tcg_card) + '</div>' : '') +
    price + '</div>' +
    '<button class="toggle-btn ' + (e.owned ? 'owned' : 'need') + '" data-entry="' + esc(e.id) + '">' +
    (e.owned ? '✓ Owned' : 'Need') + '</button></div>';
}
function bindToggles(view) {
  view.querySelectorAll('[data-entry]').forEach(function (btn) {
    btn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      toggleEntry(btn.getAttribute('data-entry'));
    });
  });
}

function renderTracker(view, key) {
  var t = null;
  TRACKERS.forEach(function (x) { if (x.key === key) t = x; });
  if (!t) { renderHome(view); return; }
  var list = trackerEntries(key);
  var owned = list.filter(function (e) { return e.owned; }).length;
  var html = '<h2 class="view-title">' + esc(t.label) + '</h2>' +
    '<p class="view-sub">' + owned + ' of ' + list.length + ' owned.</p>';
  if (!list.length) {
    html += '<p class="empty-note">No entries in this tracker yet.</p>';
  } else {
    html += '<div class="row-list">' + list.map(trackerRowHtml).join('') + '</div>';
  }
  view.innerHTML = html;
  $('#resultCount').textContent = list.length + ' entries';
  bindToggles(view);
}

function renderNeeds(view) {
  var list = state.entries.filter(function (e) { return !e.owned; });
  // cheapest first; unpriced last
  list.sort(function (a, b) {
    var pa = a.price_usd == null ? Infinity : a.price_usd;
    var pb = b.price_usd == null ? Infinity : b.price_usd;
    return pa - pb;
  });
  var html = '<h2 class="view-title">Needs list</h2>' +
    '<p class="view-sub">' + list.length + ' cards to find, cheapest first. Prices are TCGplayer market (USD).</p>';
  if (!list.length) {
    html += '<p class="empty-note">Nothing left to find — collection complete!</p>';
  } else {
    html += '<div class="row-list">' + list.map(function (e) {
      var h = trackerRowHtml(e);
      return h.replace('<div class="trow', '<div class="trow" data-tab-label="' + esc(e.tab) + '"');
    }).join('') + '</div>';
  }
  view.innerHTML = html;
  $('#resultCount').textContent = list.length + ' to find';
  bindToggles(view);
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
  return fetch(TCG + '/cards/' + encodeURIComponent(id)).then(function (r) {
    if (!r.ok) throw new Error('card ' + id + ' HTTP ' + r.status);
    return r.json();
  }).then(function (data) {
    var c = getCardCache();
    c[id] = { ts: Date.now(), data: data };
    saveCardCache(c);
    return data;
  });
}
function priceFromDetail(d) {
  var p = d.pricing || {};
  var tcp = p.tcgplayer || {};
  var usd = null;
  ['holofoil', 'normal', 'reverseHolofoil', '1stEditionHolofoil', 'unlimitedHolofoil', '1stEditionNormal', 'unlimitedNormal'].forEach(function (k) {
    if (usd == null && tcp[k] && tcp[k].marketPrice != null) usd = tcp[k].marketPrice;
  });
  if (usd == null) {
    Object.keys(tcp).forEach(function (k) {
      var v = tcp[k];
      if (usd == null && v && typeof v === 'object' && v.marketPrice != null) usd = v.marketPrice;
    });
  }
  var cm = p.cardmarket || {};
  var eur = cm.avg != null ? cm.avg : (cm.trend != null ? cm.trend : null);
  return { usd: usd, eur: eur };
}
function fetchSpeciesCards(species) {
  return fetch(TCG + '/cards?name=' + encodeURIComponent(species.search)).then(function (r) {
    if (!r.ok) throw new Error('TCGdex search failed (HTTP ' + r.status + ')');
    return r.json();
  }).then(function (list) {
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

/* ---------- detail modal ---------- */
function openDetail(dex) {
  var s = null;
  SPECIES.forEach(function (x) { if (x.id === dex) s = x; });
  if (!s) return;
  var modal = $('#detailModal'), body = $('#detailBody');
  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  var base = alphabetBase()[dex];
  var html = '<div class="detail-head"><img src="' + SPRITE(dex) + '" alt="">' +
    '<div><h2>' + esc(s.display) + '</h2>' +
    '<div class="dexline">#' + String(dex).padStart(4, '0') + ' · ' +
    s.types.map(function (t) { return '<span class="type-badge type-' + t + '">' + t + '</span>'; }).join(' ') + '</div>' +
    '<div class="dexline" style="margin-top:6px">' + (base ? (base.owned ? '✓ Registered in your Pokédex' : '○ Not registered yet') : '') + '</div>' +
    '</div></div>';
  // tracked variants from the import
  var variants = state.entries.filter(function (e) {
    return e.tab !== 'Alphabet' && e.pokemon && e.pokemon.toLowerCase() === s.display.toLowerCase();
  });
  if (variants.length) {
    html += '<div class="detail-sec">Tracked variants</div><div class="row-list">' +
      variants.map(trackerRowHtml).join('') + '</div>';
  }
  html += '<div class="detail-sec">TCG cards</div><div id="tcgList"><p class="loading">Loading cards from TCGdex…</p></div>';
  body.innerHTML = html;
  bindToggles(body);
  fetchSpeciesCards(s).then(function (cards) {
    var list = $('#tcgList');
    if (!list) return;
    if (!cards.length) {
      list.innerHTML = '<p class="empty-note">No TCG cards found for this Pokémon.</p>';
      return;
    }
    cards.sort(function (a, b) {
      var sa = (a.set && a.set.name) || '', sb = (b.set && b.set.name) || '';
      return sa < sb ? -1 : sa > sb ? 1 : String(a.localId).localeCompare(String(b.localId));
    });
    var h = '<div class="card-grid">';
    cards.forEach(function (d) {
      var pr = priceFromDetail(d);
      var existing = null;
      state.entries.forEach(function (e) { if (e.card_id === d.id) existing = e; });
      var owned = existing ? existing.owned : false;
      var img = (d.image || '') + '/high.webp';
      h += '<div class="tcg-card' + (owned ? ' owned' : '') + '">' +
        '<img src="' + esc(img) + '" alt="' + esc(d.name) + '" loading="lazy">' +
        '<div class="cname">' + esc(d.name) + '</div>' +
        '<div class="cmeta">' + esc((d.set && d.set.name) || '') + (d.rarity ? ' · ' + esc(d.rarity) : '') + '</div>' +
        '<div class="cprice">' + fmtUSD(pr.usd) + '<span class="eur">' + fmtEUR(pr.eur) + '</span></div>' +
        '<button class="toggle-btn ' + (owned ? 'owned' : 'need') + '" data-card="' + esc(d.id) + '" data-dex="' + dex + '">' +
        (owned ? '✓ Owned' : 'Need') + '</button></div>';
    });
    h += '</div><p class="view-sub" style="margin-top:10px">' + cards.length + ' cards · prices: TCGplayer market USD, Cardmarket avg EUR.</p>';
    list.innerHTML = h;
    list.querySelectorAll('[data-card]').forEach(function (btn) {
      btn.addEventListener('click', function () { toggleDetailCard(btn, s); });
    });
  }).catch(function (err) {
    var list = $('#tcgList');
    if (list) list.innerHTML = '<p class="error-note">Could not load cards from TCGdex (' + esc(err.message) + '). Check your connection and try again.</p>';
  });
}
function toggleDetailCard(btn, species) {
  var cardId = btn.getAttribute('data-card');
  var existing = null;
  state.entries.forEach(function (e) { if (e.card_id === cardId) existing = e; });
  if (existing) {
    toggleEntry(existing.id);
    var owned = existing.owned;
    btn.textContent = owned ? '✓ Owned' : 'Need';
    btn.className = 'toggle-btn ' + (owned ? 'owned' : 'need');
    btn.closest('.tcg-card').classList.toggle('owned', owned);
    return;
  }
  // Not in the import yet — add it as a tracked TCG card.
  tcgCardDetail(cardId).then(function (d) {
    var pr = priceFromDetail(d);
    var e = {
      id: 'TCG Cards::' + cardId, tab: 'TCG Cards', row: 0,
      pokemon: species.display, variant: null, region: null,
      tcg_card: d.name, image_url: (d.image || '') + '/high.webp',
      card_id: cardId, dex: species.id, owned: true,
      price_usd: pr.usd, price_eur: pr.eur
    };
    state.entries.push(e);
    saveState();
    updateProgress();
    renderDrawer();
    btn.textContent = '✓ Owned';
    btn.className = 'toggle-btn owned';
    btn.closest('.tcg-card').classList.add('owned');
    toast('Added ' + d.name + ' to your collection');
  }).catch(function () { toast('Could not add that card right now'); });
}
function closeDetail() {
  $('#detailModal').classList.add('hidden');
  document.body.style.overflow = '';
  render();
}

/* ---------- card search ---------- */
function openCardSearch(q) {
  currentView = { kind: 'cardsearch', q: q };
  render();
  window.scrollTo(0, 0);
}
function renderCardSearch(view, q) {
  view.innerHTML = '<h2 class="view-title">TCG cards: “' + esc(q) + '”</h2>' +
    '<p class="view-sub">Matching cards from TCGdex.</p>' +
    '<div id="csList"><p class="loading">Searching…</p></div>';
  $('#resultCount').textContent = '';
  fetch(TCG + '/cards?name=' + encodeURIComponent(q)).then(function (r) {
    if (!r.ok) throw new Error('TCGdex search failed (HTTP ' + r.status + ')');
    return r.json();
  }).then(function (list) {
    var box = $('#csList');
    if (!box) return;
    if (!list.length) { box.innerHTML = '<p class="empty-note">No cards match that search.</p>'; return; }
    var shown = list.slice(0, 60);
    var h = '<div class="card-grid">';
    shown.forEach(function (c) {
      h += '<div class="tcg-card" data-cs="' + esc(c.id) + '">' +
        '<img src="' + esc((c.image || '') + '/low.webp') + '" alt="' + esc(c.name) + '" loading="lazy">' +
        '<div class="cname">' + esc(c.name) + '</div>' +
        '<div class="cmeta">' + esc(c.id) + '</div>' +
        '<div class="cprice">…</div></div>';
    });
    h += '</div>';
    if (list.length > 60) h += '<p class="view-sub" style="margin-top:10px">Showing 60 of ' + list.length + ' matches — narrow your search to see more.</p>';
    box.innerHTML = h;
    // Fill in set + price for each, in batches.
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
          if (price) price.innerHTML = fmtUSD(pr.usd) + '<span class="eur">' + fmtEUR(pr.eur) + '</span>';
          el.addEventListener('click', function () {
            var dex = (d.dexId && d.dexId[0]) || null;
            if (dex) openDetail(dex); else toast('No Pokédex number for that card');
          });
          el.style.cursor = 'pointer';
        });
        nextBatch();
      });
    }
    nextBatch();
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
      state = { version: 1, importedAt: new Date().toISOString(), entries: entries };
      saveState();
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
  $('#drawerClose').addEventListener('click', closeDrawer);
  $('#backdrop').addEventListener('click', closeDrawer);
  $('#detailClose').addEventListener('click', closeDetail);
  $('#detailModal').addEventListener('click', function (ev) { if (ev.target === this) closeDetail(); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { closeDetail(); closeDrawer(); } });
  $('#search').addEventListener('input', function (ev) {
    query = ev.target.value;
    if (currentView.kind !== 'home') currentView = { kind: 'home' };
    render();
  });
  $('#cardSearchBtn').addEventListener('click', function () { openCardSearch(query.trim()); });
  document.querySelectorAll('#filterRow .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      document.querySelectorAll('#filterRow .chip').forEach(function (c) { c.classList.remove('active'); });
      chip.classList.add('active');
      filter = chip.getAttribute('data-filter');
      if (currentView.kind !== 'home') currentView = { kind: 'home' };
      render();
    });
  });
  $('#exportBtn').addEventListener('click', function () { closeDrawer(); exportBackup(); });
  $('#importBtn').addEventListener('click', function () { $('#importFile').click(); });
  $('#importFile').addEventListener('change', function (ev) {
    if (ev.target.files && ev.target.files[0]) importBackup(ev.target.files[0]);
    ev.target.value = '';
  });
  $('#resetBtn').addEventListener('click', function () {
    if (!confirm('Reset your collection to the sheet import? Any toggles you made in the app will be lost.')) return;
    try { localStorage.removeItem(LS_STATE); } catch (e) {}
    location.reload();
  });

  Promise.all([loadJson('data/species.json'), loadJson('data/collection.json')]).then(function (res) {
    SPECIES = res[0];
    var collection = res[1];
    NEEDS_REVIEW = collection.needs_review || [];
    var raw = null;
    try { raw = localStorage.getItem(LS_STATE); } catch (e) {}
    if (raw) {
      try { state = JSON.parse(raw); } catch (e) { state = null; }
    }
    if (!state || !Array.isArray(state.entries)) seedState(collection);
    updateProgress();
    renderDrawer();
    render();
  }).catch(function (err) {
    $('#view').innerHTML = '<p class="error-note">Could not load app data (' + esc(err.message) + '). Reload to try again.</p>';
  });
}

init();
