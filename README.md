# Verdant Terrace — 6 Herbs, 4 Seasons, 12 Apothecary Orders

[![make.fun](https://make.fun/badge/best-gardening-game-20261201-2200.svg)](https://make.fun/bounty/best-gardening-game-20261201-2200)
[![rank](https://make.fun/badge/best-gardening-game-20261201-2200/Riial/makefun-best-gardening-game-20261201-2200-v4/rank.svg)](https://make.fun/bounty/best-gardening-game-20261201-2200)
[![reward](https://make.fun/badge/best-gardening-game-20261201-2200/Riial/makefun-best-gardening-game-20261201-2200-v4/reward.svg)](https://make.fun/bounty/best-gardening-game-20261201-2200)

A cozy top-down gardening game on a stone-walled terrace, drawn in a warm
storybook style. Plant six original herbs, keep the soil wet, pull the
weeds, and fulfil twelve apothecary orders before three of them expire.

## How to play

- **Move:** WASD / arrow keys, or click a plot to walk there and act.
- **Use tool:** E or Space — plant, water, pull weeds, harvest, refill the
  can at the rain barrel or stone well, unlock stone-locked beds.
- **Seeds:** keys 1–6 or click the seed pouch. Hover a slot for grow time
  and sell price.
- **Shop:** Tab or B — seeds, can upgrades (1 plot → 3 in a row → whole
  bed), bigger can belly, new beds, sell the crate, deliver orders.
- **Next day:** N or the NEXT DAY button. Soil moisture and growth carry
  over; weather and the season wheel turn.
- **Win:** fulfil 12 apothecary orders. **Lose:** 3 orders expire.
  Score = coins earned + 100 per fulfilled order.

Each herb favours one season (×1.5 growth) and struggles in another
(×0.6): Sunpetal loves Spring, Emberroot Summer, Moonberry and Starbloom
Autumn, Frostfern Winter. Light Rain waters every bed; Morning Mist feeds
slow roots; Sunny days dry the soil by dusk. Plants pass through four
visible phases — Planted, Sprout, Blooming, Harvest-Ready — and weeds
sprout on rested plots until you pull them.

## Run it

Open `game/index.html` in a desktop browser. The game is 100% offline:
no network requests, no external fonts, images, or audio — every visual
is procedural Canvas 2D and every sound is synthesized with the Web
Audio API. A static server also works: `node serve.ts`.

## Source map

- `src/SeasonCalendar.ts` — 4 seasons × 7 days, weather tables, growth
  multipliers, palettes and ambient kinds.
- `src/GardenBedManager.ts` — 8 stone-and-wood beds × 6 plots, soil
  moisture, weeds, the four growth phases, species table.
- `src/WateringSystem.ts` — copper can levels and capacity, droplet and
  ripple particles, refill points.
- `src/InventoryEconomy.ts` — seeds, harvest crate, coins, apothecary
  orders with deadlines, win/lose and score.
- `src/StorybookRenderer.ts` — layered Canvas 2D renderer: cached
  seasonal background, beds and plants with wind sway and pollen, the
  gardener and copper can, seasonal light and particles, full HUD.
- `src/SynthAudio.ts` — procedural SFX (water, dig, plant, weed,
  harvest, coin, order, day bell) and a pentatonic ambient loop.
- `src/Rng.ts` — seeded SplitMix32 RNG with forked streams, so a given
  `?seed=` reproduces the same garden.
- `src/main.ts` — game loop, hybrid keyboard/mouse controls, shop,
  deterministic screenshot staging (`?shot=spring|shop|autumn|rain`).

`playtest.mjs` drives the full loop in headless Chromium (plant → water
→ weed → harvest → deliver → sell → upgrade → seasons → win/lose) with
26 checks; `shots-run.mjs` captures the four curated screenshots.
TypeScript sources compile with `tsc -p tsconfig.json` into `game/src/`.

## License

MIT — see `LICENSE`. All art and audio are original and procedural;
see `ASSETS.md`.
