// main.ts — Verdant Terrace bootstrap.
// Wires the calendar, beds, watering can, economy, renderer and
// synth audio into one playable loop: walk the terraces, plant,
// water, pull weeds, harvest, sell, fulfil apothecary orders, buy
// upgrades, and turn the season wheel. Keyboard and mouse both drive
// every action. A deterministic staging hook (__VT) lets the
// playtest bot and the screenshot runner set exact scenes.
import { SeasonCalendar } from './SeasonCalendar.js';
import { GardenBedManager, SPECIES, SPECIES_ORDER, bedRect, phaseOf, plotRect, } from './GardenBedManager.js';
import { WateringSystem, CAN_SPECS, CAPACITY_UPGRADES } from './WateringSystem.js';
import { InventoryEconomy } from './InventoryEconomy.js';
import { StorybookRenderer, UI, seedSlotRect, shopRowRect, } from './StorybookRenderer.js';
import { SynthAudio } from './SynthAudio.js';
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const renderer = new StorybookRenderer(ctx);
const audio = new SynthAudio();
const params = new URLSearchParams(location.search);
const BASE_SEED = Number(params.get('seed') ?? 20261203);
const SHOT = params.get('shot');
class Game {
    calendar;
    beds;
    watering = new WateringSystem();
    economy;
    player = { x: 640, y: 528, facing: 1, walkPhase: 0, moving: false };
    selectedSeed = 'sunpetal';
    shopOpen = false;
    shopIndex = 0;
    floats = [];
    banner = null;
    time = 0;
    dayFade = 0;
    gameOver = null;
    message = '';
    messageT = 0;
    mouse = { x: -100, y: -100 };
    mouseMovedAt = -10;
    keys = new Set();
    moveTarget = null;
    runCount = 0;
    constructor(seed) {
        this.calendar = new SeasonCalendar(seed);
        this.beds = new GardenBedManager(seed);
        this.economy = new InventoryEconomy(seed, this.calendar.season);
    }
    restart() {
        this.runCount += 1;
        const seed = BASE_SEED + this.runCount * 7919;
        this.calendar = new SeasonCalendar(seed);
        this.beds = new GardenBedManager(seed);
        this.watering = new WateringSystem();
        this.economy = new InventoryEconomy(seed, this.calendar.season);
        this.player = { x: 640, y: 528, facing: 1, walkPhase: 0, moving: false };
        this.floats = [];
        this.banner = null;
        this.gameOver = null;
        this.shopOpen = false;
        this.moveTarget = null;
        this.showBanner('SPRING · DAY 1', 'Plant, water, and fulfil 12 apothecary orders');
    }
    // ---- targeting --------------------------------------------------------
    target() {
        // Mouse wins while it is fresh; otherwise the nearest plot to the gardener.
        let found = null;
        if (this.time - this.mouseMovedAt < 2.5) {
            found = this.beds.plotAt(this.mouse.x, this.mouse.y);
        }
        if (!found) {
            let best = 132;
            for (const bed of this.beds.beds) {
                for (let pi = 0; pi < bed.plots.length; pi++) {
                    const r = plotRect(bed.index, pi);
                    const dx = r.x + r.w / 2 - this.player.x;
                    const dy = r.y + r.h / 2 - this.player.y;
                    const d = Math.hypot(dx, dy);
                    if (d < best) {
                        best = d;
                        found = { bed: bed.index, plot: pi };
                    }
                }
            }
        }
        if (!found)
            return null;
        return { ...found, action: this.actionFor(found.bed, found.plot) };
    }
    actionFor(bed, plot) {
        const b = this.beds.beds[bed];
        if (!b.unlocked)
            return `Unlock bed · ${b.unlockPrice} coins`;
        if (plot < 0)
            return 'Walk closer to a plot';
        const p = this.beds.plot(bed, plot);
        if (p.weed)
            return 'Pull weed · E';
        if (p.species) {
            const species = SPECIES[p.species];
            const phase = phaseOf(p);
            if (phase === 'harvest')
                return `Harvest ${species.name} · E`;
            if (p.moisture >= 88)
                return `${species.name} · ${phase} · soil soaked`;
            if (!this.watering.canPour)
                return 'Can empty — refill at barrel/well';
            return `Water ${species.name} · E`;
        }
        const seeds = this.economy.seeds[this.selectedSeed];
        if (seeds <= 0)
            return `No ${SPECIES[this.selectedSeed].name} seeds — Tab shop`;
        return `Plant ${SPECIES[this.selectedSeed].name} · E`;
    }
    // ---- actions ------------------------------------------------------------
    interact() {
        audio.unlock();
        if (this.gameOver)
            return;
        const t = this.target();
        this.interactTarget(t);
    }
    /** Interact with an explicit target (used when a click-walk arrives). */
    interactTarget(t) {
        if (this.gameOver)
            return;
        const refill = this.watering.nearRefill(this.player.x, this.player.y);
        const mouseOnPlot = this.time - this.mouseMovedAt < 2.5 && this.beds.plotAt(this.mouse.x, this.mouse.y);
        if (refill && this.watering.water < this.watering.capacity && !mouseOnPlot) {
            if (this.watering.refill()) {
                audio.refill();
                this.addFloat(this.player.x, this.player.y - 34, 'Can refilled', '#7fd1ff', 17);
            }
            return;
        }
        if (!t && refill) {
            if (this.watering.refill()) {
                audio.refill();
                this.addFloat(this.player.x, this.player.y - 34, 'Can refilled', '#7fd1ff', 17);
            }
            else
                this.say('Can is already full');
            return;
        }
        if (!t)
            return;
        const bed = this.beds.beds[t.bed];
        const r = t.plot >= 0 ? plotRect(t.bed, t.plot) : bedRect(t.bed);
        const fx = r.x + r.w / 2;
        const fy = r.y + 6;
        if (!bed.unlocked) {
            if (this.economy.spend(bed.unlockPrice)) {
                this.beds.unlockBed(t.bed);
                audio.coin();
                this.showBanner('NEW BED OPENED', `Bed ${t.bed + 1} joins the terrace`);
                this.addFloat(fx, fy, `-${bed.unlockPrice} coins`, '#ffe9b8', 18);
            }
            else {
                audio.denied();
                this.say(`Need ${bed.unlockPrice} coins for this bed`);
            }
            return;
        }
        if (t.plot < 0)
            return;
        const p = this.beds.plot(t.bed, t.plot);
        if (p.weed) {
            this.beds.pullWeed(t.bed, t.plot);
            audio.weed();
            this.addFloat(fx, fy, 'Weed pulled', '#b7e39a', 16);
            return;
        }
        if (p.species) {
            const species = SPECIES[p.species];
            if (phaseOf(p) === 'harvest') {
                const got = this.beds.harvest(t.bed, t.plot);
                if (got) {
                    this.economy.addHarvest(got.species, got.yield);
                    audio.harvest();
                    this.addFloat(fx, fy, `+${got.yield} ${species.name}`, '#ffe9b8', 19);
                    this.addFloat(fx, fy - 22, `worth ${species.sellPrice * got.yield}c`, '#ffd166', 15);
                }
                return;
            }
            if (p.moisture >= 88) {
                this.say('Soil is soaked — let it drink');
                return;
            }
            const canX = this.player.x + this.player.facing * 26;
            const canY = this.player.y - 14;
            const soaked = this.watering.pour(t.bed, t.plot, canX, canY);
            if (soaked.length === 0) {
                audio.denied();
                this.say('Can empty — refill at the barrel or well');
                return;
            }
            for (const s of soaked)
                this.beds.waterPlot(s.bed, s.plot);
            audio.water();
            return;
        }
        // Empty plot: plant the selected seed.
        if (this.economy.takeSeed(this.selectedSeed)) {
            this.beds.plant(t.bed, t.plot, this.selectedSeed);
            audio.plant();
            this.addFloat(fx, fy, `Planted ${SPECIES[this.selectedSeed].name}`, '#cdeac0', 16);
        }
        else {
            audio.denied();
            this.say(`No ${SPECIES[this.selectedSeed].name} seeds — open the shop (Tab)`);
        }
    }
    nextDay() {
        if (this.gameOver)
            return;
        audio.unlock();
        const { info, seasonChanged } = this.calendar.advanceDay();
        const report = this.beds.tickDay(info.weather, (s) => this.calendar.growthMultiplier(s.favoured, s.hard));
        const { expiredNow } = this.economy.tickDay(info.season);
        this.dayFade = 1;
        audio.dayBell();
        if (seasonChanged) {
            this.showBanner(`${info.season.toUpperCase()} ARRIVES`, this.calendar.palette.motto);
        }
        else if (report.becameReady.length > 0) {
            this.showBanner('HARVEST READY!', `${report.becameReady.length} plot${report.becameReady.length > 1 ? 's' : ''} ripe with golden sparkle`);
        }
        else {
            this.showBanner(`${info.season} · Day ${info.dayOfSeason}`, `${info.weather} — ${report.weedsSprouted} new weeds, ${report.dryBeds} dry beds`);
        }
        if (expiredNow.length > 0) {
            this.say(`Order expired: ${expiredNow.map((o) => SPECIES[o.species].name).join(', ')}`);
            audio.denied();
        }
        if (this.economy.won)
            this.gameOver = 'win';
        else if (this.economy.lost)
            this.gameOver = 'lose';
    }
    // ---- shop -----------------------------------------------------------------
    shopRows() {
        const rows = [];
        const season = this.calendar.season;
        for (const id of SPECIES_ORDER) {
            const s = SPECIES[id];
            const tag = s.favoured === season ? '×1.5 this season' : s.hard === season ? '×0.6 this season' : `${s.growDays} days`;
            rows.push({
                kind: 'seed', species: id, price: s.seedPrice,
                label: `${s.name} seed`, detail: `own ${this.economy.seeds[id]} · sells ${s.sellPrice}c · ${tag}`,
                enabled: this.economy.coins >= s.seedPrice,
            });
        }
        if (this.watering.level < 3) {
            const next = CAN_SPECS[(this.watering.level + 1)];
            rows.push({
                kind: 'can-head', price: next.price, label: `Can head: ${next.name}`,
                detail: `waters ${next.areaLabel} · capacity ${next.capacity}`,
                enabled: this.economy.coins >= next.price,
            });
        }
        const capStep = this.economy.capacityStep;
        const cap = CAPACITY_UPGRADES[capStep];
        if (cap) {
            rows.push({
                kind: 'can-capacity', step: capStep, price: cap.price, label: cap.name,
                detail: `can holds ${this.watering.capacity + cap.bonus} charges`,
                enabled: this.economy.coins >= cap.price,
            });
        }
        for (const bed of this.beds.beds) {
            if (!bed.unlocked) {
                rows.push({
                    kind: 'bed', bedIndex: bed.index, price: bed.unlockPrice,
                    label: `Open Bed ${bed.index + 1}`, detail: 'six fresh plots under the stones',
                    enabled: this.economy.coins >= bed.unlockPrice,
                });
            }
        }
        const value = this.economy.stockValue();
        rows.push({
            kind: 'sell', price: value, label: 'Sell whole crate',
            detail: `${this.economy.totalHarvest()} herbs at market price`, enabled: value > 0,
        });
        for (const order of this.economy.orders) {
            rows.push({
                kind: 'order', orderId: order.id, species: order.species, price: order.reward,
                label: `${order.client}: ${SPECIES[order.species].name} ×${order.qty}`,
                detail: `have ${this.economy.harvestStock[order.species]} · ${order.daysLeft}d left`,
                enabled: this.economy.canDeliver(order),
            });
        }
        return rows;
    }
    activateShopRow(index) {
        const rows = this.shopRows();
        const row = rows[index];
        if (!row || !row.enabled) {
            audio.denied();
            return;
        }
        audio.unlock();
        switch (row.kind) {
            case 'seed':
                if (row.species && this.economy.buySeed(row.species)) {
                    audio.coin();
                    this.selectedSeed = row.species;
                    this.say(`Bought ${SPECIES[row.species].name} seed`);
                }
                break;
            case 'can-head':
                if (this.economy.spend(row.price) && this.watering.upgradeHead()) {
                    audio.coin();
                    this.say(`Can upgraded: ${this.watering.spec.name}`);
                }
                break;
            case 'can-capacity':
                if (this.economy.spend(row.price) && this.watering.upgradeCapacity(row.step ?? 0)) {
                    this.economy.capacityStep += 1;
                    audio.coin();
                    this.say('Can belly widened');
                }
                break;
            case 'bed':
                if (row.bedIndex !== undefined && this.economy.spend(row.price) && this.beds.unlockBed(row.bedIndex)) {
                    audio.coin();
                    this.say(`Bed ${row.bedIndex + 1} opened`);
                }
                break;
            case 'sell': {
                const gained = this.economy.sellAll();
                if (gained > 0) {
                    audio.coin();
                    this.addFloat(640, 300, `+${gained} coins`, '#ffd166', 24);
                }
                break;
            }
            case 'order': {
                const done = row.orderId !== undefined ? this.economy.deliver(row.orderId, this.calendar.season) : null;
                if (done) {
                    audio.orderDone();
                    this.addFloat(640, 300, `Order fulfilled +${done.reward}`, '#b7e39a', 22);
                    if (this.economy.won)
                        this.gameOver = 'win';
                }
                break;
            }
        }
        this.shopIndex = Math.min(this.shopIndex, this.shopRows().length - 1);
    }
    // ---- feedback helpers -------------------------------------------------------
    addFloat(x, y, text, color, size = 16) {
        this.floats.push({ x, y, text, color, life: 0, maxLife: 1.5, size });
        if (this.floats.length > 8)
            this.floats.shift();
    }
    showBanner(title, sub) {
        this.banner = { title, sub, life: 0, maxLife: 3.2 };
    }
    say(text) {
        this.message = text;
        this.messageT = 3.4;
    }
    // ---- input --------------------------------------------------------------------
    onKey(code, down) {
        if (down)
            this.keys.add(code);
        else
            this.keys.delete(code);
        if (!down)
            return;
        audio.unlock();
        if (code === 'KeyM') {
            const muted = audio.toggleMute();
            this.say(muted ? 'Sound off' : 'Sound on');
            return;
        }
        if (code === 'KeyR') {
            this.restart();
            return;
        }
        if (this.shopOpen) {
            const rows = this.shopRows();
            if (code === 'ArrowDown' || code === 'KeyS')
                this.shopIndex = Math.min(rows.length - 1, this.shopIndex + 1);
            else if (code === 'ArrowUp' || code === 'KeyW')
                this.shopIndex = Math.max(0, this.shopIndex - 1);
            else if (code === 'Enter' || code === 'Space')
                this.activateShopRow(this.shopIndex);
            else if (code === 'Tab' || code === 'KeyB' || code === 'Escape')
                this.shopOpen = false;
            return;
        }
        if (code === 'Tab' || code === 'KeyB') {
            this.shopOpen = true;
            this.shopIndex = 0;
            audio.click();
        }
        else if (code === 'KeyN')
            this.nextDay();
        else if (code === 'KeyE' || code === 'Space')
            this.interact();
        else if (/^Digit[1-6]$/.test(code)) {
            const id = SPECIES_ORDER[Number(code.slice(5)) - 1];
            this.selectedSeed = id;
            audio.click();
        }
    }
    onClick(x, y) {
        audio.unlock();
        this.mouse = { x, y };
        this.mouseMovedAt = this.time;
        if (this.gameOver)
            return;
        const hit = (r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
        if (hit(UI.nextDay)) {
            this.nextDay();
            return;
        }
        if (hit(UI.shop)) {
            this.shopOpen = !this.shopOpen;
            audio.click();
            return;
        }
        if (hit(UI.mute)) {
            audio.toggleMute();
            return;
        }
        if (hit(UI.restart)) {
            this.restart();
            return;
        }
        if (this.shopOpen) {
            const rows = this.shopRows();
            for (let i = 0; i < rows.length; i++) {
                if (hit(shopRowRect(i))) {
                    this.shopIndex = i;
                    this.activateShopRow(i);
                    return;
                }
            }
            return;
        }
        for (let i = 0; i < SPECIES_ORDER.length; i++) {
            if (hit(seedSlotRect(i))) {
                this.selectedSeed = SPECIES_ORDER[i];
                audio.click();
                return;
            }
        }
        const found = this.beds.plotAt(x, y);
        if (found) {
            const bedR = bedRect(found.bed);
            const tx = Math.max(bedR.x - 22, Math.min(bedR.x + bedR.w + 22, x));
            const ty = this.player.y < bedR.y + bedR.h / 2 ? bedR.y - 20 : bedR.y + bedR.h + 20;
            this.moveTarget = { x: tx, y: ty, bed: found.bed, plot: found.plot };
        }
        else {
            this.moveTarget = { x, y, bed: -1, plot: -1 };
        }
    }
    // ---- simulation ------------------------------------------------------------------
    update(dt) {
        this.time += dt;
        if (this.banner) {
            this.banner.life += dt;
            if (this.banner.life >= this.banner.maxLife)
                this.banner = null;
        }
        for (const f of this.floats)
            f.life += dt;
        this.floats = this.floats.filter((f) => f.life < f.maxLife);
        if (this.dayFade > 0)
            this.dayFade = Math.max(0, this.dayFade - dt * 1.6);
        if (this.messageT > 0) {
            this.messageT -= dt;
            if (this.messageT <= 0)
                this.message = '';
        }
        this.watering.update(dt);
        if (this.shopOpen || this.gameOver)
            return;
        // Movement: keys first, then click-to-walk.
        let mx = 0, my = 0;
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft'))
            mx -= 1;
        if (this.keys.has('KeyD') || this.keys.has('ArrowRight'))
            mx += 1;
        if (this.keys.has('KeyW') || this.keys.has('ArrowUp'))
            my -= 1;
        if (this.keys.has('KeyS') || this.keys.has('ArrowDown'))
            my += 1;
        if (mx !== 0 || my !== 0)
            this.moveTarget = null;
        else if (this.moveTarget) {
            const dx = this.moveTarget.x - this.player.x;
            const dy = this.moveTarget.y - this.player.y;
            const d = Math.hypot(dx, dy);
            if (d < 7) {
                const arrived = this.moveTarget;
                this.moveTarget = null;
                if (arrived.bed >= 0) {
                    this.interactTarget({ bed: arrived.bed, plot: arrived.plot, action: this.actionFor(arrived.bed, arrived.plot) });
                }
            }
            else {
                mx = dx / d;
                my = dy / d;
            }
        }
        const len = Math.hypot(mx, my);
        this.player.moving = len > 0;
        if (len > 0) {
            const speed = 215;
            const stepX = (mx / len) * speed * dt;
            const stepY = (my / len) * speed * dt;
            // Per-axis collision so the gardener slides along bed walls and
            // through the gaps between terraces instead of sticking.
            this.player.x += stepX;
            if (this.insideBed())
                this.player.x -= stepX;
            this.player.y += stepY;
            if (this.insideBed())
                this.player.y -= stepY;
            this.pushOutOfBeds();
            this.player.x = Math.max(258, Math.min(1062, this.player.x));
            this.player.y = Math.max(96, Math.min(590, this.player.y));
            if (mx !== 0)
                this.player.facing = mx > 0 ? 1 : -1;
            this.player.walkPhase += dt;
        }
        this.pushOutOfBeds();
    }
    insideBed() {
        const p = this.player;
        const ex = 5;
        for (const bed of this.beds.beds) {
            const r = bedRect(bed.index);
            if (p.x > r.x - ex && p.x < r.x + r.w + ex && p.y > r.y - ex && p.y < r.y + r.h + ex)
                return true;
        }
        return false;
    }
    /** If the gardener somehow ends up inside a bed, push to the nearest edge. */
    pushOutOfBeds() {
        const p = this.player;
        const ex = 5;
        for (const bed of this.beds.beds) {
            const r = bedRect(bed.index);
            if (p.x > r.x - ex && p.x < r.x + r.w + ex && p.y > r.y - ex && p.y < r.y + r.h + ex) {
                const left = p.x - (r.x - ex);
                const right = r.x + r.w + ex - p.x;
                const top = p.y - (r.y - ex);
                const bottom = r.y + r.h + ex - p.y;
                const min = Math.min(left, right, top, bottom);
                if (min === left)
                    p.x = r.x - ex;
                else if (min === right)
                    p.x = r.x + r.w + ex;
                else if (min === top)
                    p.y = r.y - ex;
                else
                    p.y = r.y + r.h + ex;
            }
        }
    }
    view() {
        return {
            calendar: this.calendar, beds: this.beds, watering: this.watering, economy: this.economy,
            player: this.player, target: this.shopOpen ? null : this.target(),
            selectedSeed: this.selectedSeed,
            shopOpen: this.shopOpen, shopRows: this.shopOpen ? this.shopRows() : [], shopIndex: this.shopIndex,
            floats: this.floats, banner: this.banner, time: this.time, dayFade: this.dayFade,
            gameOver: this.gameOver, mouse: this.mouse, muted: audio.muted, message: this.message,
        };
    }
    state() {
        const info = this.calendar.today;
        return {
            season: info.season, day: info.day, dayOfSeason: info.dayOfSeason, weather: info.weather,
            coins: this.economy.coins, fulfilled: this.economy.fulfilled, expired: this.economy.expired,
            score: this.economy.score, gameOver: this.gameOver, shopOpen: this.shopOpen,
            water: this.watering.water, capacity: this.watering.capacity, canLevel: this.watering.level,
            player: { x: Math.round(this.player.x), y: Math.round(this.player.y) },
            target: this.target(),
            attention: this.beds.attention(),
            beds: this.beds.beds.map((b) => ({
                unlocked: b.unlocked,
                plots: b.plots.map((p) => ({ species: p.species, phase: phaseOf(p), growth: Math.round(p.growth * 100) / 100, moisture: Math.round(p.moisture), weed: p.weed })),
            })),
            seeds: { ...this.economy.seeds }, stock: { ...this.economy.harvestStock },
            orders: this.economy.orders.map((o) => ({ species: o.species, qty: o.qty, reward: o.reward, daysLeft: o.daysLeft, ready: this.economy.canDeliver(o) })),
        };
    }
}
const game = new Game(BASE_SEED);
// ---- screenshot staging -----------------------------------------------------
function stageScene(name) {
    const b = game.beds;
    const fill = (bed, species, growth, moisture) => {
        for (let p = 0; p < 6; p++)
            b.stagePlot(bed, p, species, growth, moisture);
    };
    if (name === 'spring') {
        game.calendar.stageDay(4, 'Sunny');
        fill(0, 'sunpetal', 1, 62);
        fill(1, 'moonberry', 0.8, 58);
        fill(2, 'dewleaf', 0.45, 30);
        fill(3, 'emberroot', 0.12, 82);
        b.stagePlot(4, 0, 'sunpetal', 0.8, 60);
        b.stagePlot(4, 1, 'sunpetal', 1, 66);
        b.stagePlot(4, 2, null, 0, 40, true);
        b.stagePlot(4, 3, 'dewleaf', 1, 70);
        b.stagePlot(4, 4, 'dewleaf', 0.5, 44);
        b.stagePlot(4, 5, 'moonberry', 0.35, 52);
        fill(5, 'frostfern', 0.5, 55);
        game.economy.stage(486, { sunpetal: 4, dewleaf: 5, moonberry: 2, emberroot: 3, frostfern: 2, starbloom: 1 }, { sunpetal: 3, moonberry: 2, dewleaf: 1 }, 5);
        game.economy.orders = [
            { id: 91, species: 'sunpetal', qty: 3, reward: 115, daysLeft: 4, client: 'Widow Bramble' },
            { id: 92, species: 'moonberry', qty: 2, reward: 115, daysLeft: 3, client: 'Sister Wren' },
            { id: 93, species: 'emberroot', qty: 3, reward: 230, daysLeft: 6, client: 'Old Tallow' },
        ];
        game.selectedSeed = 'moonberry';
        const pr = plotRect(2, 3);
        game.player.x = pr.x + pr.w / 2;
        game.player.y = bedRect(2).y + bedRect(2).h + 20;
        game.player.facing = 1;
        const slot = seedSlotRect(2);
        game.mouse = { x: slot.x + slot.w / 2, y: slot.y + slot.h / 2 };
        game.watering.stagePour(2, 3, game.player.x + 29, game.player.y - 16);
        game.watering.water = 5;
        b.waterPlot(2, 3);
        game.showBanner('HARVEST READY!', 'Sunpetal bed is ripe — gather with E');
        game.addFloat(bedRect(0).x + 90, bedRect(0).y + 30, '+24', '#ffd166', 20);
        game.addFloat(bedRect(4).x + 90, bedRect(4).y + 30, '+36', '#ffd166', 20);
    }
    else if (name === 'shop') {
        game.calendar.stageDay(6, 'Morning Mist');
        fill(0, 'sunpetal', 1, 60);
        b.stagePlot(0, 0, null, 0, 74);
        b.stagePlot(0, 1, null, 0, 70);
        fill(1, 'dewleaf', 0.8, 64);
        fill(2, 'moonberry', 0.5, 58);
        fill(3, 'emberroot', 0.35, 66);
        fill(4, 'frostfern', 0.8, 52);
        fill(5, 'sunpetal', 0.45, 48);
        game.economy.stage(642, { sunpetal: 2, dewleaf: 4, moonberry: 1, emberroot: 2, frostfern: 3, starbloom: 0 }, { sunpetal: 5, moonberry: 4, dewleaf: 3 }, 6);
        game.economy.orders = [
            { id: 94, species: 'moonberry', qty: 3, reward: 173, daysLeft: 2, client: 'Maud the Midwife' },
            { id: 95, species: 'sunpetal', qty: 4, reward: 154, daysLeft: 5, client: 'Pell the Carter' },
            { id: 96, species: 'starbloom', qty: 2, reward: 272, daysLeft: 7, client: 'Captain Sorrel' },
        ];
        game.player.x = 640;
        game.player.y = 520;
        game.shopOpen = true;
        const rows = game.shopRows();
        game.shopIndex = Math.max(0, rows.findIndex((r) => r.kind === 'order'));
        game.addFloat(bedRect(0).x + 70, bedRect(0).y + 40, '+36 Moonberry', '#ffe9b8', 19);
        game.addFloat(bedRect(0).x + 110, bedRect(0).y + 76, '+24 Sunpetal', '#ffd166', 18);
        game.addFloat(bedRect(0).x + 60, bedRect(0).y + 110, 'Harvested!', '#b7e4a8', 17);
    }
    else if (name === 'autumn') {
        game.calendar.stageDay(17, 'Sunny');
        fill(0, 'moonberry', 1, 64);
        fill(1, 'starbloom', 0.82, 58);
        fill(2, 'moonberry', 0.55, 60);
        fill(3, 'sunpetal', 0.4, 46);
        fill(4, 'starbloom', 1, 66);
        fill(5, 'dewleaf', 0.3, 50);
        game.economy.stage(812, { sunpetal: 3, dewleaf: 2, moonberry: 4, emberroot: 2, frostfern: 2, starbloom: 2 }, { moonberry: 5, starbloom: 1 }, 8);
        game.economy.orders = [
            { id: 97, species: 'moonberry', qty: 4, reward: 230, daysLeft: 3, client: 'Auntie Myrrh' },
            { id: 98, species: 'starbloom', qty: 2, reward: 272, daysLeft: 5, client: 'Brother Fenwick' },
            { id: 99, species: 'frostfern', qty: 3, reward: 182, daysLeft: 6, client: 'Sister Wren' },
        ];
        game.player.x = 500;
        game.player.y = 512;
        game.showBanner('AUTUMN ARRIVES', 'Moonberry & Starbloom ripen gold ×1.5');
    }
    else if (name === 'rain') {
        game.calendar.stageDay(20, 'Light Rain');
        game.beds.unlockBed(6);
        game.beds.unlockBed(7);
        game.watering.upgradeHead();
        game.watering.upgradeHead();
        game.watering.upgradeCapacity(0);
        fill(0, 'starbloom', 0.85, 94);
        fill(1, 'moonberry', 1, 96);
        fill(2, 'sunpetal', 0.6, 92);
        fill(3, 'emberroot', 0.8, 90);
        fill(4, 'dewleaf', 1, 95);
        fill(5, 'frostfern', 0.5, 91);
        fill(6, 'starbloom', 1, 93);
        fill(7, 'moonberry', 0.45, 89);
        game.economy.stage(1040, { sunpetal: 5, dewleaf: 4, moonberry: 3, emberroot: 3, frostfern: 3, starbloom: 2 }, { moonberry: 4, starbloom: 2, dewleaf: 3 }, 10);
        game.economy.orders = [
            { id: 100, species: 'starbloom', qty: 2, reward: 272, daysLeft: 4, client: 'Captain Sorrel' },
            { id: 101, species: 'moonberry', qty: 3, reward: 173, daysLeft: 2, client: 'Widow Bramble' },
            { id: 102, species: 'emberroot', qty: 4, reward: 307, daysLeft: 6, client: 'Old Tallow' },
        ];
        game.player.x = 980;
        game.player.y = 512;
        game.player.facing = -1;
        game.showBanner('LIGHT RAIN', 'The rain waters every bed — can stays full');
    }
}
// ---- wiring -------------------------------------------------------------------
function toCanvas(ev) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
        y: ((ev.clientY - rect.top) / rect.height) * canvas.height,
    };
}
window.addEventListener('keydown', (ev) => {
    if (['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.code))
        ev.preventDefault();
    game.onKey(ev.code, true);
});
window.addEventListener('keyup', (ev) => game.onKey(ev.code, false));
canvas.addEventListener('mousemove', (ev) => {
    const p = toCanvas(ev);
    game.mouse = p;
    game.mouseMovedAt = game.time;
});
canvas.addEventListener('mousedown', (ev) => {
    const p = toCanvas(ev);
    game.onClick(p.x, p.y);
});
const hook = {
    state: () => game.state(),
    stage: (name) => stageScene(name),
    interact: () => game.interact(),
    nextDay: () => game.nextDay(),
    openShop: () => { game.shopOpen = true; game.shopIndex = 0; },
    closeShop: () => { game.shopOpen = false; },
    activateRow: (i) => game.activateShopRow(i),
    shopRows: () => game.shopRows().map((r) => ({ kind: r.kind, label: r.label, enabled: r.enabled, price: r.price, species: r.species ?? null })),
    selectSeed: (id) => { game.selectedSeed = id; },
    teleport: (x, y) => { game.player.x = x; game.player.y = y; },
    plotCenter: (bed, plot) => {
        const r = plotRect(bed, plot);
        return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    },
    bedCenter: (bed) => {
        const r = bedRect(bed);
        return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    },
    refillPoint: (i) => {
        const p = i === 0 ? { x: 316, y: 512 } : { x: 1018, y: 512 };
        return p;
    },
    shopRowCenter: (i) => {
        const r = shopRowRect(i);
        return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    },
    uiCenter: (name) => {
        const r = UI[name];
        return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    },
    seedSlotCenter: (i) => {
        const r = seedSlotRect(i);
        return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    },
    canvasStats: () => {
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const hist = new Array(256).fill(0);
        let sum = 0;
        let sumSq = 0;
        let nonBlank = 0;
        const n = canvas.width * canvas.height;
        for (let i = 0; i < img.data.length; i += 16) {
            const lum = Math.round(0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]);
            hist[lum] = hist[lum] + 1;
            sum += lum;
            sumSq += lum * lum;
            if (lum > 8)
                nonBlank += 1;
        }
        const samples = n / 4;
        const mean = sum / samples;
        const variance = sumSq / samples - mean * mean;
        let entropy = 0;
        for (const count of hist) {
            if (count > 0) {
                const p = count / samples;
                entropy -= p * Math.log2(p);
            }
        }
        return { variance: Math.round(variance), entropy: Math.round(entropy * 100) / 100, nonBlank: Math.round((nonBlank / samples) * 1000) / 10 };
    },
};
window.__VT = hook;
if (SHOT)
    stageScene(SHOT);
else
    game.showBanner('SPRING · DAY 1', 'Plant, water, and fulfil 12 apothecary orders');
let last = performance.now();
let frames = 0;
function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.update(dt);
    if (SHOT === 'spring') {
        game.watering.stagePour(2, 3, game.player.x + 29, game.player.y - 16);
        game.watering.water = 5;
        game.floats = [
            { x: bedRect(0).x + 90, y: bedRect(0).y + 64, text: '+24 Sunpetal', color: '#ffd166', life: 0.3, maxLife: 1.5, size: 19 },
            { x: bedRect(4).x + 90, y: bedRect(4).y + 64, text: '+36 Moonberry', color: '#ffe9b8', life: 0.3, maxLife: 1.5, size: 19 },
        ];
    }
    if (SHOT === 'shop') {
        game.floats = [
            { x: 292, y: 178, text: '+36 Moonberry', color: '#ffe9b8', life: 0.32, maxLife: 1.5, size: 20 },
            { x: 298, y: 214, text: '+24 Sunpetal', color: '#ffd166', life: 0.32, maxLife: 1.5, size: 19 },
            { x: 288, y: 248, text: 'Harvested!', color: '#b7e4a8', life: 0.32, maxLife: 1.5, size: 18 },
        ];
    }
    renderer.draw(game.view());
    frames += 1;
    if (SHOT && frames >= 45) {
        window.__shotReady = true;
    }
    requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
