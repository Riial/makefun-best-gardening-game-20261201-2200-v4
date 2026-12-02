// Rng.ts — one seeded random stream for the whole game.
// Every system that makes a choice (weather, weeds, orders, particles)
// draws from a stream derived from the run seed, so one seed always
// reproduces one garden: bugs replay, screenshots stage exactly, and
// the playtest bot can assert transitions instead of hoping for them.
/** SplitMix32: tiny, fast, good enough for weather and weeds. */
export function makeRng(seed) {
    let state = seed >>> 0;
    const next = () => {
        state = (state + 0x9e3779b9) >>> 0;
        let z = state;
        z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
        z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
        z = z ^ (z >>> 15);
        return (z >>> 0) / 4294967296;
    };
    const rng = {
        next,
        int: (min, max) => min + Math.floor(next() * (max - min + 1)),
        chance: (p) => next() < p,
        pick: (items) => items[Math.floor(next() * items.length)],
        fork: (tag) => makeRng((seed ^ Math.imul(tag + 1, 0x85ebca6b)) >>> 0),
    };
    return rng;
}
/** Stable hash of a string, for per-plot variation (sway phase, stone shapes). */
export function hashString(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
/** A tiny value-noise sampler: smooth random in [0,1) over integer lattice points. */
export function latticeNoise(seed, x, y) {
    let h = (seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
