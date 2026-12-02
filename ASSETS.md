# Assets — provenance

Verdant Terrace uses **no external assets**. Everything the player sees
and hears is generated at runtime from the TypeScript sources in `src/`:

- **Visuals:** 100% procedural HTML5 Canvas 2D drawing in
  `src/StorybookRenderer.ts` — terraced stone walls, plank beds, soil
  furrows, six original herbs (Sunpetal, Moonberry, Dewleaf, Emberroot,
  Frostfern, Starbloom) across four growth phases, the gardener with a
  copper watering can, seasonal backgrounds, weather particles (petals,
  fireflies, falling leaves, rain, snow, mist), and the full HUD. No
  image files, sprites, fonts, or CDN resources are loaded; the only
  typeface named is the system serif stack (Georgia), which ships with
  the operating system.
- **Audio:** 100% procedural Web Audio API synthesis in
  `src/SynthAudio.ts` — watering, digging, planting, weed-pulling,
  harvesting, coins, order chimes, a day bell, and a pentatonic ambient
  music loop. No audio files.
- **Text and names:** all titles, herb names, client names, and flavour
  text were written for this entry.

The compiled game in `game/` therefore makes zero network requests and
runs fully offline from `game/index.html`.
