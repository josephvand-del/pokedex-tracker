# Holo Pattern Index — Audit (v9, 2026-12-07)

Source of truth: `data/holo-patterns.json` (full index, 5,517 cards).
Runtime lookup the app loads: `data/holo-masks.json` (1,012 app cards, 1,271 finish masks;
generated from the full index — see `build-holo-index.py` notes in this file's footer).
Malie export version: `v0.1.9.13` (index fetched 2026-12-07).

## What the index is

For every card, by TCGdex set + number, the index records which foil/holo pattern
belongs to it — per finish — with the foil type, the mask kind, the mask source,
and the mask URL. The app reads the runtime index and layers the real mask on the
base card image when the selected finish has one. A finish with no entry renders
the real base image with the finish badge/label only — no fake pattern, no overlay.

Mask sources:
- **Malie.io** — TCGL export, free, no key. `images.tcgl.png.foil` is a
  per-card **luminance mask** (grayscale: dark = no foil, light = foil;
  alpha is always 255, so CSS must use `mask-mode: luminance`).
  Covers SV + Mega era (32 sets, 8,792 cards, 6,248 with foil).
- **poke-holo** — SWSH era + 151, masks scraped from Malie/PTCG Live and
  upscaled, hosted on `poke-holo.b-cdn.net`. The mask is an **alpha mask**
  (alpha 0 = no foil, 255 = foil; CSS uses `mask-mode: alpha`), and the
  paired `foils/…` webp is the per-card foil texture (the real pattern),
  used as the overlay's background. Coverage was verified by HEAD-checking
  each constructed URL — only URLs that returned HTTP 200 are in the index.

## Coverage summary (app cards)

App (card, finish) pairs in `data/collection.json`: **3,168**.
- With a real mask: **1,271** (40% of all pairs).
- Badge-only (no mask): **1,897** (60%).

Foil finishes only (excluding `normal`, which correctly has no mask —
a normal card is not foil): **2,010 pairs, 1,271 masked (63%), 739 badge-only (37%)**.

### By finish

| Finish | Total | Masked | Badge-only |
|---|---|---|---|
| normal | 1,158 | 0 | 1,158 (correct — not foil) |
| reverse-holofoil | 1,230 | 933 | 297 |
| holofoil | 431 | 182 | 249 |
| pokeball-pattern | 62 | 61 | 1 |
| masterball-pattern | 61 | 61 | 0 |
| cosmos-holo | 48 | 29 | 19 |
| cardmarket | 108 | 0 | 108 |
| 1st-edition-holofoil | 18 | 0 | 18 |
| unlimited-holofoil | 19 | 0 | 19 |
| 1st-edition | 16 | 0 | 16 |
| unlimited | 2 | 0 | 2 |
| trick-or-trade-2024 | 9 | 0 | 9 |
| 30th-anniversary | 1 | 0 | 1 |
| loveball-pattern | 3 | 3 | 0 |
| quickball-pattern | 2 | 2 | 0 |

### By era (foil finishes only)

| Era | Source | Total | Masked | Badge-only |
|---|---|---|---|---|
| SV / Mega | Malie | 955 | 932 (98%) | 23 |
| Sword & Shield | poke-holo | 590 | 339 (57%) | 251 |
| Sun & Moon | — | 161 | 0 (0%) | 161 |
| XY | — | 164 | 0 (0%) | 164 |
| Base / Neo / e-Series | — | 77 | 0 (0%) | 77 |
| Black & White | — | 13 | 0 (0%) | 13 |
| Other (incl. Pocket) | — | 50 | 0 (0%) | 50 |

### By set (top sets, all finishes)

| Set | Total | Masked |
|---|---|---|
| sv08 (Surging Sparks) | 80 | — |
| me01 (Mega Evolution) | 76 | — |
| swsh4.5sv (Shining Fates Shiny Vault) | 173 | 0 (cardmarket finish, no poke-holo mask) |
| xy12 (Evolutions) | 75 | 0 |
| sm1 (Sun & Moon) | 34 | 0 |

(Full per-set table is in the coverage data; the era table above is the
authoritative summary. Sets in SV/Mega and SWSH are the only ones with masks.)

## No-mask list (foil finishes, 739 pairs)

### SV / Mega — 23 pairs (edge cases, all verified in Malie)

These are cards where the app lists a finish that has **no corresponding foil
printing in Malie** — the card was never printed with that foil, so there is
no real mask to show. Badge-only is the correct rendering.

- `me02-001` Oddish, `me02-002` Gloom — cosmos-holo listed, but Malie has
  only NonFoil + Reverse for these Commons.
- `me02.5-001` — pokeball-pattern listed, no pattern entry in Malie.
- `mep-045` Popplio — 30th-anniversary promo; no Malie entry.
- `sv02-013` Sprigatito, `sv03-026` Charmander — holofoil listed, but Malie
  has only NonFoil + Reverse (Commons, no holo print).
- `sv02-075`, `sv03-017`, `sv03.5-063`, `sv03.5-064`, `sv04-132`,
  `sv05-079`, `sv06-060`, `sv09-135` — cosmos-holo listed, no COSMOS or
  holo entry in Malie for these cards.
- Trick or Trade 2024 (9): `sv03-130`, `sv04-023`, `sv04-077`, `sv04-078`,
  `sv05-139`, `sv06-021`, `sv06-022`, `sv06-096`, `sv06-111` — Halloween
  promo reprints; Malie has no separate entry for the stamped print.

### SWSH — 251 pairs

- **holofoil, 141**: poke-holo hosts a mask for only 31 of the app's 215
  SWSH holofoil cards (`holo_swholo` pattern). The other 141 return HTTP 404
  for every pattern tried (`holo_swholo`, `holo_cosmos`, `etched_swsecret`,
  plus spot-checks of `holo`, `swholo`, `galaxy`). They are genuinely not
  on the poke-holo CDN, so they are badge-only.
- **cardmarket, 108**: Shining Fates Shiny Vault (`swsh4.5sv`). No poke-holo
  mask exists for these under any tried pattern (`holo_swholo`,
  `holo_reverse`, `shiny`). Badge-only.
- **cosmos-holo, 2**: no `holo_cosmos` file on the CDN. Badge-only.
- **reverse-holofoil, 0 missing**: all 321 SWSH reverse-holo cards verified
  (100%). The `holo_reverse` pattern is consistent across every SWSH set.

### Older eras — all badge-only (no mask source)

- Sun & Moon (161 foil pairs), XY (164), Base/Neo/e-Series (77),
  Black & White (13), Other/Pocket (50). Malie covers SV/Mega only and
  states SWSH expansions were "hoped for" but are not in the export;
  poke-holo covers SWSH + 151 only. There is no verified per-card mask
  source for these eras, so every card there renders badge-only.
  (Malie's frozen PTCGO archive, `rotom.v4.json`, was not used: it is a
  different, older format, frozen at the 2023-03-31 PTCGO sunset, and its
  foil data was not verified for this index.)

## Correctness spot-checks

Verified by name/number matching (not assumed):

- **Set-key mapping TCGdex → Malie**: `me01→me1`, `sv03.5→sv3-5`,
  `sv08.5→sv8-5`, `sv10.5w→rsv10-5` (White Flare), `sv10.5b→zsv10-5`
  (Black Bolt), `mep→mebsp`, `svp→svbsp`, `me02.5→me2-5`. Each confirmed
  by matching card names/numbers (e.g. `sv10.5b-034` Zekrom ex is in
  `zsv10-5` #034; `sv10.5w-006` Deerling is in `rsv10-5` #006;
  `mep-025` Mega Kangaskhan ex is in `mebsp` #025).
- **Reverse holo = FLAT_SILVER / REVERSE**: 3,302 Malie entries; the foil
  PNG for Bulbasaur `me1-001` reverse was downloaded and confirmed to be a
  real per-card luminance mask (artwork window dark = 22, frame light = 228),
  367×512, composited and inspected.
- **Holo = SUN_PILLAR / SV_HOLO / COSMOS (mask HOLO)**: 1,691 Malie entries.
- **Etched (ultra/secret) = SV_ULTRA / RAINBOW / ACE_FOIL / SV_ULTRA_SCODIX
  (mask ETCHED)**: 1,215 Malie entries; mapped to the app's `holofoil`
  finish (the holo treatment for those cards).
- **Poké Ball / Master Ball**: Malie `sph`/`mph` cardID suffixes and
  `PokeBall`/`MasterBall` in the longFormID (foil type RAINBOW, mask ETCHED).
  Verified on Prismatic Evolutions Exeggcute `sv08.5-001` (four entries:
  std, ph, sph, mph). 61/62 pokeball and 61/61 masterball app finishes masked.
- **Love Ball / Quick Ball**: Malie `ph2` second reverse-holo entries
  (FLAT_SILVER, REVERSE) in Ascended Heroes (`me2-5`); e.g. Beautifly
  `me02.5-013` has `_ph` and `_ph2`. Mapped to the app's
  `loveball-pattern` / `quickball-pattern` (3/3 and 2/2 masked).
- **SWSH reverse holo**: 321/321 verified by HTTP 200 on the constructed
  poke-holo URL (`{set}/foils/upscaled/{NNN}_foil_holo_reverse_2x.webp`).
- **SWSH holo**: only `holo_swholo` verified (31 cards); `holo_cosmos`
  verified for 3 cosmos cards; `etched_swsecret` for 10 secret/amazing rares
  in the gist. All other SWSH holofoil cards 404 on every tried pattern.
- **Era separation**: Malie masks are SV/Mega only; poke-holo masks are
  SWSH only. No SV mask is ever applied to a SWSH card or vice versa —
  the index keys masks by (set, number) and the app resolves by the card's
  own TCGdex set, so a neighbouring era's pattern cannot leak across.

## Mismatches found and how they were resolved

1. **App `cosmos-holo` vs Malie `COSMOS` foil type.** The app lists
   `cosmos-holo` for cards whose Malie foil type is `SV_HOLO` (e.g. Keldeo
   `me04-019`), not `COSMOS`. Malie's `COSMOS` type is a narrower set
   (mostly promos/alternate arts in `svalt`/`svbsp`/`mebsp`). Resolution:
   the index maps `COSMOS` → `cosmos-holo`, and the runtime resolver falls
   back `cosmos-holo` → `holofoil` (the regular holo mask). The foil
   *areas* (mask shape) are the same holo shape; only the pattern texture
   differs, and the app does not draw a pattern for Malie cards. This
   raised cosmos-holo coverage from 4 to 29 of 48.
2. **App lists finishes with no real foil printing.** See the SV/Mega
   edge-case list above (e.g. Common Sprigatito `sv02-013` listed as
   `holofoil`, but Malie has only NonFoil + Reverse). These are recorded
   as no-mask (badge-only), not given a borrowed mask from another finish.
3. **Malie `me7` is empty (0 cards).** Not yet released; excluded from
   the index. No card maps to it.
4. **Unmapped Malie sets** (`me5-5` 30th Celebration, `me6` Delta Reign,
   `svalt`, `sve`, `mealt`, `mee`, `me5-5m`): 476 cards with no TCGdex
   set id in the app. They are included in the full index under their
   Malie set key (e.g. `me5-5-001`) so the index covers every Malie card,
   but the app has no cards from those sets, so they do not affect runtime.
5. **poke-holo gist is only a sample (88 cards, 28 masks).** Expanded to
   339 verified SWSH masks by constructing URLs from the confirmed
   filename patterns and HEAD-checking each one. Only HTTP 200 URLs
   entered the index.
6. **Mask mode differs by source.** Malie `foil.png` is a luminance mask
   (alpha always 255); poke-holo mask is an alpha mask. The app uses
   `mask-mode: luminance` for Malie and `mask-mode: alpha` for poke-holo.
   Using the wrong mode would show the foil everywhere (Malie) or nowhere.
7. **`swsh10.5` = Pokémon GO (`pgo`)**, `swsh3.5` = Champion's Path
   (`swsh35`), `swsh4.5` = Shining Fates (`swsh45`),
   `swsh12.5` = Crown Zenith (`swsh12pt5`). Verified by HTTP 200 on
   constructed URLs for cards in those sets.
8. **TCGdex `swsh4.5sv` numbers carry an `SV` prefix** (e.g. `SV058`);
   poke-holo URLs use the bare digits (`058`). The verifier strips the
   prefix and zero-pads to 3 digits. Shiny Vault still has no mask
   (see above).

## Files

- `data/holo-patterns.json` — full index (5,517 cards: every Malie card
  fetched + every app card with a mask). Source of truth.
- `data/holo-masks.json` — compact runtime lookup (1,012 app cards),
  generated from the full index. The app loads this file.
- This file — audit report.

## How the index was built (reproducible)

1. Fetched `https://cdn.malie.io/file/malie-io/tcgl/export/index.json`
   (v0.1.9.13) and all 32 en-US per-set JSONs (~20 MB) with curl.
2. Grouped Malie entries by (set, collector number); derived the app
   finish from the cardID suffix (`std`/`ph`/`ph2`/`sph`/`mph`) and the
   longFormID (`PokeBall`/`MasterBall`/`COSMOS`), plus the foil
   `type`/`mask`. Recorded the png foil URL as the mask URL.
3. Fetched the poke-holo gist mapping and HEAD-verified every constructed
   SWSH foil/mask URL (1,047 checks; 339 verified). Only HTTP 200 pairs
   entered the index.
4. Resolved every app (card_id, finish) pair against the index with the
   alias rules (loveball/quickball → `ph2`; cosmos-holo → holofoil
   fallback) and wrote the runtime lookup + this audit.
