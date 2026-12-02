// Verdant Terrace screenshot runner: deterministic staged scenes via ?shot=.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdirSync, statSync } from 'node:fs';

const require = createRequire('/home/hatch/workspace/skill-proofs/x.js');
const { chromium } = require('playwright-core');
const chromePath = join(process.env.HOME, '.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell');
const PORT = 8107;
const shots = [
  ['spring', '01-spring-watering.png'],
  ['shop', '02-harvest-shop.png'],
  ['autumn', '03-autumn-shift.png'],
  ['rain', '04-rainy-sanctuary.png'],
];

const server = spawn('node', ['serve.ts'], { cwd: process.cwd(), stdio: 'ignore', env: { ...process.env, PORT: String(PORT) } });
await new Promise((r) => setTimeout(r, 900));
const browser = await chromium.launch({ executablePath: chromePath, args: ['--no-sandbox', '--disable-gpu'] });
mkdirSync('screenshots', { recursive: true });
for (const [scene, file] of shots) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`http://localhost:${PORT}/?seed=20261203&shot=${scene}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__shotReady === true, { timeout: 20000 });
  await page.waitForTimeout(250);
  const path = join('screenshots', file);
  await page.screenshot({ path, type: 'png' });
  const kb = Math.round(statSync(path).size / 1024);
  console.log(`${file}: ${kb} KiB`);
  await page.close();
}
await browser.close();
server.kill();
