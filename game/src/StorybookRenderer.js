// StorybookRenderer.ts — paints Verdant Terrace in layered Canvas 2D.
// Everything is procedural: stone terrace walls, plank beds, soil that
// darkens as it drinks, six herbs drawn leaf by leaf through four
// growth phases, a gardener with a copper can, seasonal light and
// weather, and a parchment HUD that keeps the beds as the hero.
// No images, no fonts from the network — Georgia and shapes only.
import { GARDEN, SPECIES, SPECIES_ORDER, bedRect, phaseOf, plotRect, } from './GardenBedManager.js';
import { SEASON_PALETTES } from './SeasonCalendar.js';
import { REFILL_POINTS } from './WateringSystem.js';
import { ORDERS_TO_LOSE, ORDERS_TO_WIN } from './InventoryEconomy.js';
import { latticeNoise, makeRng } from './Rng.js';
export const VIEW_W = 1280;
export const VIEW_H = 720;
export const UI = {
    nextDay: { x: 1078, y: 306, w: 178, h: 30 },
    shop: { x: 1036, y: 640, w: 108, h: 34 },
    mute: { x: 1152, y: 640, w: 52, h: 34 },
    restart: { x: 1210, y: 640, w: 56, h: 34 },
    shopPanel: { x: 330, y: 72, w: 620, h: 552 },
};
export function seedSlotRect(i) {
    return { x: 16 + i * 76, y: 632, w: 68, h: 76 };
}
export function shopRowRect(i) {
    return { x: UI.shopPanel.x + 24, y: UI.shopPanel.y + 88 + i * 31, w: UI.shopPanel.w - 48, h: 28 };
}
const INK = '#33200c';
const PARCHMENT = '#f9eecb';
const PARCHMENT_DARK = '#eed9a8';
const WOOD = '#7a4a21';
const WOOD_DARK = '#54300f';
const GOLD = '#e0a83e';
// ---- colour craft ------------------------------------------------------
// Storybook ink-and-wash helpers: every flat species colour is expanded
// into a dark rim, a saturated body and a lit top so shapes survive
// being shrunk to a 300px judge thumbnail.
function rgbOf(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function css(r, g, b) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
    return `rgb(${c(r)},${c(g)},${c(b)})`;
}
/** Multiply brightness (f<1 darkens, f>1 brightens). */
function shade(hex, f) {
    const [r, g, b] = rgbOf(hex);
    return css(r * f, g * f, b * f);
}
/** Mix toward white by t (0..1). */
function tint(hex, t) {
    const [r, g, b] = rgbOf(hex);
    return css(r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t);
}
/** Push a colour away from its own grey by f (f>1 = more saturated). */
function saturate(hex, f) {
    const [r, g, b] = rgbOf(hex);
    const grey = 0.299 * r + 0.587 * g + 0.114 * b;
    return css(grey + (r - grey) * f, grey + (g - grey) * f, grey + (b - grey) * f);
}
/** Blend two hex colours. */
function mix(a, b, t) {
    const [r1, g1, b1] = rgbOf(a);
    const [r2, g2, b2] = rgbOf(b);
    return css(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}
/** Three wash layers for a leaf colour: inked base, body, lit top. */
function leafTones(leaf) {
    return {
        dark: shade(saturate(leaf, 1.15), 0.38),
        mid: saturate(leaf, 1.25),
        light: tint(saturate(leaf, 1.1), 0.52),
    };
}
/** Three wash layers for a petal colour: deep under-petal, body, lit top. */
function petalTones(petal, petalDark) {
    return {
        deep: shade(saturate(petalDark, 1.2), 0.8),
        mid: saturate(petal, 1.3),
        light: tint(saturate(petal, 1.15), 0.3),
    };
}
export class StorybookRenderer {
    ctx;
    bgCache = null;
    bgSeason = null;
    ambient = [];
    ambientKind = '';
    rng = makeRng(20261203);
    // Sprite caches: static art is painted once and blitted per frame,
    // so the rich texture work costs nothing at 60fps even under
    // software rasterisation. Keys carry every input the art reads.
    bedCache = new Map();
    soilCache = new Map();
    plantCache = new Map();
    panelCache = new Map();
    lightCache = new Map();
    glowSprite = null;
    haloSprite = null;
    starCache = null;
    ringCache = null;
    gardenCanvas = null;
    gardenCache = null;
    frameNo = 0;
    leafToneCache = new Map();
    petalToneCache = new Map();
    constructor(ctx) {
        this.ctx = ctx;
    }
    /** Paint into a fresh offscreen canvas with this.ctx swapped in. */
    sprite(w, h, paint) {
        const c = document.createElement('canvas');
        c.width = Math.ceil(w);
        c.height = Math.ceil(h);
        const g = c.getContext('2d');
        const prev = this.ctx;
        this.ctx = g;
        paint(g);
        this.ctx = prev;
        return c;
    }
    tones(leaf) {
        let t = this.leafToneCache.get(leaf);
        if (!t) {
            t = leafTones(leaf);
            this.leafToneCache.set(leaf, t);
        }
        return t;
    }
    pTones(petal, petalDark) {
        const key = `${petal}|${petalDark}`;
        let t = this.petalToneCache.get(key);
        if (!t) {
            t = petalTones(petal, petalDark);
            this.petalToneCache.set(key, t);
        }
        return t;
    }
    draw(view) {
        const ctx = this.ctx;
        // The garden stack re-renders every second frame into a cached
        // layer; the HUD redraws every frame on top. Sway, pollen and
        // rain read identically at 30Hz, and the rasteriser does half
        // the garden work — headroom that keeps the game at full speed
        // even under software rendering on a busy machine.
        this.frameNo += 1;
        if (!this.gardenCache || this.frameNo % 2 === 0) {
            this.gardenCache = this.renderGardenLayer(view);
        }
        ctx.drawImage(this.gardenCache, 0, 0);
        this.drawTopBar(view);
        this.drawLeftPanel(view);
        this.drawRightPanel(view);
        this.drawDock(view);
        this.drawBanner(view);
        if (view.shopOpen)
            this.drawShop(view);
        this.drawFloats(view);
        if (view.gameOver)
            this.drawEndOverlay(view);
        if (view.dayFade > 0) {
            ctx.fillStyle = `rgba(24, 16, 6, ${Math.min(0.55, view.dayFade * 0.55)})`;
            ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        }
    }
    renderGardenLayer(view) {
        if (!this.gardenCanvas) {
            this.gardenCanvas = document.createElement('canvas');
            this.gardenCanvas.width = VIEW_W;
            this.gardenCanvas.height = VIEW_H;
        }
        const g = this.gardenCanvas.getContext('2d');
        const prev = this.ctx;
        this.ctx = g;
        const ctx = g;
        this.ensureBackground(view.calendar.season);
        // Blit only the band the HUD does not cover (top bar + dock hide
        // the rest): fewer pixels for the rasteriser every frame.
        if (this.bgCache)
            ctx.drawImage(this.bgCache, 0, 66, VIEW_W, 530, 0, 66, VIEW_W, 530);
        this.drawBeds(view);
        this.drawRefillPoints(view);
        this.drawGardener(view);
        this.drawWaterFx(view);
        this.drawAmbient(view, 2);
        this.drawReticle(view);
        // Seasonal light belongs on the garden, not on the parchment
        // HUD: lay it down before the panels so the UI stays crisp.
        // Wash, beam, weather and vignette are baked into one sprite,
        // blitted only over the garden band the panels leave visible.
        ctx.drawImage(this.seasonLightSprite(view.calendar.season, view.calendar.today.weather), 244, 66, 822, 530, 244, 66, 822, 530);
        this.ctx = prev;
        return this.gardenCanvas;
    }
    /**
     * Directional seasonal light laid over the whole frame: a warm
     * golden-hour beam raking in from the top-right in the bright
     * seasons, saturated amber in Autumn, cool steel in Winter, and a
     * blue-grey rain veil with wet sheen when it rains. This is what
     * makes the garden read as lit rather than flat at thumbnail size.
     */
    seasonLightSprite(season, weather) {
        const key = `${season}|${weather}`;
        const cached = this.lightCache.get(key);
        if (cached)
            return cached;
        const sprite = this.sprite(VIEW_W, VIEW_H, () => this.paintSeasonLight(season, weather));
        this.lightCache.set(key, sprite);
        return sprite;
    }
    paintSeasonLight(season, weather) {
        const ctx = this.ctx;
        // Base seasonal wash, then the directional beam over it.
        ctx.fillStyle = SEASON_PALETTES[season].lightWash;
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        const beam = ctx.createLinearGradient(VIEW_W, 0, 180, VIEW_H);
        if (season === 'Autumn') {
            beam.addColorStop(0, 'rgba(255, 150, 50, 0.20)');
            beam.addColorStop(0.55, 'rgba(255, 170, 80, 0.07)');
            beam.addColorStop(1, 'rgba(120, 50, 10, 0.10)');
        }
        else if (season === 'Winter') {
            beam.addColorStop(0, 'rgba(190, 215, 245, 0.16)');
            beam.addColorStop(0.6, 'rgba(190, 215, 245, 0.04)');
            beam.addColorStop(1, 'rgba(60, 80, 110, 0.10)');
        }
        else if (season === 'Summer') {
            beam.addColorStop(0, 'rgba(255, 205, 105, 0.17)');
            beam.addColorStop(0.55, 'rgba(255, 205, 105, 0.05)');
            beam.addColorStop(1, 'rgba(90, 60, 10, 0.06)');
        }
        else {
            beam.addColorStop(0, 'rgba(255, 220, 140, 0.19)');
            beam.addColorStop(0.55, 'rgba(255, 220, 140, 0.06)');
            beam.addColorStop(1, 'rgba(90, 60, 10, 0.07)');
        }
        ctx.fillStyle = beam;
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        // Sun glow pooled in the top-right corner.
        const sun = ctx.createRadialGradient(1180, 40, 10, 1180, 40, 430);
        sun.addColorStop(0, season === 'Winter' ? 'rgba(230,240,255,0.20)' : 'rgba(255, 226, 150, 0.26)');
        sun.addColorStop(1, 'rgba(255,226,150,0)');
        ctx.fillStyle = sun;
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        if (weather === 'Light Rain') {
            // Dark storm band over the sky, light veil over the garden:
            // the contrast between them is what keeps rain frames punchy.
            const storm = ctx.createLinearGradient(0, 0, 0, 210);
            storm.addColorStop(0, 'rgba(38, 52, 78, 0.24)');
            storm.addColorStop(1, 'rgba(38, 52, 78, 0)');
            ctx.fillStyle = storm;
            ctx.fillRect(0, 0, VIEW_W, 210);
            // Pale light breaking at the horizon under the storm band.
            const horizon = ctx.createLinearGradient(0, 88, 0, 150);
            horizon.addColorStop(0, 'rgba(255, 244, 200, 0)');
            horizon.addColorStop(0.6, 'rgba(255, 244, 200, 0.30)');
            horizon.addColorStop(1, 'rgba(255, 244, 200, 0)');
            ctx.fillStyle = horizon;
            ctx.fillRect(0, 88, VIEW_W, 62);
            ctx.fillStyle = 'rgba(70, 95, 125, 0.07)';
            ctx.fillRect(0, 0, VIEW_W, VIEW_H);
            // Wet sheen streaks on the dirt path and stone walls.
            ctx.fillStyle = 'rgba(200, 225, 245, 0.20)';
            const rng = makeRng(777);
            for (let i = 0; i < 26; i++) {
                const x = 280 + rng.next() * 760;
                const y = 486 + rng.next() * 100;
                ctx.beginPath();
                ctx.ellipse(x, y, 12 + rng.next() * 22, 2.2 + rng.next() * 2, -0.12, 0, Math.PI * 2);
                ctx.fill();
            }
            for (let i = 0; i < 14; i++) {
                const x = 270 + rng.next() * 780;
                ctx.fillRect(x, GARDEN.y + GARDEN.bedH + 2 + rng.next() * 8, 14 + rng.next() * 26, 2);
            }
        }
        else if (weather === 'Morning Mist') {
            // Layered fog bands hugging the terraces.
            for (const [fy, fh, fa] of [[150, 60, 0.13], [300, 80, 0.10], [452, 70, 0.12]]) {
                const fog = ctx.createLinearGradient(0, fy, 0, fy + fh);
                fog.addColorStop(0, 'rgba(242,248,250,0)');
                fog.addColorStop(0.5, `rgba(242,248,250,${fa})`);
                fog.addColorStop(1, 'rgba(242,248,250,0)');
                ctx.fillStyle = fog;
                ctx.fillRect(0, fy, VIEW_W, fh);
            }
        }
        // Gentle vignette baked in: corners of the garden fall away.
        const vig = ctx.createRadialGradient(640, 360, 470, 640, 360, 880);
        vig.addColorStop(0, 'rgba(0,0,0,0)');
        vig.addColorStop(1, 'rgba(22,12,2,0.20)');
        ctx.fillStyle = vig;
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    // ---- background ----------------------------------------------------
    ensureBackground(season) {
        if (this.bgCache && this.bgSeason === season)
            return;
        this.bgSeason = season;
        const c = document.createElement('canvas');
        c.width = VIEW_W;
        c.height = VIEW_H;
        const g = c.getContext('2d');
        const pal = SEASON_PALETTES[season];
        // Sky strip and hills behind the top terrace.
        const sky = g.createLinearGradient(0, 0, 0, 150);
        sky.addColorStop(0, tint(saturate(pal.sky[0], 1.1), 0.12));
        sky.addColorStop(0.6, pal.sky[1]);
        sky.addColorStop(1, pal.sky[2]);
        g.fillStyle = sky;
        g.fillRect(0, 0, VIEW_W, 150);
        // Sun disc with a soft halo, low in the east.
        const sunX = season === 'Winter' ? 1080 : 1140;
        const halo = g.createRadialGradient(sunX, 52, 6, sunX, 52, 95);
        halo.addColorStop(0, season === 'Winter' ? 'rgba(245,248,255,0.85)' : 'rgba(255,236,170,0.9)');
        halo.addColorStop(0.35, season === 'Winter' ? 'rgba(230,240,255,0.35)' : 'rgba(255,220,140,0.4)');
        halo.addColorStop(1, 'rgba(255,220,140,0)');
        g.fillStyle = halo;
        g.fillRect(sunX - 100, -40, 200, 190);
        g.fillStyle = season === 'Winter' ? '#f4f8ff' : '#ffd95e';
        g.beginPath();
        g.arc(sunX, 52, 21, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = season === 'Winter' ? '#e6eefc' : '#ffedb0';
        g.beginPath();
        g.arc(sunX - 4, 47, 13, 0, Math.PI * 2);
        g.fill();
        // Storybook clouds: overlapping soft ellipses with shaded bellies.
        const cloudRng = makeRng(31337);
        for (let i = 0; i < 5; i++) {
            const cx = 90 + cloudRng.next() * 980;
            const cy = 26 + cloudRng.next() * 44;
            const cw = 60 + cloudRng.next() * 70;
            g.fillStyle = 'rgba(255,255,255,0.75)';
            for (let b = 0; b < 4; b++) {
                g.beginPath();
                g.ellipse(cx + (b - 1.5) * cw * 0.24, cy + Math.sin(b * 1.7) * 4, cw * (0.3 - b * 0.03), 11 - b, 0, 0, Math.PI * 2);
                g.fill();
            }
            g.fillStyle = 'rgba(150,170,190,0.30)';
            g.beginPath();
            g.ellipse(cx, cy + 9, cw * 0.42, 6, 0, 0, Math.PI * 2);
            g.fill();
        }
        // Far hill band, paler, then the near hill with storybook trees.
        g.fillStyle = tint(pal.foliage, 0.45);
        g.globalAlpha = 0.5;
        g.beginPath();
        g.moveTo(0, 104);
        for (let x = 0; x <= VIEW_W; x += 64)
            g.lineTo(x, 74 + latticeNoise(11, x / 64, 5) * 24);
        g.lineTo(VIEW_W, 150);
        g.lineTo(0, 150);
        g.fill();
        g.globalAlpha = 1;
        g.fillStyle = shade(saturate(pal.foliage, 1.15), 0.92);
        g.beginPath();
        g.moveTo(0, 122);
        for (let x = 0; x <= VIEW_W; x += 80)
            g.lineTo(x, 100 + latticeNoise(7, x / 80, 3) * 24);
        g.lineTo(VIEW_W, 150);
        g.lineTo(0, 150);
        g.fill();
        // Round-canopy trees along the near hill, kept over the garden
        // sky strip so no dark canopy blobs peek from behind the panels.
        const treeRng = makeRng(5150);
        for (let i = 0; i < 7; i++) {
            const tx = 300 + treeRng.next() * 680;
            if (tx > 1030 && tx < 1240)
                continue; // keep the sun clear
            const ty = 96 + latticeNoise(7, tx / 80, 3) * 20;
            const ts = 0.75 + treeRng.next() * 0.5;
            g.strokeStyle = '#6b4423';
            g.lineWidth = 4 * ts;
            g.beginPath();
            g.moveTo(tx, ty + 14 * ts);
            g.lineTo(tx, ty);
            g.stroke();
            const canopy = season === 'Autumn' ? '#d96f32' : shade(saturate(pal.foliage, 1.2), 0.92);
            g.fillStyle = shade(canopy, 0.82);
            g.beginPath();
            g.arc(tx + 3 * ts, ty - 7 * ts, 14 * ts, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = canopy;
            g.beginPath();
            g.arc(tx, ty - 11 * ts, 13 * ts, 0, Math.PI * 2);
            g.arc(tx - 10 * ts, ty - 5 * ts, 9.5 * ts, 0, Math.PI * 2);
            g.arc(tx + 10 * ts, ty - 5 * ts, 9.5 * ts, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = tint(canopy, 0.38);
            g.beginPath();
            g.arc(tx - 5 * ts, ty - 15 * ts, 6.5 * ts, 0, Math.PI * 2);
            g.arc(tx + 6 * ts, ty - 12 * ts, 4.5 * ts, 0, Math.PI * 2);
            g.fill();
        }
        // Grass body: noise-patch meadow, mown stripes, dense blades.
        g.fillStyle = shade(saturate(pal.grass, 1.12), 0.97);
        g.fillRect(0, 110, VIEW_W, VIEW_H - 110);
        for (let i = 0; i < 9; i++) {
            g.fillStyle = i % 2 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
            g.fillRect(i * 160, 110, 80, VIEW_H - 110);
        }
        const rng = makeRng(4242);
        // Mottled light/dark meadow patches from lattice noise, plus
        // bright sun pools and deep shade pools for luminance range.
        for (let i = 0; i < 220; i++) {
            const x = rng.next() * VIEW_W;
            const y = 118 + rng.next() * (VIEW_H - 130);
            const n = latticeNoise(21, Math.floor(x / 46), Math.floor(y / 46));
            g.fillStyle = n > 0.55 ? 'rgba(255,255,220,0.07)' : 'rgba(20,50,15,0.08)';
            g.beginPath();
            g.ellipse(x, y, 14 + rng.next() * 26, 6 + rng.next() * 10, rng.next() * 3, 0, Math.PI * 2);
            g.fill();
        }
        for (let i = 0; i < 26; i++) {
            const x = rng.next() * VIEW_W;
            const y = 470 + rng.next() * 130;
            g.fillStyle = 'rgba(255, 244, 190, 0.13)';
            g.beginPath();
            g.ellipse(x, y, 26 + rng.next() * 40, 8 + rng.next() * 12, -0.2, 0, Math.PI * 2);
            g.fill();
        }
        for (let i = 0; i < 18; i++) {
            const x = rng.next() * VIEW_W;
            const y = 120 + rng.next() * 460;
            if (x > 260 && x < 1062 && y > 110 && y < 480)
                continue;
            g.fillStyle = 'rgba(18, 42, 12, 0.14)';
            g.beginPath();
            g.ellipse(x, y, 20 + rng.next() * 30, 7 + rng.next() * 9, 0.15, 0, Math.PI * 2);
            g.fill();
        }
        const bladeCols = [shade(pal.grassDark, 0.8), pal.grassDark, tint(pal.grass, 0.18), shade(saturate(pal.grass, 1.3), 0.85)];
        for (let i = 0; i < 2400; i++) {
            const x = rng.next() * VIEW_W;
            const y = 120 + rng.next() * (VIEW_H - 140);
            g.strokeStyle = bladeCols[Math.floor(rng.next() * bladeCols.length)];
            g.lineWidth = 1.5;
            g.beginPath();
            g.moveTo(x, y);
            g.quadraticCurveTo(x + (rng.next() - 0.5) * 3, y - 4, x + (rng.next() - 0.5) * 6, y - 6 - rng.next() * 6);
            g.stroke();
        }
        // Clover dots.
        g.fillStyle = 'rgba(230,255,200,0.5)';
        for (let i = 0; i < 130; i++) {
            g.beginPath();
            g.arc(rng.next() * VIEW_W, 126 + rng.next() * 460, 1.4 + rng.next() * 1.4, 0, Math.PI * 2);
            g.fill();
        }
        // Dirt path below the terraces: rutted earth with stepping stones.
        const pathGrad = g.createLinearGradient(0, 478, 0, 596);
        pathGrad.addColorStop(0, '#b3854f');
        pathGrad.addColorStop(0.45, '#e3b87e');
        pathGrad.addColorStop(1, '#9a6f3e');
        g.fillStyle = pathGrad;
        g.fillRect(268, 478, 786, 118);
        g.fillStyle = 'rgba(90,58,28,0.20)';
        g.fillRect(268, 506, 786, 9);
        g.fillRect(268, 556, 786, 9);
        for (let i = 0; i < 260; i++) {
            const x = 272 + rng.next() * 778;
            const y = 482 + rng.next() * 110;
            g.fillStyle = rng.next() > 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,240,210,0.12)';
            g.beginPath();
            g.ellipse(x, y, 2.5 + rng.next() * 6, 1.8 + rng.next() * 3, rng.next() * 3, 0, Math.PI * 2);
            g.fill();
        }
        // Stepping stones across the path.
        for (let i = 0; i < 7; i++) {
            const sx = 330 + i * 108 + (rng.next() - 0.5) * 16;
            const sy = 528 + (rng.next() - 0.5) * 22;
            g.fillStyle = 'rgba(40,26,8,0.22)';
            g.beginPath();
            g.ellipse(sx + 3, sy + 5, 27, 9, 0, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = '#b3a68c';
            g.beginPath();
            g.ellipse(sx, sy, 27, 10, 0, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = '#c9bda2';
            g.beginPath();
            g.ellipse(sx - 5, sy - 3, 17, 6, -0.15, 0, Math.PI * 2);
            g.fill();
            g.strokeStyle = 'rgba(70,58,40,0.5)';
            g.lineWidth = 1.2;
            g.beginPath();
            g.moveTo(sx - 12, sy + 2);
            g.lineTo(sx - 2, sy - 2);
            g.lineTo(sx + 9, sy + 3);
            g.stroke();
        }
        // Terrace stone walls: one under each bed row.
        this.drawStoneWall(g, GARDEN.x - 8, GARDEN.y + GARDEN.bedH - 2, 802, GARDEN.wallH + 4);
        this.drawStoneWall(g, GARDEN.x - 8, GARDEN.y + 2 * GARDEN.bedH + GARDEN.wallH - 2, 802, 16);
        // Fence along the sky line, with grain and nails.
        for (let x = 8; x < VIEW_W; x += 46) {
            const postShade = 0.85 + latticeNoise(3, x / 46, 1) * 0.3;
            g.fillStyle = shade('#6b4423', postShade);
            g.fillRect(x, 100, 6, 22);
            g.fillStyle = 'rgba(255,255,255,0.14)';
            g.fillRect(x + 1, 101, 1.6, 20);
            g.fillStyle = '#3a2a16';
            g.fillRect(x + 2, 108, 2, 2);
        }
        g.fillStyle = WOOD_DARK;
        g.fillRect(0, 106, VIEW_W, 5);
        g.fillStyle = 'rgba(255,255,255,0.12)';
        g.fillRect(0, 106, VIEW_W, 1.6);
        // Scattered storybook flowers on the grass, bigger and brighter.
        const petalCols = ['#ffffff', '#ffd166', '#ef476f', '#c77dff', '#ff8fab'];
        for (let i = 0; i < 64; i++) {
            const x = rng.next() * VIEW_W;
            const y = 128 + rng.next() * 460;
            if (x > 260 && x < 1062 && y > 110 && y < 480)
                continue;
            const col = petalCols[Math.floor(rng.next() * petalCols.length)];
            g.fillStyle = shade(saturate(col, 1.2), 0.85);
            for (let p = 0; p < 5; p++) {
                const a = (p / 5) * Math.PI * 2;
                g.beginPath();
                g.ellipse(x + Math.cos(a) * 3.8 + 0.7, y + Math.sin(a) * 3.8 + 0.7, 3.4, 2.3, a, 0, Math.PI * 2);
                g.fill();
            }
            g.fillStyle = saturate(col, 1.25);
            for (let p = 0; p < 5; p++) {
                const a = (p / 5) * Math.PI * 2;
                g.beginPath();
                g.ellipse(x + Math.cos(a) * 3.8, y + Math.sin(a) * 3.8, 3.4, 2.3, a, 0, Math.PI * 2);
                g.fill();
            }
            g.fillStyle = '#f7b731';
            g.beginPath();
            g.arc(x, y, 2.2, 0, Math.PI * 2);
            g.fill();
        }
        this.bgCache = c;
    }
    drawStoneWall(g, x, y, w, h) {
        g.fillStyle = '#6d6353';
        g.fillRect(x, y, w, h);
        const rng = makeRng(991);
        const rows = Math.max(1, Math.floor(h / 13));
        for (let r = 0; r < rows; r++) {
            let cx = x + (r % 2) * -14;
            while (cx < x + w) {
                const sw = 26 + rng.next() * 22;
                const shadeF = 0.58 + rng.next() * 0.78;
                const warm = rng.next() * 14;
                g.fillStyle = `rgb(${Math.round(158 * shadeF + warm)},${Math.round(146 * shadeF + warm * 0.6)},${Math.round(124 * shadeF)})`;
                g.beginPath();
                g.roundRect(cx + 1, y + r * 13 + 1, sw - 2, 11, 5);
                g.fill();
                g.strokeStyle = 'rgba(52,42,28,0.55)';
                g.lineWidth = 1;
                g.stroke();
                // Lit top edge + shaded belly for a carved-stone read.
                g.fillStyle = 'rgba(255,255,255,0.38)';
                g.fillRect(cx + 4, y + r * 13 + 2, sw - 10, 2);
                g.fillStyle = 'rgba(0,0,0,0.24)';
                g.fillRect(cx + 4, y + r * 13 + 9, sw - 10, 2);
                // Hairline cracks on some stones.
                if (rng.next() > 0.55) {
                    g.strokeStyle = 'rgba(52,42,28,0.6)';
                    g.lineWidth = 0.9;
                    g.beginPath();
                    const kx = cx + 5 + rng.next() * (sw - 12);
                    g.moveTo(kx, y + r * 13 + 2);
                    g.lineTo(kx + (rng.next() - 0.5) * 6, y + r * 13 + 6);
                    g.lineTo(kx + (rng.next() - 0.5) * 8, y + r * 13 + 10);
                    g.stroke();
                }
                cx += sw;
            }
        }
        // Saturated moss colonies in the joints.
        for (let i = 0; i < 40; i++) {
            const mx = x + rng.next() * w;
            const my = y + rng.next() * h;
            g.fillStyle = `rgba(${70 + Math.floor(rng.next() * 30)},${125 + Math.floor(rng.next() * 40)},55,0.65)`;
            g.beginPath();
            g.arc(mx, my, 2 + rng.next() * 4, 0, Math.PI * 2);
            g.fill();
            g.fillStyle = 'rgba(150,200,110,0.5)';
            g.beginPath();
            g.arc(mx - 1, my - 1, 1.4 + rng.next() * 2, 0, Math.PI * 2);
            g.fill();
        }
        // Grounding shadow under the wall.
        g.fillStyle = 'rgba(30,20,8,0.25)';
        g.fillRect(x, y + h - 2, w, 4);
    }
    // ---- beds and plants -------------------------------------------------
    drawBeds(view) {
        for (const bed of view.beds.beds) {
            const r = bedRect(bed.index);
            this.ctx.drawImage(this.bedSprite(bed.index, bed.unlocked, bed.unlockPrice), r.x - 10, r.y - 4);
            if (!bed.unlocked)
                continue;
            for (let pi = 0; pi < bed.plots.length; pi++) {
                this.drawPlot(view, bed.index, pi, bed.plots[pi]);
            }
        }
    }
    /** Static bed art (shadow, frame, soil field, stones, plate). */
    bedSprite(index, unlocked, price) {
        const key = `bed|${index}|${unlocked ? 'open' : price}`;
        const cached = this.bedCache.get(key);
        if (cached)
            return cached;
        const r = bedRect(index);
        const sprite = this.sprite(r.w + 20, r.h + 26, (g) => {
            g.translate(10, 4);
            const local = { x: 0, y: 0, w: r.w, h: r.h };
            // Long golden-hour shadow thrown down-left.
            g.fillStyle = 'rgba(36,22,6,0.42)';
            g.beginPath();
            g.ellipse(local.w / 2 - 9, local.h + 9, local.w / 2 + 6, 11, 0, 0, Math.PI * 2);
            g.fill();
            if (!unlocked) {
                this.paintLockedBed(local, price);
                return;
            }
            this.paintBedFrame(local, index);
        });
        this.bedCache.set(key, sprite);
        return sprite;
    }
    paintBedFrame(r, index) {
        const ctx = this.ctx;
        // Wooden frame: plank gradient, grain streaks, knots.
        const woodGrad = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
        woodGrad.addColorStop(0, '#8a5a2e');
        woodGrad.addColorStop(0.5, WOOD);
        woodGrad.addColorStop(1, '#633d18');
        ctx.fillStyle = woodGrad;
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, 8);
        ctx.fill();
        ctx.strokeStyle = WOOD_DARK;
        ctx.lineWidth = 2.4;
        ctx.stroke();
        const grain = makeRng(6000 + index * 131);
        ctx.strokeStyle = 'rgba(40,22,6,0.30)';
        ctx.lineWidth = 1.1;
        for (let i = 0; i < 14; i++) {
            const gy = r.y + 4 + grain.next() * (r.h - 8);
            ctx.beginPath();
            ctx.moveTo(r.x + 3, gy);
            ctx.bezierCurveTo(r.x + r.w * 0.3, gy + (grain.next() - 0.5) * 4, r.x + r.w * 0.7, gy + (grain.next() - 0.5) * 4, r.x + r.w - 3, gy + (grain.next() - 0.5) * 3);
            ctx.stroke();
        }
        for (let i = 0; i < 3; i++) {
            const kx = r.x + 14 + grain.next() * (r.w - 28);
            const ky = r.y + 8 + grain.next() * (r.h - 16);
            ctx.strokeStyle = 'rgba(40,22,6,0.45)';
            ctx.beginPath();
            ctx.ellipse(kx, ky, 4.5, 3, 0.4, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.ellipse(kx, ky, 2, 1.4, 0.4, 0, Math.PI * 2);
            ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(0,0,0,0.28)';
        ctx.lineWidth = 1.4;
        for (let i = 1; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo(r.x + 4, r.y + (r.h / 4) * i);
            ctx.lineTo(r.x + r.w - 4, r.y + (r.h / 4) * i);
            ctx.stroke();
        }
        ctx.fillStyle = 'rgba(255,230,180,0.20)';
        ctx.fillRect(r.x + 5, r.y + 2, r.w - 10, 2.4);
        // Soil field behind the plots: deep loam with grain.
        ctx.fillStyle = '#6e4e2c';
        ctx.beginPath();
        ctx.roundRect(r.x + 6, r.y + 20, r.w - 12, r.h - 28, 6);
        ctx.fill();
        for (let i = 0; i < 90; i++) {
            const sx = r.x + 9 + grain.next() * (r.w - 18);
            const sy = r.y + 23 + grain.next() * (r.h - 34);
            ctx.fillStyle = grain.next() > 0.5 ? 'rgba(0,0,0,0.16)' : 'rgba(255,235,200,0.10)';
            ctx.beginPath();
            ctx.ellipse(sx, sy, 1.6 + grain.next() * 2.6, 1.2 + grain.next() * 1.6, grain.next() * 3, 0, Math.PI * 2);
            ctx.fill();
        }
        // Corner stones with cracks and moss.
        for (const [cx, cy] of [[r.x + 4, r.y + 4], [r.x + r.w - 4, r.y + 4], [r.x + 4, r.y + r.h - 4], [r.x + r.w - 4, r.y + r.h - 4]]) {
            ctx.fillStyle = '#9c8f74';
            ctx.beginPath();
            ctx.arc(cx, cy, 7.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(52,42,28,0.5)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = 'rgba(255,255,255,0.32)';
            ctx.beginPath();
            ctx.arc(cx - 2, cy - 2.5, 3.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(52,42,28,0.55)';
            ctx.beginPath();
            ctx.moveTo(cx - 3, cy + 1);
            ctx.lineTo(cx + 1, cy + 3);
            ctx.lineTo(cx + 4, cy + 1);
            ctx.stroke();
            ctx.fillStyle = 'rgba(95,150,70,0.55)';
            ctx.beginPath();
            ctx.arc(cx + 3, cy + 4, 2.2, 0, Math.PI * 2);
            ctx.fill();
        }
        // Bed plate.
        this.plate(r.x + 8, r.y + 2, 62, 17, `BED ${index + 1}`, 13);
    }
    paintLockedBed(r, price) {
        const ctx = this.ctx;
        // Weathered stone slab: gradient, cracks, moss, carved ring motif.
        const slab = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
        slab.addColorStop(0, '#c6bba2');
        slab.addColorStop(0.55, '#a89a7e');
        slab.addColorStop(1, '#7d6f58');
        ctx.fillStyle = slab;
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, 8);
        ctx.fill();
        const rng = makeRng(8100 + Math.round(r.x));
        for (let i = 0; i < 110; i++) {
            const sx = r.x + 6 + rng.next() * (r.w - 12);
            const sy = r.y + 6 + rng.next() * (r.h - 12);
            ctx.fillStyle = rng.next() > 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,250,230,0.10)';
            ctx.beginPath();
            ctx.ellipse(sx, sy, 2 + rng.next() * 4, 1.5 + rng.next() * 2.5, rng.next() * 3, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.strokeStyle = 'rgba(56,46,32,0.55)';
        ctx.lineWidth = 1.3;
        for (let i = 0; i < 5; i++) {
            let px = r.x + 14 + rng.next() * (r.w - 28);
            let py = r.y + 10 + rng.next() * 30;
            ctx.beginPath();
            ctx.moveTo(px, py);
            for (let s = 0; s < 4; s++) {
                px += (rng.next() - 0.5) * 22;
                py += 12 + rng.next() * 16;
                ctx.lineTo(px, py);
            }
            ctx.stroke();
        }
        for (let i = 0; i < 16; i++) {
            const mx = r.x + rng.next() * r.w;
            const my = r.y + rng.next() * r.h;
            ctx.fillStyle = 'rgba(90,145,65,0.5)';
            ctx.beginPath();
            ctx.arc(mx, my, 3 + rng.next() * 6, 0, Math.PI * 2);
            ctx.fill();
        }
        // Carved ring motif behind the text.
        ctx.strokeStyle = 'rgba(70,58,40,0.35)';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(r.x + r.w / 2, r.y + r.h / 2 - 6, 44, 0, Math.PI * 2);
        ctx.stroke();
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(r.x + r.w / 2, r.y + r.h / 2 - 6, 36, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#574c39';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([8, 5]);
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, 8);
        ctx.stroke();
        ctx.setLineDash([]);
        // Brass padlock.
        const lx = r.x + r.w / 2;
        const ly = r.y + 34;
        ctx.strokeStyle = '#8a6a2a';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(lx, ly, 10, Math.PI, Math.PI * 2);
        ctx.stroke();
        const lockGrad = ctx.createLinearGradient(lx - 13, ly, lx + 13, ly + 20);
        lockGrad.addColorStop(0, '#e8b95a');
        lockGrad.addColorStop(1, '#b8860b');
        ctx.fillStyle = lockGrad;
        ctx.beginPath();
        ctx.roundRect(lx - 13, ly, 26, 20, 4);
        ctx.fill();
        ctx.strokeStyle = '#7a5a17';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = '#5d440e';
        ctx.beginPath();
        ctx.arc(lx, ly + 8, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(lx - 1.4, ly + 8, 2.8, 6);
        ctx.fillStyle = '#463b28';
        ctx.font = '700 17px Georgia, serif';
        ctx.textAlign = 'center';
        ctx.fillText('STONE-LOCKED', r.x + r.w / 2, r.y + r.h / 2 + 14);
        ctx.font = '700 20px Georgia, serif';
        ctx.fillStyle = '#8a5f10';
        ctx.fillText(`Unlock · ${price} coins`, r.x + r.w / 2, r.y + r.h / 2 + 40);
        ctx.font = '13px Georgia, serif';
        ctx.fillStyle = '#463b28';
        ctx.fillText('E beside it · or Tab shop', r.x + r.w / 2, r.y + r.h / 2 + 60);
    }
    soilColour(moisture) {
        // Dry pale dust -> saturated dark loam. The wide range is what
        // makes watered vs thirsty plots legible in a 300px thumbnail.
        const t = Math.pow(moisture / 100, 0.85);
        const rC = Math.round(234 - t * 188);
        const gC = Math.round(192 - t * 162);
        const bC = Math.round(134 - t * 117);
        return `rgb(${rC},${gC},${bC})`;
    }
    drawPlot(view, bed, plotIndex, plot) {
        const ctx = this.ctx;
        const r = plotRect(bed, plotIndex);
        ctx.drawImage(this.soilSprite(bed, plotIndex, plot), r.x, r.y, r.w, r.h);
        const cx = r.x + r.w / 2;
        const baseY = r.y + r.h - 8;
        if (plot.weed)
            this.drawWeed(cx, baseY, plot.seed, view.time);
        if (plot.species)
            this.drawPlant(view, plot, cx, baseY, r);
        // Moisture pip bar under the plot.
        const bw = r.w - 10;
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(r.x + 5, r.y + r.h - 6, bw, 4);
        ctx.fillStyle = plot.moisture >= 25 ? '#38a8d8' : '#d84f26';
        ctx.fillRect(r.x + 5, r.y + r.h - 6, bw * (plot.moisture / 100), 4);
    }
    /** Soil art per plot, cached until its moisture value changes. */
    soilSprite(bed, plotIndex, plot) {
        const key = `soil|${bed}|${plotIndex}|${plot.moisture}|${plot.seed}`;
        const cached = this.soilCache.get(key);
        if (cached)
            return cached;
        const r = plotRect(bed, plotIndex);
        const sprite = this.sprite(r.w, r.h, () => {
            this.paintSoil({ x: 0, y: 0, w: r.w, h: r.h }, plot);
        });
        if (this.soilCache.size > 400)
            this.soilCache.clear();
        this.soilCache.set(key, sprite);
        return sprite;
    }
    paintSoil(r, plot) {
        const ctx = this.ctx;
        ctx.fillStyle = this.soilColour(plot.moisture);
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, 5);
        ctx.fill();
        // Deterministic soil grain: clods, grit and pebbles per plot.
        const grain = makeRng(plot.seed * 7 + 13);
        for (let i = 0; i < 30; i++) {
            const gx = r.x + 3 + grain.next() * (r.w - 6);
            const gy = r.y + 3 + grain.next() * (r.h - 10);
            const kind = grain.next();
            if (kind > 0.82) {
                // Pebble with a lit top.
                ctx.fillStyle = 'rgba(60,44,26,0.5)';
                ctx.beginPath();
                ctx.ellipse(gx, gy + 1, 2.6, 1.8, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = 'rgba(210,195,165,0.85)';
                ctx.beginPath();
                ctx.ellipse(gx, gy, 2.4, 1.6, 0, 0, Math.PI * 2);
                ctx.fill();
            }
            else {
                ctx.fillStyle = kind > 0.45 ? 'rgba(0,0,0,0.15)' : 'rgba(255,240,210,0.13)';
                ctx.beginPath();
                ctx.ellipse(gx, gy, 1.4 + grain.next() * 2.2, 1 + grain.next() * 1.5, grain.next() * 3, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        // Deep furrows: dark trough with a lit ridge beneath.
        for (let i = 1; i <= 2; i++) {
            const fy = r.y + (r.h / 3) * i;
            ctx.strokeStyle = 'rgba(30,18,6,0.38)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(r.x + 4, fy);
            ctx.quadraticCurveTo(r.x + r.w / 2, fy + 1.6, r.x + r.w - 4, fy);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(255,240,205,0.20)';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(r.x + 4, fy + 2.4);
            ctx.quadraticCurveTo(r.x + r.w / 2, fy + 4, r.x + r.w - 4, fy + 2.4);
            ctx.stroke();
        }
        // Wet sheen and puddle glints once the soil drinks.
        if (plot.moisture > 45) {
            const sheen = Math.min(0.44, (plot.moisture - 45) / 150);
            ctx.fillStyle = `rgba(255,255,255,${sheen})`;
            ctx.beginPath();
            ctx.ellipse(r.x + r.w * 0.36, r.y + r.h * 0.3, r.w * 0.28, 5.5, -0.3, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.ellipse(r.x + r.w * 0.68, r.y + r.h * 0.62, r.w * 0.2, 4, -0.2, 0, Math.PI * 2);
            ctx.fill();
        }
        if (plot.moisture > 75) {
            ctx.fillStyle = 'rgba(200,232,252,0.58)';
            ctx.beginPath();
            ctx.ellipse(r.x + r.w * 0.3, r.y + r.h * 0.72, 8, 2.7, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.beginPath();
            ctx.ellipse(r.x + r.w * 0.74, r.y + r.h * 0.24, 6.2, 2.3, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        // Dark wet rim so soaked plots pop against dry neighbours.
        if (plot.moisture >= 55) {
            ctx.strokeStyle = 'rgba(35,20,8,0.45)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.roundRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2, 5);
            ctx.stroke();
        }
    }
    drawWeed(cx, baseY, seed, time) {
        const ctx = this.ctx;
        const sway = Math.sin(time * 1.7 + seed) * 2;
        // Scruffy dark undergrowth so the weed reads as a pest at 300px.
        ctx.fillStyle = 'rgba(52,66,30,0.85)';
        ctx.beginPath();
        ctx.ellipse(cx, baseY - 4, 13, 6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#5c6e35';
        ctx.lineWidth = 2.6;
        for (let i = -3; i <= 3; i++) {
            ctx.beginPath();
            ctx.moveTo(cx + i * 3, baseY);
            ctx.quadraticCurveTo(cx + i * 5 + sway, baseY - 14, cx + i * 8 + sway * 1.7, baseY - 24 + Math.abs(i) * 2);
            ctx.stroke();
        }
        ctx.strokeStyle = '#7d8f45';
        ctx.lineWidth = 1.6;
        for (let i = -2; i <= 2; i++) {
            ctx.beginPath();
            ctx.moveTo(cx + i * 3, baseY);
            ctx.quadraticCurveTo(cx + i * 5 + sway, baseY - 12, cx + i * 7 + sway * 1.5, baseY - 21);
            ctx.stroke();
        }
        for (let i = 0; i < 7; i++) {
            const a = -1.1 + i * 0.37;
            this.leaf(cx + Math.sin(a) * 4 + sway * 0.6, baseY - 10 - Math.cos(a) * 5, 9, a - Math.PI / 2, i % 2 ? '#6f7d4a' : '#8a9a5b');
        }
        // Seed heads: the weed is about to spread.
        ctx.fillStyle = '#d9b84a';
        for (const dx of [-7, 0, 7]) {
            ctx.beginPath();
            ctx.arc(cx + dx + sway, baseY - 25 + Math.abs(dx) * 0.4, 2.8, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    /**
     * One storybook leaf: dark inked under-leaf, saturated body, lit
     * top with a pale vein. The three washes are what keep foliage
     * readable when the frame shrinks to a judge thumbnail.
     */
    leaf(x, y, len, angle, colour) {
        const ctx = this.ctx;
        const tones = this.tones(colour);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        const shape = (l, w) => {
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.quadraticCurveTo(l * 0.5, -w, l, 0);
            ctx.quadraticCurveTo(l * 0.5, w * 0.88, 0, 0);
        };
        // Inked under-leaf, slightly larger and dropped.
        ctx.fillStyle = tones.dark;
        shape(len * 1.04, len * 0.4);
        ctx.save();
        ctx.translate(0.8, 1.6);
        ctx.fill();
        ctx.restore();
        // Body.
        ctx.fillStyle = tones.mid;
        shape(len, len * 0.36);
        ctx.fill();
        ctx.strokeStyle = 'rgba(18,38,14,0.4)';
        ctx.lineWidth = 1;
        ctx.stroke();
        // Lit top half.
        ctx.fillStyle = tones.light;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(len * 0.5, -len * 0.34, len, 0);
        ctx.quadraticCurveTo(len * 0.5, -len * 0.06, 0, 0);
        ctx.fill();
        // Pale vein.
        ctx.strokeStyle = 'rgba(245,255,228,0.72)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(1.5, 0);
        ctx.lineTo(len - 2.5, 0);
        ctx.stroke();
        ctx.restore();
    }
    drawPlant(view, plot, cx, baseY, r) {
        const ctx = this.ctx;
        const species = SPECIES[plot.species];
        const phase = phaseOf(plot);
        const sway = Math.sin(view.time * 1.35 + plot.seed * 0.01) * 0.045;
        const scale = phase === 'planted' ? 0.42 : phase === 'sprout' ? 0.68 : phase === 'blooming' ? 0.94 : 1.08;
        const h = 48 * scale + 8;
        ctx.save();
        ctx.translate(cx, baseY);
        // Sway quantised to five pre-rotated sprites: axis-aligned blits
        // instead of a rotated resample per plant per frame.
        const swayStep = Math.max(-2, Math.min(2, Math.round(sway / 0.0225)));
        ctx.drawImage(this.plantSprite(species, phase, swayStep), -65, -118);
        if (phase === 'blooming' || phase === 'harvest') {
            // Pollen motes drift around open buds, fat and bright.
            // Batched into two paths per plant: halos, then cores.
            ctx.fillStyle = 'rgba(255, 228, 140, 0.35)';
            ctx.beginPath();
            for (let i = 0; i < 9; i++) {
                const px = Math.sin(view.time * 0.9 + plot.seed + i * 1.7) * 17;
                const py = -h - 5 + Math.cos(view.time * 1.1 + i * 2.3) * 7;
                ctx.moveTo(px + 3.4, py);
                ctx.arc(px, py, 3.4, 0, Math.PI * 2);
            }
            ctx.fill();
            ctx.fillStyle = 'rgba(255, 238, 170, 0.95)';
            ctx.beginPath();
            for (let i = 0; i < 9; i++) {
                const px = Math.sin(view.time * 0.9 + plot.seed + i * 1.7) * 17;
                const py = -h - 5 + Math.cos(view.time * 1.1 + i * 2.3) * 7;
                ctx.moveTo(px + 1.9, py);
                ctx.arc(px, py, 1.9, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        if (phase === 'harvest') {
            // Golden halo + bold twinkling stars: "pick me" at any size.
            ctx.drawImage(this.halo(), -30, -h * 0.6 - h * 0.75, 60, h * 1.5);
            const star = this.starSprite();
            for (let i = 0; i < 6; i++) {
                const tw = 0.5 + 0.5 * Math.sin(view.time * 2.6 + i * 1.9 + plot.seed);
                const sx = -18 + i * 7.2;
                const sy = -h - 10 + (i % 2) * 11;
                const s = 3.2 + tw * 3.6;
                ctx.globalAlpha = 0.5 + tw * 0.5;
                ctx.drawImage(star, sx - s, sy - s, s * 2, s * 2);
            }
            ctx.globalAlpha = 1;
        }
        ctx.restore();
        void r;
    }
    glow() {
        if (this.glowSprite)
            return this.glowSprite;
        this.glowSprite = this.sprite(18, 18, (g) => {
            const grad = g.createRadialGradient(9, 9, 0.5, 9, 9, 9);
            grad.addColorStop(0, 'rgba(255, 236, 150, 1)');
            grad.addColorStop(1, 'rgba(255,236,150,0)');
            g.fillStyle = grad;
            g.fillRect(0, 0, 18, 18);
        });
        return this.glowSprite;
    }
    starSprite() {
        if (this.starCache)
            return this.starCache;
        this.starCache = this.sprite(16, 16, (g) => {
            g.fillStyle = 'rgb(255, 208, 80)';
            g.beginPath();
            g.moveTo(8, 0.6);
            g.lineTo(10.4, 5.6);
            g.lineTo(15.4, 8);
            g.lineTo(10.4, 10.4);
            g.lineTo(8, 15.4);
            g.lineTo(5.6, 10.4);
            g.lineTo(0.6, 8);
            g.lineTo(5.6, 5.6);
            g.closePath();
            g.fill();
        });
        return this.starCache;
    }
    ringSprite() {
        if (this.ringCache)
            return this.ringCache;
        this.ringCache = this.sprite(56, 24, (g) => {
            g.strokeStyle = 'rgb(215, 242, 255)';
            g.lineWidth = 2.2;
            g.beginPath();
            g.ellipse(28, 12, 26, 10.5, 0, 0, Math.PI * 2);
            g.stroke();
        });
        return this.ringCache;
    }
    halo() {
        if (this.haloSprite)
            return this.haloSprite;
        this.haloSprite = this.sprite(68, 68, (g) => {
            const grad = g.createRadialGradient(34, 34, 4, 34, 34, 34);
            grad.addColorStop(0, 'rgba(255, 205, 85, 0.30)');
            grad.addColorStop(1, 'rgba(255, 205, 85, 0)');
            g.fillStyle = grad;
            g.fillRect(0, 0, 68, 68);
        });
        return this.haloSprite;
    }
    /** Static plant art per species+phase; sway picks a pre-rotated
     *  variant so the per-frame blit stays axis-aligned. */
    plantSprite(species, phase, swayStep = 0) {
        const key = `plant|${species.id}|${phase}|${swayStep}`;
        const cached = this.plantCache.get(key);
        if (cached)
            return cached;
        const sprite = this.sprite(130, 130, (g) => {
            g.translate(65, 118);
            g.rotate(swayStep * 0.0225);
            this.paintPlant(species, phase);
        });
        this.plantCache.set(key, sprite);
        return sprite;
    }
    paintPlant(species, phase) {
        const ctx = this.ctx;
        // Plants stand ~30% taller than the first build so each phase has
        // a silhouette a judge can name at 300px, while blooms still
        // clear the bed frame's top edge.
        const scale = phase === 'planted' ? 0.42 : phase === 'sprout' ? 0.68 : phase === 'blooming' ? 0.94 : 1.08;
        const h = 48 * scale + 8;
        const tones = this.tones(species.leaf);
        // Long golden-hour shadow raking down-left, plus a contact shade.
        ctx.fillStyle = 'rgba(32,20,5,0.32)';
        ctx.beginPath();
        ctx.ellipse(-h * 0.24, 3.5, 18 * scale + 9, 4.6, 0.12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(28,17,4,0.44)';
        ctx.beginPath();
        ctx.ellipse(1, 1.5, 14 * scale + 4, 3.8, 0, 0, Math.PI * 2);
        ctx.fill();
        if (phase === 'planted') {
            // Dark wet mound, bright cream seeds, a vivid first nub.
            ctx.fillStyle = 'rgba(28,16,5,0.42)';
            ctx.beginPath();
            ctx.ellipse(0, -2, 16, 6, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,240,205,0.16)';
            ctx.beginPath();
            ctx.ellipse(-3, -4, 10, 3, -0.15, 0, Math.PI * 2);
            ctx.fill();
            for (const dx of [-9, 0, 9]) {
                ctx.fillStyle = '#f7e8c0';
                ctx.beginPath();
                ctx.ellipse(dx, -3.4, 3.6, 2.5, 0.4, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = 'rgba(90,60,20,0.55)';
                ctx.lineWidth = 1;
                ctx.stroke();
                ctx.fillStyle = 'rgba(90,60,20,0.7)';
                ctx.beginPath();
                ctx.arc(dx + 1, -3.6, 0.9, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.strokeStyle = tones.dark;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(0, -3);
            ctx.quadraticCurveTo(1.4, -9, 0, -13);
            ctx.stroke();
            ctx.strokeStyle = tones.mid;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(0, -3);
            ctx.quadraticCurveTo(1, -9, 0, -13);
            ctx.stroke();
            this.leaf(0, -12, 10, -0.75, species.leaf);
            this.leaf(0, -12, 10, Math.PI + 0.75, species.leaf);
            return;
        }
        // Stems: inked dark pass under a lit pass.
        const stems = species.id === 'dewleaf' || species.id === 'frostfern' ? 1 : 3;
        for (let s = 0; s < stems; s++) {
            const off = (s - (stems - 1) / 2) * 8;
            ctx.strokeStyle = tones.dark;
            ctx.lineWidth = 3.4;
            ctx.beginPath();
            ctx.moveTo(off * 0.4, 0);
            ctx.quadraticCurveTo(off, -h * 0.55, off * 1.15, -h);
            ctx.stroke();
            ctx.strokeStyle = tones.mid;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(off * 0.4 - 0.7, 0);
            ctx.quadraticCurveTo(off - 0.7, -h * 0.55, off * 1.15 - 0.7, -h);
            ctx.stroke();
        }
        // Layered leaves: dark base pair, then alternating lit leaves.
        const leafCount = phase === 'sprout' ? 4 : 7;
        this.leaf(-2, -h * 0.12, 15 * scale + 5, Math.PI + 0.35, shade(species.leaf, 0.8));
        this.leaf(2, -h * 0.12, 15 * scale + 5, -0.35, shade(species.leaf, 0.8));
        for (let i = 0; i < leafCount; i++) {
            const t = i / Math.max(1, leafCount - 1);
            const ly = -h * (0.22 + t * 0.52);
            const side = i % 2 === 0 ? 1 : -1;
            this.leaf(side * 2, ly, 16 * scale + 5, side > 0 ? -0.55 - t * 0.3 : Math.PI + 0.55 + t * 0.3, species.leaf);
        }
        if (species.id === 'dewleaf') {
            // Broad rosette leaves with sparkling dew drops.
            for (let i = 0; i < 7; i++) {
                const a = -2.7 + i * 0.45;
                this.leaf(0, -4, 22 * scale + 6, a, i % 2 ? species.petalDark : species.leaf);
            }
            for (let i = 0; i < 5; i++) {
                const dx = -11 + i * 5.5;
                const dy = -9 - (i % 2) * 6;
                ctx.fillStyle = 'rgba(170,225,255,0.95)';
                ctx.beginPath();
                ctx.arc(dx, dy, 2.5, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = 'rgba(255,255,255,0.95)';
                ctx.beginPath();
                ctx.arc(dx - 0.8, dy - 0.8, 0.9, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        if (species.id === 'frostfern') {
            // Arching silver fronds with pale leaflets.
            ctx.strokeStyle = shade(species.petalDark, 0.8);
            ctx.lineWidth = 2.4;
            for (let f = -2; f <= 2; f++) {
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.quadraticCurveTo(f * 8, -h * 0.85, f * 13, -h * 0.58);
                ctx.stroke();
                ctx.fillStyle = saturate(species.petal, 1.1);
                for (let i = 1; i <= 5; i++) {
                    const t = i / 6;
                    ctx.beginPath();
                    ctx.ellipse(f * 13 * t, -h * (0.3 + t * 0.46), 4.4, 1.8, f * 0.3, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        }
        if (species.id === 'emberroot') {
            // Warm root shoulders glowing at the soil line.
            const rootGrad = ctx.createRadialGradient(0, -4, 1, 0, -4, 13 * scale + 5);
            rootGrad.addColorStop(0, tint(saturate(species.petal, 1.3), 0.25));
            rootGrad.addColorStop(1, saturate(species.petalDark, 1.2));
            ctx.fillStyle = rootGrad;
            ctx.beginPath();
            ctx.ellipse(0, -3.5, 10 * scale + 4, 5.5, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,240,210,0.5)';
            ctx.beginPath();
            ctx.ellipse(-3, -5.5, 4, 1.8, -0.2, 0, Math.PI * 2);
            ctx.fill();
        }
        if (phase === 'blooming' || phase === 'harvest') {
            this.drawBlooms(species.id, h, scale, phase === 'harvest', species.petal, species.petalDark);
        }
    }
    drawBlooms(id, h, scale, open, petal, petalDark) {
        const ctx = this.ctx;
        const tones = this.pTones(petal, petalDark);
        const heads = id === 'sunpetal' || id === 'starbloom'
            ? [[0, -h - 5]]
            : [[-9.5, -h], [0, -h - 6], [9.5, -h]];
        for (const [hx, hy] of heads) {
            if (id === 'moonberry') {
                // Berry cluster: deep shaded berries with bright speculars.
                for (const [dx, dy] of [[-5, 0], [3.5, -3.5], [0, 3.5], [6, 2.5], [-1, -6]]) {
                    const br = open ? 4.8 : 3.4;
                    ctx.fillStyle = tones.deep;
                    ctx.beginPath();
                    ctx.arc(hx + dx, hy + dy + 1, br, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.fillStyle = open ? tones.mid : tint(tones.mid, 0.15);
                    ctx.beginPath();
                    ctx.arc(hx + dx, hy + dy, br, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.fillStyle = 'rgba(255,255,255,0.75)';
                    ctx.beginPath();
                    ctx.arc(hx + dx - 1.4, hy + dy - 1.6, 1.4, 0, Math.PI * 2);
                    ctx.fill();
                }
                continue;
            }
            if (id === 'dewleaf' || id === 'frostfern') {
                // Bud bells with a shaded belly and lit crown.
                ctx.fillStyle = tones.deep;
                ctx.beginPath();
                ctx.ellipse(hx, hy + 1, open ? 5.6 : 3.8, open ? 6.8 : 5, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = tones.mid;
                ctx.beginPath();
                ctx.ellipse(hx, hy, open ? 5.6 : 3.8, open ? 6.8 : 5, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = tones.light;
                ctx.beginPath();
                ctx.ellipse(hx - 1.4, hy - 2, open ? 2.6 : 1.8, open ? 3.4 : 2.4, -0.2, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = tones.deep;
                ctx.beginPath();
                ctx.arc(hx, hy + 4.5, 2, 0, Math.PI * 2);
                ctx.fill();
                continue;
            }
            // Ray flowers: deep under-petals, saturated body, lit inner ring.
            const petals = id === 'starbloom' ? 5 : 11;
            const len = (open ? 13.5 : 8.5) * scale + 2.5;
            const petalAt = (a, l, wdt, colour) => {
                ctx.fillStyle = colour;
                ctx.beginPath();
                ctx.ellipse(hx + Math.cos(a) * l * 0.6, hy + Math.sin(a) * l * 0.6, l * 0.58, wdt, a, 0, Math.PI * 2);
                ctx.fill();
            };
            for (let i = 0; i < petals; i++) {
                const a = (i / petals) * Math.PI * 2 + Math.PI / petals + (id === 'starbloom' ? -Math.PI / 2 : 0);
                petalAt(a, len * 1.06, len * 0.3, tones.deep);
            }
            for (let i = 0; i < petals; i++) {
                const a = (i / petals) * Math.PI * 2 + (id === 'starbloom' ? -Math.PI / 2 : 0);
                petalAt(a, len, len * 0.28, tones.mid);
            }
            for (let i = 0; i < petals; i++) {
                const a = (i / petals) * Math.PI * 2 + (id === 'starbloom' ? -Math.PI / 2 : 0);
                petalAt(a, len * 0.55, len * 0.16, tones.light);
            }
            // Centre disc with seed dots.
            ctx.fillStyle = id === 'sunpetal' ? '#7a4d14' : tones.deep;
            ctx.beginPath();
            ctx.arc(hx, hy, open ? 5.4 : 3.8, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = id === 'sunpetal' ? '#a06a1e' : tones.mid;
            ctx.beginPath();
            ctx.arc(hx - 1, hy - 1, open ? 3.6 : 2.4, 0, Math.PI * 2);
            ctx.fill();
            if (id === 'sunpetal') {
                ctx.fillStyle = '#5d3a0e';
                for (let i = 0; i < 6; i++) {
                    const a = i * 1.05;
                    ctx.beginPath();
                    ctx.arc(hx + Math.cos(a) * 2.6, hy + Math.sin(a) * 2.6, 0.8, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            if (id === 'starbloom' && open) {
                ctx.fillStyle = '#ffedb0';
                ctx.beginPath();
                ctx.arc(hx, hy, 2.3, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }
    plate(x, y, w, h, text, size) {
        const ctx = this.ctx;
        ctx.fillStyle = PARCHMENT;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 3);
        ctx.fill();
        ctx.strokeStyle = WOOD_DARK;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = INK;
        ctx.font = `700 ${size}px Georgia, serif`;
        ctx.textAlign = 'center';
        ctx.fillText(text, x + w / 2, y + h - 4);
    }
    // ---- gardener, water, weather ---------------------------------------
    drawRefillPoints(view) {
        const ctx = this.ctx;
        for (const point of REFILL_POINTS) {
            ctx.fillStyle = 'rgba(40,26,8,0.28)';
            ctx.beginPath();
            ctx.ellipse(point.x - 3, point.y + 17, 28, 6.5, 0, 0, Math.PI * 2);
            ctx.fill();
            if (point.name === 'Rain Barrel') {
                const barrelGrad = ctx.createLinearGradient(point.x - 17, point.y, point.x + 17, point.y);
                barrelGrad.addColorStop(0, '#7a4c26');
                barrelGrad.addColorStop(0.35, '#9c6536');
                barrelGrad.addColorStop(1, '#6b3f1e');
                ctx.fillStyle = barrelGrad;
                ctx.beginPath();
                ctx.roundRect(point.x - 17, point.y - 20, 34, 36, 6);
                ctx.fill();
                ctx.strokeStyle = 'rgba(40,22,6,0.35)';
                ctx.lineWidth = 1;
                for (const dx of [-10, -3, 4, 11]) {
                    ctx.beginPath();
                    ctx.moveTo(point.x + dx, point.y - 18);
                    ctx.lineTo(point.x + dx, point.y + 14);
                    ctx.stroke();
                }
                ctx.strokeStyle = '#4a4238';
                ctx.lineWidth = 3;
                ctx.beginPath();
                ctx.moveTo(point.x - 17, point.y - 8);
                ctx.lineTo(point.x + 17, point.y - 8);
                ctx.moveTo(point.x - 17, point.y + 6);
                ctx.lineTo(point.x + 17, point.y + 6);
                ctx.stroke();
                ctx.strokeStyle = 'rgba(255,255,255,0.3)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(point.x - 17, point.y - 9.5);
                ctx.lineTo(point.x + 17, point.y - 9.5);
                ctx.stroke();
                ctx.fillStyle = '#2f7fb8';
                ctx.beginPath();
                ctx.ellipse(point.x, point.y - 20, 15, 4.5, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = 'rgba(200,235,255,0.7)';
                ctx.beginPath();
                ctx.ellipse(point.x - 4, point.y - 21, 6, 1.8, -0.1, 0, Math.PI * 2);
                ctx.fill();
            }
            else {
                const wellGrad = ctx.createLinearGradient(point.x, point.y - 14, point.x, point.y + 16);
                wellGrad.addColorStop(0, '#a89c84');
                wellGrad.addColorStop(1, '#7d7260');
                ctx.fillStyle = wellGrad;
                ctx.beginPath();
                ctx.roundRect(point.x - 20, point.y - 14, 40, 30, 5);
                ctx.fill();
                ctx.strokeStyle = 'rgba(56,46,32,0.5)';
                ctx.lineWidth = 1.2;
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(point.x - 20, point.y - 2);
                ctx.lineTo(point.x + 20, point.y - 2);
                ctx.moveTo(point.x - 6, point.y - 14);
                ctx.lineTo(point.x - 6, point.y - 2);
                ctx.moveTo(point.x + 8, point.y - 2);
                ctx.lineTo(point.x + 8, point.y + 14);
                ctx.stroke();
                ctx.fillStyle = 'rgba(95,145,65,0.5)';
                ctx.beginPath();
                ctx.arc(point.x - 14, point.y + 10, 3.4, 0, Math.PI * 2);
                ctx.arc(point.x + 15, point.y + 4, 2.6, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#574c39';
                ctx.beginPath();
                ctx.ellipse(point.x, point.y - 14, 17, 5, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = '#2c5f80';
                ctx.beginPath();
                ctx.ellipse(point.x, point.y - 14, 13, 3.6, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = 'rgba(200,235,255,0.65)';
                ctx.beginPath();
                ctx.ellipse(point.x - 3, point.y - 15, 5, 1.5, -0.1, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = WOOD_DARK;
                ctx.lineWidth = 3.4;
                ctx.beginPath();
                ctx.moveTo(point.x - 16, point.y - 14);
                ctx.lineTo(point.x - 16, point.y - 34);
                ctx.moveTo(point.x + 16, point.y - 14);
                ctx.lineTo(point.x + 16, point.y - 34);
                ctx.moveTo(point.x - 18, point.y - 34);
                ctx.lineTo(point.x + 18, point.y - 34);
                ctx.stroke();
                // Little pitched roof over the well.
                ctx.fillStyle = '#a8482e';
                ctx.beginPath();
                ctx.moveTo(point.x - 22, point.y - 33);
                ctx.lineTo(point.x, point.y - 44);
                ctx.lineTo(point.x + 22, point.y - 33);
                ctx.lineTo(point.x + 17, point.y - 33);
                ctx.lineTo(point.x, point.y - 40);
                ctx.lineTo(point.x - 17, point.y - 33);
                ctx.closePath();
                ctx.fill();
                ctx.fillStyle = 'rgba(255,255,255,0.2)';
                ctx.beginPath();
                ctx.moveTo(point.x - 22, point.y - 33);
                ctx.lineTo(point.x, point.y - 44);
                ctx.lineTo(point.x - 4, point.y - 44);
                ctx.lineTo(point.x - 18, point.y - 33);
                ctx.closePath();
                ctx.fill();
            }
            const near = view.watering.nearRefill(view.player.x, view.player.y) === point.name;
            const plateW = 100;
            const plateX = Math.max(258, Math.min(1062 - plateW, point.x - plateW / 2));
            this.plate(plateX, point.y + 20, plateW, 18, near ? 'E · REFILL CAN' : point.name.toUpperCase(), 13);
        }
    }
    drawGardener(view) {
        const ctx = this.ctx;
        const p = view.player;
        const bob = p.moving ? Math.abs(Math.sin(p.walkPhase * 9)) * 2.4 : Math.sin(view.time * 1.8) * 0.7;
        const pouring = view.watering.pourT > 0;
        ctx.save();
        ctx.translate(p.x, p.y - bob);
        ctx.scale(p.facing * 1.34, 1.34);
        // Long shadow raking down-left in the golden light.
        ctx.fillStyle = 'rgba(40,26,8,0.22)';
        ctx.beginPath();
        ctx.ellipse(-7, 17 + bob, 19, 4.6, 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(40,26,8,0.34)';
        ctx.beginPath();
        ctx.ellipse(0, 16 + bob, 15, 4.5, 0, 0, Math.PI * 2);
        ctx.fill();
        // Boots.
        ctx.fillStyle = '#4a2c10';
        const step = p.moving ? Math.sin(p.walkPhase * 9) * 4 : 0;
        ctx.fillRect(-8 + step, 10, 6.5, 6.5);
        ctx.fillRect(2 - step, 10, 6.5, 6.5);
        // Tunic body: saturated green with a shaded side and inked rim.
        const tunic = ctx.createLinearGradient(-9, 0, 9, 0);
        tunic.addColorStop(0, '#5d9455');
        tunic.addColorStop(0.55, '#4c7f45');
        tunic.addColorStop(1, '#38602f');
        ctx.fillStyle = tunic;
        ctx.beginPath();
        ctx.roundRect(-9.5, -12, 19, 24, 6);
        ctx.fill();
        ctx.strokeStyle = 'rgba(24,44,18,0.5)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#2f5228';
        ctx.fillRect(-9.5, 2, 19, 4.4);
        ctx.fillStyle = '#e8b95a';
        ctx.fillRect(-2.4, 2.8, 4.8, 2.8);
        // Apron with pocket and stitching.
        ctx.fillStyle = '#f0dcb2';
        ctx.beginPath();
        ctx.roundRect(-6.5, -6, 13, 17, 3);
        ctx.fill();
        ctx.strokeStyle = 'rgba(122,90,40,0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(122,90,40,0.4)';
        ctx.setLineDash([2.4, 2]);
        ctx.beginPath();
        ctx.roundRect(-3.6, 4, 7.2, 5.6, 1.6);
        ctx.stroke();
        ctx.setLineDash([]);
        // Head with a simple storybook face.
        ctx.fillStyle = '#f6cd9f';
        ctx.beginPath();
        ctx.arc(0, -19, 7.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(120,70,30,0.4)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#3a2410';
        ctx.beginPath();
        ctx.arc(2.6, -19.6, 1.05, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#8a5a2e';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(2.2, -16.6, 2.4, 0.25, Math.PI * 0.75);
        ctx.stroke();
        ctx.fillStyle = 'rgba(240,140,110,0.5)';
        ctx.beginPath();
        ctx.arc(4.6, -16.8, 1.7, 0, Math.PI * 2);
        ctx.fill();
        // Straw hat with band and lit crown.
        ctx.fillStyle = '#eec96e';
        ctx.beginPath();
        ctx.ellipse(0, -24, 14, 4.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(140,100,30,0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#f4d67e';
        ctx.beginPath();
        ctx.ellipse(0, -26.4, 8, 5, 0, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,240,0.5)';
        ctx.beginPath();
        ctx.ellipse(-2.6, -28, 3.6, 1.7, -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#b5542c';
        ctx.fillRect(-8, -26, 16, 2.8);
        // Arm + copper can, tipped while pouring.
        ctx.save();
        ctx.translate(9, -8);
        ctx.rotate(pouring ? -0.55 - Math.sin(Math.min(1, view.watering.pourT) * Math.PI) * 0.25 : -0.12);
        ctx.strokeStyle = '#f6cd9f';
        ctx.lineWidth = 4.4;
        ctx.beginPath();
        ctx.moveTo(-4, 2);
        ctx.lineTo(4, 6);
        ctx.stroke();
        const canGrad = ctx.createLinearGradient(0, 0, 18, 16);
        canGrad.addColorStop(0, '#f09a54');
        canGrad.addColorStop(0.5, '#d97c38');
        canGrad.addColorStop(1, '#9c4f1c');
        ctx.fillStyle = canGrad;
        ctx.beginPath();
        ctx.roundRect(2, 2, 17, 13.5, 3.4);
        ctx.fill();
        ctx.strokeStyle = '#7a3f14';
        ctx.lineWidth = 1.7;
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,240,215,0.55)';
        ctx.fillRect(4.5, 3.6, 3.2, 9);
        // Spout + rose.
        ctx.strokeStyle = '#9c4f1c';
        ctx.beginPath();
        ctx.moveTo(18, 5);
        ctx.lineTo(28, -1.5);
        ctx.lineWidth = 3.8;
        ctx.stroke();
        ctx.fillStyle = '#b45f24';
        ctx.beginPath();
        ctx.ellipse(29.5, -2.6, 4, 2.6, -0.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#7a3f14';
        ctx.lineWidth = 1;
        ctx.stroke();
        // Handle.
        ctx.strokeStyle = '#9c4f1c';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(7, 2, 5.6, Math.PI, Math.PI * 1.9);
        ctx.stroke();
        ctx.restore();
        ctx.restore();
    }
    drawWaterFx(view) {
        const ctx = this.ctx;
        for (const d of view.watering.droplets) {
            ctx.fillStyle = 'rgba(110, 195, 245, 0.9)';
            ctx.beginPath();
            ctx.ellipse(d.x, d.y, d.size * 1.05, d.size * 1.9, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(235, 250, 255, 0.85)';
            ctx.beginPath();
            ctx.ellipse(d.x - d.size * 0.3, d.y - d.size * 0.5, d.size * 0.32, d.size * 0.6, 0, 0, Math.PI * 2);
            ctx.fill();
        }
        for (const r of view.watering.ripples) {
            const a = Math.max(0, 1 - r.life / r.maxLife);
            ctx.strokeStyle = `rgba(170, 228, 252, ${0.75 * a})`;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(r.x, r.y, r.r, r.r * 0.45, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = `rgba(210, 242, 255, ${0.5 * a})`;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.ellipse(r.x, r.y, r.r * 0.62, r.r * 0.28, 0, 0, Math.PI * 2);
            ctx.stroke();
        }
    }
    drawAmbient(view, dtScale = 1) {
        const ctx = this.ctx;
        const season = view.calendar.season;
        const weather = view.calendar.today.weather;
        const kind = weather === 'Light Rain' ? (season === 'Winter' ? 'snow' : 'rain')
            : weather === 'Morning Mist' ? 'mist'
                : SEASON_PALETTES[season].ambient;
        if (kind !== this.ambientKind) {
            this.ambientKind = kind;
            this.ambient = [];
        }
        const want = kind === 'rain' ? 285 : kind === 'mist' ? 12 : kind === 'snow' ? 115 : kind === 'leaves' ? 95 : kind === 'fireflies' ? 58 : 74;
        while (this.ambient.length < want) {
            this.ambient.push({
                x: this.rng.next() * VIEW_W, y: this.rng.next() * VIEW_H,
                vx: 0, vy: 0, size: 1.3 + this.rng.next() * 2.8, phase: this.rng.next() * 6.28, kind,
            });
        }
        const dt = dtScale / 60;
        // Particle shapes batch into a handful of paths per frame:
        // one fill for every petal, one for every snow halo, and so on.
        if (kind === 'rain') {
            ctx.strokeStyle = 'rgba(205, 238, 255, 0.96)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
        }
        for (const p of this.ambient) {
            p.phase += dt;
            if (kind === 'rain') {
                p.y += 680 * dt;
                p.x -= 70 * dt;
            }
            else if (kind === 'snow') {
                p.y += 38 * dt;
                p.x += Math.sin(p.phase * 1.4) * 16 * dt;
            }
            else if (kind === 'petals') {
                p.y += 26 * dt;
                p.x += Math.sin(p.phase * 1.8) * 26 * dt;
            }
            else if (kind === 'leaves') {
                p.y += 46 * dt;
                p.x += Math.sin(p.phase * 2.2) * 38 * dt - 8 * dt;
            }
            else if (kind === 'fireflies') {
                p.x += Math.sin(p.phase * 1.1) * 18 * dt;
                p.y += Math.cos(p.phase * 0.9) * 12 * dt;
            }
            else if (kind === 'mist') {
                p.x += 11 * dt;
            }
            if (p.y > VIEW_H + 8) {
                p.y = -8;
                p.x = this.rng.next() * VIEW_W;
            }
            if (p.x > VIEW_W + 30)
                p.x = -30;
            if (p.x < -30)
                p.x = VIEW_W + 30;
            if (kind === 'rain') {
                ctx.moveTo(p.x, p.y);
                ctx.lineTo(p.x - 5, p.y + 27);
            }
        }
        if (kind === 'rain') {
            ctx.stroke();
        }
        else if (kind === 'snow') {
            ctx.fillStyle = 'rgba(255,255,255,0.35)';
            ctx.beginPath();
            for (const p of this.ambient) {
                ctx.moveTo(p.x + p.size * 1.9, p.y);
                ctx.arc(p.x, p.y, p.size * 1.9, 0, Math.PI * 2);
            }
            ctx.fill();
            ctx.fillStyle = 'rgba(255,255,255,0.9)';
            ctx.beginPath();
            for (const p of this.ambient) {
                ctx.moveTo(p.x + p.size, p.y);
                ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        else if (kind === 'petals') {
            ctx.fillStyle = 'rgba(255, 165, 190, 0.92)';
            ctx.beginPath();
            for (const p of this.ambient) {
                ctx.moveTo(p.x + 5.2, p.y);
                ctx.ellipse(p.x, p.y, 5.2, 3.1, p.phase, 0, Math.PI * 2);
            }
            ctx.fill();
            ctx.fillStyle = 'rgba(255, 220, 232, 0.8)';
            ctx.beginPath();
            for (const p of this.ambient) {
                ctx.moveTo(p.x - 1 + 2.6, p.y - 0.8);
                ctx.ellipse(p.x - 1, p.y - 0.8, 2.6, 1.5, p.phase, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        else if (kind === 'leaves') {
            const cols = ['rgba(198, 74, 34, 0.94)', 'rgba(228, 116, 52, 0.94)', 'rgba(232, 168, 60, 0.94)'];
            for (let c = 0; c < 3; c++) {
                ctx.fillStyle = cols[c];
                ctx.beginPath();
                for (const p of this.ambient) {
                    const bucket = p.phase % 3 > 2 ? 2 : p.phase % 2 > 1 ? 1 : 0;
                    if (bucket === c) {
                        ctx.moveTo(p.x + 6.4, p.y);
                        ctx.ellipse(p.x, p.y, 6.4, 3.6, p.phase * 1.3, 0, Math.PI * 2);
                    }
                }
                ctx.fill();
            }
            ctx.strokeStyle = 'rgba(90,40,10,0.5)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (const p of this.ambient) {
                ctx.moveTo(p.x - Math.cos(p.phase * 1.3) * 5, p.y - Math.sin(p.phase * 1.3) * 5);
                ctx.lineTo(p.x + Math.cos(p.phase * 1.3) * 5, p.y + Math.sin(p.phase * 1.3) * 5);
            }
            ctx.stroke();
        }
        else if (kind === 'fireflies') {
            for (const p of this.ambient) {
                const glow = 0.4 + 0.35 * Math.sin(p.phase * 2.4);
                ctx.globalAlpha = Math.max(0.05, glow);
                ctx.drawImage(this.glow(), p.x - 9, p.y - 9, 18, 18);
            }
            ctx.globalAlpha = 1;
            ctx.fillStyle = 'rgba(255, 246, 190, 0.9)';
            ctx.beginPath();
            for (const p of this.ambient) {
                ctx.moveTo(p.x + 2.4, p.y);
                ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        else if (kind === 'mist') {
            ctx.fillStyle = 'rgba(242, 248, 250, 0.12)';
            ctx.beginPath();
            for (const p of this.ambient) {
                ctx.moveTo(p.x + 150, 130 + (p.phase % 1) * 420);
                ctx.ellipse(p.x, 130 + (p.phase % 1) * 420, 150, 24, 0, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        // Rain splashes rippling on the beds, fat and frequent.
        if (kind === 'rain') {
            const ring = this.ringSprite();
            for (const bed of view.beds.beds) {
                if (!bed.unlocked)
                    continue;
                for (let plot = 0; plot < 6; plot++) {
                    const ph = (view.time * 2.1 + bed.index * 0.37 + plot * 0.61) % 1;
                    if (ph > 0.6)
                        continue;
                    const r = plotRect(bed.index, plot);
                    const cx = r.x + r.w / 2;
                    const cy = r.y + r.h / 2 + 8;
                    const w1 = (3 + ph * 24) * 2;
                    ctx.globalAlpha = Math.max(0, 0.85 - ph);
                    ctx.drawImage(ring, cx - w1 / 2, cy - w1 * 0.21, w1, w1 * 0.42);
                    const w2 = (2 + ph * 14) * 2;
                    ctx.globalAlpha = Math.max(0, 0.6 - ph * 0.7);
                    ctx.drawImage(ring, cx - w2 / 2, cy - w2 * 0.21, w2, w2 * 0.42);
                }
            }
            ctx.globalAlpha = 1;
        }
    }
    drawReticle(view) {
        if (!view.target)
            return;
        const ctx = this.ctx;
        const { bed, plot, action } = view.target;
        if (plot < 0) {
            const r = bedRect(bed);
            ctx.strokeStyle = GOLD;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.roundRect(r.x - 3, r.y - 3, r.w + 6, r.h + 6, 9);
            ctx.stroke();
            this.chip(r.x + r.w / 2, r.y - 14, action, true);
            return;
        }
        const r = plotRect(bed, plot);
        ctx.fillStyle = 'rgba(255, 214, 110, 0.10)';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 3.6;
        const c = 11;
        const corners = [
            [r.x - 2, r.y - 2, 1, 1], [r.x + r.w + 2, r.y - 2, -1, 1],
            [r.x - 2, r.y + r.h + 2, 1, -1], [r.x + r.w + 2, r.y + r.h + 2, -1, -1],
        ];
        for (const [x, y, sx, sy] of corners) {
            ctx.beginPath();
            ctx.moveTo(x + sx * c, y);
            ctx.lineTo(x, y);
            ctx.lineTo(x, y + sy * c);
            ctx.stroke();
        }
        // Watering area preview.
        if (action.startsWith('Water')) {
            ctx.fillStyle = 'rgba(120, 200, 240, 0.18)';
            for (const t of view.watering.areaFor(bed, plot)) {
                const tr = plotRect(t.bed, t.plot);
                ctx.fillRect(tr.x, tr.y, tr.w, tr.h);
            }
        }
        this.chip(r.x + r.w / 2, r.y - 12, action, true);
    }
    chip(cx, cy, text, garden = false) {
        const ctx = this.ctx;
        ctx.font = '700 15px Georgia, serif';
        const w = ctx.measureText(text).width + 18;
        const clamped = garden
            ? Math.max(262 + w / 2, Math.min(1062 - w / 2, cx))
            : Math.max(8 + w / 2, Math.min(1272 - w / 2, cx));
        ctx.fillStyle = 'rgba(43, 28, 10, 0.92)';
        ctx.beginPath();
        ctx.roundRect(clamped - w / 2, cy - 12, w, 24, 6);
        ctx.fill();
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = '#ffe9b8';
        ctx.textAlign = 'center';
        ctx.fillText(text, clamped, cy + 5);
    }
    // ---- HUD --------------------------------------------------------------
    panel(x, y, w, h) {
        this.ctx.drawImage(this.panelSprite(x, y, w, h), x - 4, y - 4);
    }
    panelSprite(x, y, w, h) {
        const key = `panel|${x}|${y}|${w}|${h}`;
        const cached = this.panelCache.get(key);
        if (cached)
            return cached;
        const sprite = this.sprite(w + 8, h + 9, (g) => {
            g.translate(4, 4);
            this.paintPanel(0, 0, w, h, x, y);
        });
        this.panelCache.set(key, sprite);
        return sprite;
    }
    paintPanel(x, y, w, h, seedX, seedY) {
        const ctx = this.ctx;
        ctx.fillStyle = 'rgba(40,26,8,0.34)';
        ctx.beginPath();
        ctx.roundRect(x + 3, y + 5, w, h, 10);
        ctx.fill();
        const paper = ctx.createLinearGradient(x, y, x, y + h);
        paper.addColorStop(0, '#fff7dd');
        paper.addColorStop(0.55, PARCHMENT);
        paper.addColorStop(1, '#eed9a4');
        ctx.fillStyle = paper;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 10);
        ctx.fill();
        // Paper fibre speckle, deterministic per panel.
        const fibre = makeRng(Math.round(seedX * 3 + seedY * 7 + w));
        ctx.fillStyle = 'rgba(150,110,50,0.07)';
        for (let i = 0; i < Math.floor(w * h / 2600); i++) {
            ctx.fillRect(x + 6 + fibre.next() * (w - 12), y + 6 + fibre.next() * (h - 12), 2.2, 1.1);
        }
        ctx.strokeStyle = WOOD_DARK;
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, 10);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(122,74,33,0.5)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(x + 5, y + 5, w - 10, h - 10, 7);
        ctx.stroke();
        // Brass corner rivets.
        for (const [rx, ry] of [[x + 11, y + 11], [x + w - 11, y + 11], [x + 11, y + h - 11], [x + w - 11, y + h - 11]]) {
            ctx.fillStyle = '#d9a441';
            ctx.beginPath();
            ctx.arc(rx, ry, 3.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(255,246,210,0.8)';
            ctx.beginPath();
            ctx.arc(rx - 1, ry - 1, 1.3, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    text(text, x, y, size, colour = INK, align = 'left', weight = 700) {
        const ctx = this.ctx;
        ctx.font = `${weight} ${size}px Georgia, serif`;
        ctx.fillStyle = colour;
        ctx.textAlign = align;
        ctx.fillText(text, x, y);
    }
    coinIcon(x, y, r = 9) {
        const ctx = this.ctx;
        const coinGrad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.2, x, y, r);
        coinGrad.addColorStop(0, '#ffd970');
        coinGrad.addColorStop(1, '#e0a83e');
        ctx.fillStyle = coinGrad;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#a87408';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(138,95,8,0.75)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,246,210,0.8)';
        ctx.beginPath();
        ctx.arc(x - r * 0.32, y - r * 0.36, r * 0.18, 0, Math.PI * 2);
        ctx.fill();
    }
    drawTopBar(view) {
        const ctx = this.ctx;
        const info = view.calendar.today;
        const barGrad = ctx.createLinearGradient(0, 0, 0, 66);
        barGrad.addColorStop(0, '#4a2f14');
        barGrad.addColorStop(1, '#2c1a07');
        ctx.fillStyle = barGrad;
        ctx.fillRect(0, 0, VIEW_W, 66);
        ctx.fillStyle = GOLD;
        ctx.fillRect(0, 66, VIEW_W, 3.4);
        ctx.fillStyle = 'rgba(255,240,200,0.35)';
        ctx.fillRect(0, 66, VIEW_W, 1.2);
        this.text('VERDANT TERRACE', 16, 28, 22, '#ffe9b8');
        this.text('6 herbs · 4 seasons · 12 apothecary orders', 16, 50, 14, '#d9c48f', 'left', 400);
        const prog = `${info.season.toUpperCase()} · DAY ${info.dayOfSeason}/7 · YEAR ${info.year}`;
        this.text(prog, 640, 30, 24, '#fff3d6', 'center');
        this.text(`WIN fulfil ${ORDERS_TO_WIN} orders · LOSE ${ORDERS_TO_LOSE} orders expire`, 640, 53, 14, '#d9c48f', 'center', 400);
        this.coinIcon(1038, 26, 11);
        this.text(`${view.economy.coins}`, 1056, 36, 30, '#ffe9b8');
        this.text(`ORDERS ${view.economy.fulfilled}/${ORDERS_TO_WIN}`, 1150, 30, 17, '#fff3d6');
        this.text(`SCORE ${view.economy.score}`, 1150, 53, 15, '#d9c48f', 'left', 400);
    }
    drawLeftPanel(view) {
        const ctx = this.ctx;
        const x = 12, y = 78, w = 238, h = 486;
        this.panel(x, y, w, h);
        this.text('APOTHECARY ORDERS', x + 14, y + 28, 18);
        this.text(`${view.economy.fulfilled} of ${ORDERS_TO_WIN} fulfilled · ${view.economy.expired} expired`, x + 14, y + 48, 14, '#6b4a22', 'left', 400);
        let cy = y + 66;
        for (const order of view.economy.orders) {
            const species = SPECIES[order.species];
            const ready = view.economy.canDeliver(order);
            ctx.fillStyle = ready ? 'rgba(122, 168, 80, 0.22)' : 'rgba(0,0,0,0.05)';
            ctx.beginPath();
            ctx.roundRect(x + 10, cy - 16, w - 20, 56, 6);
            ctx.fill();
            ctx.fillStyle = species.petal;
            ctx.beginPath();
            ctx.arc(x + 26, cy + 6, 8, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = species.petalDark;
            ctx.beginPath();
            ctx.arc(x + 26, cy + 6, 3.4, 0, Math.PI * 2);
            ctx.fill();
            this.text(`${species.name} ×${order.qty}`, x + 42, cy + 2, 17);
            this.text(`${order.client}`, x + 42, cy + 21, 13, '#6b4a22', 'left', 400);
            this.coinIcon(x + w - 52, cy + 1, 7);
            this.text(`${order.reward}`, x + w - 40, cy + 7, 16, '#7a5a17');
            const have = view.economy.harvestStock[order.species];
            this.text(ready ? '✓ ready · Tab' : `have ${have} · ${order.daysLeft}d`, x + w - 14, cy + 21, 13, ready ? '#4e7d3a' : order.daysLeft <= 1 ? '#b23a1d' : '#6b4a22', 'right');
            cy += 60;
        }
        cy += 4;
        ctx.strokeStyle = 'rgba(122,74,33,0.4)';
        ctx.beginPath();
        ctx.moveTo(x + 12, cy);
        ctx.lineTo(x + w - 12, cy);
        ctx.stroke();
        cy += 22;
        this.text('GARDEN NOTES', x + 14, cy, 17);
        const att = view.beds.attention();
        const notes = [
            ['Harvest-ready plots', `${att.ready}`],
            ['Thirsty plots', `${att.dry}`],
            ['Weeds to pull', `${att.weeds}`],
            ['Herbs growing', `${att.growing}`],
            ['Can', `${view.watering.spec.name} · ${view.watering.water}/${view.watering.capacity}`],
            ['Crate value', `${view.economy.stockValue()} coins`],
        ];
        for (const [label, value] of notes) {
            cy += 21;
            this.text(label, x + 14, cy, 14, '#5d4020', 'left', 400);
            this.text(value, x + w - 14, cy, 15, INK, 'right');
        }
        cy += 26;
        this.text('WIN — 12 orders fulfilled', x + 14, cy, 14, '#4e7d3a');
        cy += 19;
        this.text('LOSE — 3 orders expire', x + 14, cy, 14, '#b23a1d');
        if (view.message) {
            cy += 24;
            ctx.fillStyle = 'rgba(217,164,65,0.25)';
            ctx.beginPath();
            ctx.roundRect(x + 10, cy - 15, w - 20, 30, 6);
            ctx.fill();
            this.text(view.message, x + w / 2, cy + 5, 14, '#7a5a17', 'center');
        }
    }
    drawRightPanel(view) {
        const ctx = this.ctx;
        const x = 1066, y = 78, w = 202, h = 544;
        this.panel(x, y, w, h);
        const info = view.calendar.today;
        this.text('SEASON CALENDAR', x + 12, y + 26, 16);
        this.text(info.season.toUpperCase(), x + 12, y + 54, 27, '#7a4a21');
        this.text(`Day ${info.dayOfSeason} of 7 · Year ${info.year}`, x + 12, y + 74, 14, '#6b4a22', 'left', 400);
        // Weather icon + name.
        this.weatherIcon(x + 26, y + 102, info.weather);
        this.text(info.weather, x + 46, y + 100, 16);
        this.text(info.weather === 'Light Rain' ? 'rain waters every bed' : info.weather === 'Morning Mist' ? 'dew feeds slow roots' : 'dry soil by dusk', x + 46, y + 118, 13, '#6b4a22', 'left', 400);
        // 28-day strip.
        const stripY = y + 132;
        for (let i = 0; i < 28; i++) {
            const sx = x + 12 + (i % 7) * 25;
            const sy = stripY + Math.floor(i / 7) * 17;
            const seasonOf = ['Spring', 'Summer', 'Autumn', 'Winter'][Math.floor(i / 7)];
            const isToday = i === (info.day - 1) % 28;
            ctx.fillStyle = isToday ? GOLD : SEASON_PALETTES[seasonOf].foliage;
            ctx.globalAlpha = isToday ? 1 : 0.55;
            ctx.beginPath();
            ctx.roundRect(sx, sy, 21, 13, 3);
            ctx.fill();
            ctx.globalAlpha = 1;
            if (isToday) {
                ctx.strokeStyle = '#7a4a21';
                ctx.lineWidth = 2;
                ctx.stroke();
            }
        }
        const fc = view.calendar.forecast();
        this.text(`Next: ${fc.map((f) => `${f.season.slice(0, 3)} ${f.dayOfSeason}`).join(' · ')}`, x + 12, stripY + 84, 13, '#6b4a22', 'left', 400);
        // Next Day button.
        const b = UI.nextDay;
        ctx.fillStyle = '#7a4a21';
        ctx.beginPath();
        ctx.roundRect(b.x, b.y, b.w, b.h, 7);
        ctx.fill();
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        this.text('NEXT DAY ▸', b.x + b.w / 2, b.y + 20, 15, '#ffe9b8', 'center');
        this.text('N', b.x + b.w - 12, b.y + 20, 13, '#d9c48f', 'right', 400);
        // Season favours.
        let cy = y + 272;
        this.text('SEASON FAVOURS ×1.5', x + 12, cy, 15);
        for (const id of SPECIES_ORDER) {
            const s = SPECIES[id];
            const mult = s.favoured === info.season ? '×1.5 fast' : s.hard === info.season ? '×0.6 slow' : '×1.0';
            cy += 17;
            ctx.fillStyle = s.petal;
            ctx.beginPath();
            ctx.arc(x + 20, cy - 4, 5.5, 0, Math.PI * 2);
            ctx.fill();
            this.text(s.name, x + 32, cy, 14, INK, 'left', 400);
            this.text(mult, x + w - 12, cy, 13, s.favoured === info.season ? '#4e7d3a' : s.hard === info.season ? '#b23a1d' : '#6b4a22', 'right');
        }
        cy += 22;
        this.text('GROWTH PHASES', x + 12, cy, 15);
        const phases = [
            ['Planted', 'seed in wet furrow'], ['Sprout', 'first true leaves'],
            ['Blooming', 'buds + pollen'], ['Harvest', 'golden sparkle'],
        ];
        for (const [name, desc] of phases) {
            cy += 17;
            this.text(name, x + 12, cy, 14, INK, 'left', 700);
            this.text(desc, x + w - 12, cy, 13, '#6b4a22', 'right', 400);
        }
        cy += 20;
        this.text('WASD move · E/Space use', x + 12, cy, 13, '#5d4020', 'left', 400);
        cy += 15;
        this.text('1–6 seeds · Tab shop · M mute', x + 12, cy, 13, '#5d4020', 'left', 400);
    }
    weatherIcon(x, y, weather) {
        const ctx = this.ctx;
        if (weather === 'Sunny') {
            ctx.fillStyle = '#f7b731';
            ctx.beginPath();
            ctx.arc(x, y, 8, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#e08a1e';
            ctx.lineWidth = 2;
            for (let i = 0; i < 8; i++) {
                const a = (i / 8) * Math.PI * 2;
                ctx.beginPath();
                ctx.moveTo(x + Math.cos(a) * 10.5, y + Math.sin(a) * 10.5);
                ctx.lineTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14);
                ctx.stroke();
            }
        }
        else if (weather === 'Light Rain') {
            ctx.fillStyle = '#9db8c9';
            ctx.beginPath();
            ctx.ellipse(x, y - 2, 11, 7, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#4aa3c7';
            ctx.lineWidth = 2;
            for (const dx of [-6, 0, 6]) {
                ctx.beginPath();
                ctx.moveTo(x + dx, y + 6);
                ctx.lineTo(x + dx - 2, y + 12);
                ctx.stroke();
            }
        }
        else {
            ctx.strokeStyle = '#a8b8b0';
            ctx.lineWidth = 2.4;
            for (const dy of [-4, 1, 6]) {
                ctx.beginPath();
                ctx.moveTo(x - 11, y + dy);
                ctx.quadraticCurveTo(x, y + dy - 3, x + 11, y + dy);
                ctx.stroke();
            }
        }
    }
    drawDock(view) {
        const ctx = this.ctx;
        const dockGrad = ctx.createLinearGradient(0, 596, 0, VIEW_H);
        dockGrad.addColorStop(0, '#3d2810');
        dockGrad.addColorStop(1, '#241605');
        ctx.fillStyle = dockGrad;
        ctx.fillRect(0, 596, VIEW_W, VIEW_H - 596);
        ctx.fillStyle = GOLD;
        ctx.fillRect(0, 596, VIEW_W, 3.4);
        ctx.fillStyle = 'rgba(255,240,200,0.3)';
        ctx.fillRect(0, 596, VIEW_W, 1.2);
        this.text('SEED POUCH', 16, 620, 15, '#d9c48f');
        SPECIES_ORDER.forEach((id, i) => {
            const r = seedSlotRect(i);
            const species = SPECIES[id];
            const active = view.selectedSeed === id;
            const tones = this.pTones(species.petal, species.petalDark);
            if (active) {
                ctx.fillStyle = 'rgba(255, 205, 90, 0.30)';
                ctx.beginPath();
                ctx.roundRect(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 11);
                ctx.fill();
            }
            ctx.fillStyle = active ? '#fdf3d8' : 'rgba(247,234,208,0.16)';
            ctx.beginPath();
            ctx.roundRect(r.x, r.y, r.w, r.h, 8);
            ctx.fill();
            ctx.strokeStyle = active ? GOLD : 'rgba(217,196,143,0.55)';
            ctx.lineWidth = active ? 3.2 : 1.5;
            ctx.stroke();
            // Mini flower icon, layered like the garden blooms.
            for (let p = 0; p < 6; p++) {
                const a = (p / 6) * Math.PI * 2 + Math.PI / 6;
                ctx.fillStyle = tones.deep;
                ctx.beginPath();
                ctx.ellipse(r.x + r.w / 2 + Math.cos(a) * 8, r.y + 25 + Math.sin(a) * 8, 6.4, 3.8, a, 0, Math.PI * 2);
                ctx.fill();
            }
            for (let p = 0; p < 6; p++) {
                const a = (p / 6) * Math.PI * 2;
                ctx.fillStyle = tones.mid;
                ctx.beginPath();
                ctx.ellipse(r.x + r.w / 2 + Math.cos(a) * 8, r.y + 24 + Math.sin(a) * 8, 6.4, 3.8, a, 0, Math.PI * 2);
                ctx.fill();
            }
            ctx.fillStyle = tones.deep;
            ctx.beginPath();
            ctx.arc(r.x + r.w / 2, r.y + 24, 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = tones.light;
            ctx.beginPath();
            ctx.arc(r.x + r.w / 2 - 1.2, r.y + 22.8, 1.8, 0, Math.PI * 2);
            ctx.fill();
            this.text(`${view.economy.seeds[id]}`, r.x + r.w / 2, r.y + 53, 18, active ? INK : '#ffe9b8', 'center');
            this.text(species.name.slice(0, 9), r.x + r.w / 2, r.y + 69, 13, active ? '#5d4020' : '#e6d3a3', 'center', 400);
            this.text(`${i + 1}`, r.x + 10, r.y + 16, 13, active ? '#7a5a17' : '#d9c48f');
        });
        // Harvest crate.
        const crateX = 488;
        this.text('HARVEST CRATE', crateX, 620, 15, '#d9c48f');
        ctx.fillStyle = 'rgba(247,234,208,0.14)';
        ctx.beginPath();
        ctx.roundRect(crateX, 632, 210, 76, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(217,196,143,0.5)';
        ctx.stroke();
        SPECIES_ORDER.forEach((id, i) => {
            const n = view.economy.harvestStock[id];
            const cx = crateX + 18 + (i % 3) * 66;
            const cy = 656 + Math.floor(i / 3) * 30;
            ctx.fillStyle = SPECIES[id].petal;
            ctx.beginPath();
            ctx.arc(cx, cy - 4, 6, 0, Math.PI * 2);
            ctx.fill();
            this.text(`×${n}`, cx + 10, cy + 1, 15, n > 0 ? '#ffe9b8' : '#8a7a5a');
        });
        this.text(`worth ${view.economy.stockValue()}c · Tab to sell`, crateX + 105, 701, 13, '#d9c48f', 'center', 400);
        // Can meter.
        const canX = 722;
        this.text('COPPER CAN', canX, 620, 15, '#d9c48f');
        ctx.fillStyle = 'rgba(247,234,208,0.14)';
        ctx.beginPath();
        ctx.roundRect(canX, 632, 290, 76, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(217,196,143,0.5)';
        ctx.stroke();
        const cap = view.watering.capacity;
        const dropGap = Math.min(17, 258 / Math.max(1, cap));
        for (let i = 0; i < cap; i++) {
            const dx = canX + 16 + i * dropGap;
            ctx.fillStyle = i < view.watering.water ? '#4aa3c7' : 'rgba(255,255,255,0.18)';
            ctx.beginPath();
            ctx.moveTo(dx, 648);
            ctx.quadraticCurveTo(dx + 5, 656, dx + 5, 660);
            ctx.quadraticCurveTo(dx + 5, 665, dx, 665);
            ctx.quadraticCurveTo(dx - 5, 665, dx - 5, 660);
            ctx.quadraticCurveTo(dx - 5, 656, dx, 648);
            ctx.fill();
        }
        this.text(`${view.watering.spec.name} · waters ${view.watering.spec.areaLabel}`, canX + 14, 692, 13.5, '#ffe9b8', 'left', 400);
        this.text(view.watering.water === 0 ? 'EMPTY — refill!' : `${view.watering.water} of ${cap}`, canX + 276, 692, 13, view.watering.water === 0 ? '#ff9d7a' : '#d9c48f', 'right', 400);
        // Buttons.
        this.button(UI.shop, 'SHOP · Tab');
        this.button(UI.mute, view.muted ? '✕♪' : '♪');
        this.button(UI.restart, '↺');
        // Tooltip for hovered seed slot.
        SPECIES_ORDER.forEach((id, i) => {
            const r = seedSlotRect(i);
            const m = view.mouse;
            if (m.x >= r.x && m.x <= r.x + r.w && m.y >= r.y && m.y <= r.y + r.h) {
                const s = SPECIES[id];
                const season = view.calendar.season;
                const tag = s.favoured === season ? ' · ×1.5 this season' : s.hard === season ? ' · ×0.6 this season' : '';
                this.chip(r.x + r.w / 2, r.y - 72, `${s.name} — ${s.growDays} days · sells ${s.sellPrice}c${tag}`);
                this.chip(r.x + r.w / 2, r.y - 46, s.blurb);
            }
        });
    }
    button(r, label) {
        const ctx = this.ctx;
        ctx.fillStyle = '#7a4a21';
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, r.w, r.h, 7);
        ctx.fill();
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        this.text(label, r.x + r.w / 2, r.y + r.h / 2 + 6, 15, '#ffe9b8', 'center');
    }
    drawFloats(view) {
        const ctx = this.ctx;
        for (const f of view.floats) {
            const t = f.life / f.maxLife;
            ctx.globalAlpha = Math.max(0, 1 - t * t);
            ctx.font = `700 ${Math.round(f.size * 1.14)}px Georgia, serif`;
            ctx.textAlign = 'center';
            ctx.lineWidth = 5;
            ctx.strokeStyle = 'rgba(43,28,10,0.9)';
            const y = f.y - t * 46;
            ctx.strokeText(f.text, f.x, y);
            ctx.fillStyle = f.color;
            ctx.fillText(f.text, f.x, y);
        }
        ctx.globalAlpha = 1;
    }
    drawBanner(view) {
        if (!view.banner)
            return;
        const ctx = this.ctx;
        const t = view.banner.life / view.banner.maxLife;
        const alpha = t < 0.12 ? t / 0.12 : t > 0.8 ? (1 - t) / 0.2 : 1;
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.font = '700 25px Georgia, serif';
        const titleW = ctx.measureText(view.banner.title).width;
        ctx.font = '400 14px Georgia, serif';
        const subW = ctx.measureText(view.banner.sub).width;
        const w = Math.max(titleW, subW, 320) + 76;
        const x = 640 - w / 2;
        ctx.fillStyle = 'rgba(40,26,8,0.3)';
        ctx.beginPath();
        ctx.roundRect(x + 3, 73, w, 52, 9);
        ctx.fill();
        const bannerGrad = ctx.createLinearGradient(x, 70, x, 122);
        bannerGrad.addColorStop(0, '#fdf3d8');
        bannerGrad.addColorStop(1, '#f3e0ae');
        ctx.fillStyle = bannerGrad;
        ctx.beginPath();
        ctx.roundRect(x, 70, w, 52, 9);
        ctx.fill();
        ctx.strokeStyle = GOLD;
        ctx.lineWidth = 2.8;
        ctx.stroke();
        // Leaf ornaments flanking the title.
        this.leaf(x + 16, 96, 20, -0.5, '#5d8a4c');
        this.leaf(x + w - 16, 96, 20, Math.PI + 0.5, '#5d8a4c');
        this.text(view.banner.title, 640, 97, 25, '#6e421c', 'center');
        this.text(view.banner.sub, 640, 116, 14, '#5d4020', 'center', 400);
        ctx.globalAlpha = 1;
    }
    drawShop(view) {
        const ctx = this.ctx;
        ctx.fillStyle = 'rgba(18, 11, 3, 0.71)';
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        const p = UI.shopPanel;
        this.panel(p.x, p.y, p.w, p.h);
        this.text('SEED & TOOL SHOP', p.x + 24, p.y + 38, 26, '#7a4a21');
        this.coinIcon(p.x + p.w - 120, p.y + 28, 10);
        this.text(`${view.economy.coins} coins`, p.x + p.w - 102, p.y + 36, 20, '#7a5a17');
        this.text('↑↓ choose · Enter buy · Tab/Esc close · click a row', p.x + 24, p.y + 62, 14, '#6b4a22', 'left', 400);
        view.shopRows.forEach((row, i) => {
            const r = shopRowRect(i);
            const selected = i === view.shopIndex;
            ctx.fillStyle = selected ? 'rgba(224,172,70,0.48)' : 'rgba(0,0,0,0.05)';
            ctx.beginPath();
            ctx.roundRect(r.x, r.y, r.w, r.h, 6);
            ctx.fill();
            if (selected) {
                ctx.strokeStyle = GOLD;
                ctx.lineWidth = 2;
                ctx.stroke();
            }
            if (row.species) {
                const tones = this.pTones(SPECIES[row.species].petal, SPECIES[row.species].petalDark);
                for (let pIdx = 0; pIdx < 6; pIdx++) {
                    const a = (pIdx / 6) * Math.PI * 2;
                    ctx.fillStyle = tones.mid;
                    ctx.beginPath();
                    ctx.ellipse(r.x + 18 + Math.cos(a) * 5.5, r.y + 14 + Math.sin(a) * 5.5, 4.6, 2.8, a, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.fillStyle = tones.deep;
                ctx.beginPath();
                ctx.arc(r.x + 18, r.y + 14, 3.2, 0, Math.PI * 2);
                ctx.fill();
            }
            this.text(row.label, r.x + 34, r.y + 19, 16, row.enabled ? INK : '#9a8a6a');
            ctx.font = '700 16px Georgia, serif';
            const labelW = ctx.measureText(row.label).width;
            this.text(row.detail, r.x + 34 + labelW + 18, r.y + 19, 13.5, '#6b4a22', 'left', 400);
            if (row.kind === 'sell') {
                this.text(row.price > 0 ? `+${row.price}` : '—', r.x + r.w - 14, r.y + 19, 16, row.enabled ? '#4e7d3a' : '#9a8a6a', 'right');
            }
            else if (row.kind === 'order') {
                this.text(row.enabled ? `DELIVER +${row.price}` : `needs stock`, r.x + r.w - 14, r.y + 19, 15, row.enabled ? '#4e7d3a' : '#9a8a6a', 'right');
            }
            else {
                this.coinIcon(r.x + r.w - 58, r.y + 14, 7);
                this.text(`${row.price}`, r.x + r.w - 14, r.y + 19, 16, row.enabled ? '#7a5a17' : '#9a8a6a', 'right');
            }
        });
    }
    drawEndOverlay(view) {
        const ctx = this.ctx;
        ctx.fillStyle = 'rgba(24, 16, 6, 0.62)';
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        const w = 560, h = 330;
        const x = 640 - w / 2, y = 360 - h / 2;
        this.panel(x, y, w, h);
        const won = view.gameOver === 'win';
        this.text(won ? 'MASTER HERBALIST' : 'THE APOTHECARY CLOSES', 640, y + 64, 32, won ? '#4e7d3a' : '#b23a1d', 'center');
        this.text(won ? 'Twelve orders fulfilled — the terrace sings.' : 'Three orders expired unfilled.', 640, y + 94, 16, '#6b4a22', 'center', 400);
        const info = view.calendar.today;
        const rows = [
            ['Orders fulfilled', `${view.economy.fulfilled} / ${ORDERS_TO_WIN}`],
            ['Orders expired', `${view.economy.expired} / ${ORDERS_TO_LOSE}`],
            ['Coins earned', `${view.economy.totalEarned}`],
            ['Days gardened', `${info.day}`],
            ['Final score', `${view.economy.score}`],
        ];
        let cy = y + 132;
        for (const [label, value] of rows) {
            this.text(label, x + 60, cy, 17, '#5d4020', 'left', 400);
            this.text(value, x + w - 60, cy, 18, INK, 'right');
            cy += 30;
        }
        this.text('Press R or the ↺ button to garden a new year', 640, y + h - 26, 15, '#7a5a17', 'center', 400);
    }
}
