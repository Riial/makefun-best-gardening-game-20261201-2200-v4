// playtest.mjs — deterministic bot playtest for Verdant Terrace.
// Serves game/, drives real keyboard/mouse input in headless Chromium,
// asserts every loop transition (plant -> water -> weed -> harvest ->
// sell -> order -> upgrade -> season -> win/lose -> restart), and
// proves zero console errors and zero external network requests.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const require = createRequire('/home/hatch/workspace/skill-proofs/x.js');
const { chromium } = require('playwright-core');
const chromePath = join(process.env.HOME, '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const PORT = 8097;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const server = spawn('node', ['serve.ts'], { cwd: here, stdio: 'ignore', env: { ...process.env, PORT: String(PORT) } });
await new Promise((r) => setTimeout(r, 900));

const browser = await chromium.launch({ executablePath: chromePath, args: ['--no-sandbox', '--disable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const consoleErrors = [];
const externalRequests = [];
let totalRequests = 0;
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
page.on('pageerror', (err) => consoleErrors.push(String(err)));
page.on('request', (req) => {
  totalRequests += 1;
  const url = req.url();
  if (!url.startsWith(`http://localhost:${PORT}`) && !url.startsWith('data:')) externalRequests.push(url);
});

const state = () => page.evaluate(() => window.__VT.state());
const waitFor = async (fn, timeout = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await fn()) return true;
    await page.waitForTimeout(90);
  }
  return false;
};
const clickAt = async (pt) => { await page.mouse.click(pt.x, pt.y); };
const plotCenter = (bed, plot) => page.evaluate(([b, p]) => window.__VT.plotCenter(b, p), [bed, plot]);
const teleport = (x, y) => page.evaluate(([a, b]) => window.__VT.teleport(a, b), [x, y]);
const pressE = async () => { await page.keyboard.press('KeyE'); await page.waitForTimeout(120); };
const nextDay = async () => { await page.keyboard.press('KeyN'); await page.waitForTimeout(160); };

await page.goto(`http://localhost:${PORT}/?seed=20261203`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__VT && window.__VT.state().day === 1);

let s = await state();
check('initial state: Spring day 1, 60 coins, 6 beds open',
  s.season === 'Spring' && s.day === 1 && s.coins === 60 && s.beds.filter((b) => b.unlocked).length === 6,
  `season=${s.season} coins=${s.coins}`);

// Keyboard movement.
const before = (await state()).player;
await page.keyboard.down('KeyD');
await page.waitForTimeout(450);
await page.keyboard.up('KeyD');
const afterMove = (await state()).player;
check('WASD movement moves the gardener', afterMove.x > before.x + 30, `x ${before.x} -> ${afterMove.x}`);

// Click a plot: walk there and plant the selected seed (sunpetal).
await clickAt(await plotCenter(0, 0));
check('click plot walks + plants', await waitFor(async () => (await state()).beds[0].plots[0].species === 'sunpetal'),
  'bed0 plot0 planted');
s = await state();
check('planting spends a seed', s.seeds.sunpetal === 5, `sunpetal seeds=${s.seeds.sunpetal}`);

// Water it with E (mouse fresh on the plot, gardener beside the bed).
const moistureBefore = s.beds[0].plots[0].moisture;
await page.mouse.move(...Object.values(await plotCenter(0, 0)));
await pressE();
s = await state();
check('E waters: moisture rises, can charge falls',
  s.beds[0].plots[0].moisture > moistureBefore && s.water === s.capacity - 1,
  `moisture ${moistureBefore} -> ${s.beds[0].plots[0].moisture}, water=${s.water}`);

// Plant the rest of bed 0 with clicks, then grow to harvest over days.
for (let p = 1; p < 6; p++) {
  await clickAt(await plotCenter(0, p));
  await waitFor(async () => (await state()).beds[0].plots[p].species === 'sunpetal');
}
s = await state();
check('whole bed planted by mouse', s.beds[0].plots.every((p) => p.species === 'sunpetal'));
check('seed pouch empty after 6 plants', s.seeds.sunpetal === 0);

// Grow: water when dry, pull any weed that sprouts, advance days.
// A moonberry in bed 1 grows at Spring x1.0, slow enough to observe Blooming.
await page.keyboard.press('Digit3'); // moonberry slot
await clickAt(await plotCenter(1, 0));
await waitFor(async () => (await state()).beds[1].plots[0].species === 'moonberry');
await page.keyboard.press('Digit1');
let sawSprout = false;
let sawBlooming = false;
let weedPulled = false;
const waterBed = async (bed) => {
  const st = await state();
  for (let p = 0; p < 6; p++) {
    if (st.beds[bed].plots[p].species && st.beds[bed].plots[p].phase !== 'harvest' && st.beds[bed].plots[p].moisture < 60) {
      const c = await plotCenter(bed, p);
      await teleport(c.x, c.y + 74);
      await page.mouse.move(c.x, c.y);
      await pressE();
    }
  }
};
const refillIfLow = async () => {
  const st = await state();
  if (st.water <= 1) {
    const rp = await page.evaluate(() => window.__VT.refillPoint(0));
    await teleport(rp.x, rp.y);
    await page.mouse.move(640, 540); // mouse away from plots: refill wins
    await pressE();
    const refilled = await state();
    check('refill at rain barrel restores can', refilled.water === refilled.capacity, `water=${refilled.water}`);
  }
};
for (let day = 0; day < 9; day++) {
  s = await state();
  const phases = s.beds[0].plots.map((p) => p.phase);
  const moonPhase = s.beds[1].plots[0].phase;
  if (phases.includes('sprout') || moonPhase === 'sprout') sawSprout = true;
  if (phases.includes('blooming') || moonPhase === 'blooming') sawBlooming = true;
  if (!weedPulled) {
    outer: for (let b = 0; b < 6; b++) {
      for (let p = 0; p < 6; p++) {
        if (s.beds[b].plots[p].weed) {
          const c = await plotCenter(b, p);
          await teleport(c.x, c.y + 74);
          await page.mouse.move(c.x, c.y);
          await pressE();
          weedPulled = !(await state()).beds[b].plots[p].weed;
          check('weeds sprout and E pulls them', weedPulled, `bed ${b} plot ${p}`);
          break outer;
        }
      }
    }
  }
  if (phases.every((p) => p === 'harvest') && sawBlooming) break;
  await waterBed(0);
  await waterBed(1);
  await refillIfLow();
  await nextDay();
}
s = await state();
check('phases progress Planted -> Sprout -> Blooming', sawSprout && sawBlooming, `sprout=${sawSprout} blooming=${sawBlooming}`);
check('sunpetal reaches Harvest-Ready', s.beds[0].plots.every((p) => p.phase === 'harvest'),
  s.beds[0].plots.map((p) => p.phase).join(','));
if (!weedPulled) check('weeds sprout and E pulls them', false, 'no weed appeared during growth');

// Harvest all six sunpetal plots.
for (let p = 0; p < 6; p++) {
  const c = await plotCenter(0, p);
  await teleport(c.x, c.y + 74);
  await page.mouse.move(c.x, c.y);
  await pressE();
}
s = await state();
check('harvest fills the crate', s.stock.sunpetal === 6, `sunpetal stock=${s.stock.sunpetal}`);

// Shop: deliver a ready order first (before deadlines bite), then buy, sell, upgrade.
await page.keyboard.press('Tab');
await page.waitForTimeout(200);
s = await state();
check('Tab opens the shop', s.shopOpen === true);
const rows = () => page.evaluate(() => window.__VT.shopRows());
const clickRow = async (pred) => {
  const list = await rows();
  const idx = list.findIndex(pred);
  if (idx < 0) return false;
  await clickAt(await page.evaluate((i) => window.__VT.shopRowCenter(i), idx));
  await page.waitForTimeout(140);
  return true;
};
const fulfilledBefore = s.fulfilled;
const delivered = await clickRow((r) => r.kind === 'order' && r.enabled);
s = await state();
check('apothecary order delivered from shop', delivered && s.fulfilled > fulfilledBefore,
  `fulfilled=${s.fulfilled} coins=${s.coins}`);
const coinsBeforeBuy = s.coins;
const seedsBefore = s.seeds.dewleaf;
await clickRow((r) => r.kind === 'seed' && r.species === 'dewleaf');
s = await state();
check('shop buys a seed', s.seeds.dewleaf === seedsBefore + 1 && s.coins === coinsBeforeBuy - 6, `dewleaf=${s.seeds.dewleaf} coins=${s.coins}`);
const coinsBeforeSell = s.coins;
await clickRow((r) => r.kind === 'sell' && r.enabled);
s = await state();
check('selling the crate pays coins', s.coins > coinsBeforeSell && s.stock.sunpetal === 0, `coins=${s.coins}`);
await clickRow((r) => r.kind === 'can-head' && r.enabled);
s = await state();
check('can head upgrades to 3-plot bar', s.canLevel === 2 && s.capacity === 10, `canLevel=${s.canLevel} capacity=${s.capacity} coins=${s.coins}`);
// Area watering: one pour on the planted plot now soaks its whole row.
await page.keyboard.press('Tab');
await page.waitForTimeout(150);
await page.evaluate(() => window.__VT.selectSeed('dewleaf'));
// A weed may sit on the plot: first click pulls it, second plants.
for (let attempt = 0; attempt < 3; attempt++) {
  await clickAt(await plotCenter(2, 0));
  if (await waitFor(async () => (await state()).beds[2].plots[0].species === 'dewleaf')) break;
}
const c0 = await plotCenter(2, 0);
await teleport(c0.x, c0.y + 74);
await page.mouse.move(c0.x, c0.y);
const dryBefore = (await state()).beds[2].plots.map((p) => p.moisture);
await pressE();
s = await state();
const rowWet = [0, 1, 2].every((p) => s.beds[2].plots[p].moisture > dryBefore[p]);
check('level-2 can waters 3 plots in a row', rowWet, `moisture ${dryBefore.slice(0, 3)} -> ${s.beds[2].plots.slice(0, 3).map((p) => p.moisture)}`);

// Season change: advance to day 8.
for (let i = 0; i < 10 && (await state()).season === 'Spring'; i++) await nextDay();
s = await state();
check('season wheel turns to Summer', s.season === 'Summer', `day=${s.day}`);

// Win path: stage the rainy sanctuary (10 fulfilled), deliver two ready orders.
await page.evaluate(() => window.__VT.stage('rain'));
await page.waitForTimeout(200);
await page.keyboard.press('Tab');
await page.waitForTimeout(200);
for (let round = 0; round < 2; round++) {
  await clickRow((r) => r.kind === 'order' && r.enabled);
}
s = await state();
check('12 fulfilled orders win the year', s.gameOver === 'win' && s.fulfilled >= 12, `fulfilled=${s.fulfilled} gameOver=${s.gameOver}`);

// Restart resets.
await page.keyboard.press('KeyR');
await page.waitForTimeout(250);
s = await state();
check('R restarts a fresh year', s.day === 1 && s.coins === 60 && s.gameOver === null, `day=${s.day} coins=${s.coins}`);

// Lose path: let three orders expire.
for (let i = 0; i < 24 && (await state()).gameOver !== 'lose'; i++) await nextDay();
s = await state();
check('three expired orders lose the year', s.gameOver === 'lose' && s.expired >= 3, `expired=${s.expired}`);

// Canvas inspector: rich, non-blank frame.
await page.evaluate(() => window.__VT.stage('spring'));
await page.waitForTimeout(400);
const stats = await page.evaluate(() => window.__VT.canvasStats());
check('canvas inspector: varied, non-blank frame', stats.variance > 800 && stats.entropy > 3.5 && stats.nonBlank > 90,
  `variance=${stats.variance} entropy=${stats.entropy} nonBlank=${stats.nonBlank}%`);

// Determinism: same seed, same script, same state.
const runScript = async () => {
  await page.goto(`http://localhost:${PORT}/?seed=20261203`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__VT && window.__VT.state().day === 1);
  await clickAt(await plotCenter(1, 2));
  await waitFor(async () => (await state()).beds[1].plots[2].species === 'sunpetal');
  await nextDay();
  await nextDay();
  const st = await state();
  return JSON.stringify({ beds: st.beds, coins: st.coins, orders: st.orders, weather: st.weather });
};
const run1 = await runScript();
const run2 = await runScript();
check('deterministic: same seed reproduces same garden', run1 === run2);

check('zero console/page errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
check('zero external network requests', externalRequests.length === 0, `${totalRequests} requests, external: ${externalRequests.join(',')}`);

await browser.close();
server.kill();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
