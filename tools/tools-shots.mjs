// Hi-res screenshots of the real app for the poster and deck. Starts its own server on a temp data folder.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process'; import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const PORT = 4814, BASE = `http://localhost:${PORT}`, sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'snag-shot-')) }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await sleep(250); }
const b = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await (await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light' })).newPage();
await page.goto(BASE); await page.waitForSelector('#qList .row');
await page.click('[data-a="menu"]'); await page.click('[data-a="reset"]'); await sleep(600);
const ONLY = process.env.ONLY;
if (!ONLY) {
// a day of driver voice reports, so Insights shows causes from real voice notes
await page.click('[data-a="menu"]'); await page.click('[data-a="sim-day"]');
await page.waitForSelector('.why ol', { timeout: 180000 });
await page.waitForFunction(() => /reports (sent|read)/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 180000 });
await sleep(800);
await page.locator('.why').screenshot({ path: path.join(OUT, 'app-why.png') });
await page.screenshot({ path: path.join(OUT, 'app-insights.png') });
await page.click('[data-a="tab"][data-t="queue"]'); await sleep(500);
await page.click('#qList .row >> nth=0'); await page.waitForSelector('#casePane .cid'); await sleep(500);
await page.screenshot({ path: path.join(OUT, 'app-queue-case.png') });
}
await page.setViewportSize({ width: 1440, height: 1800 }); await page.click('[data-a="tab"][data-t="driver"]'); await sleep(400);
await page.click('[data-a="dstop"] >> nth=0'); await page.click('[data-a="dtype"][data-t="failed_delivery"]');
await page.selectOption('[data-a="dsample"]', 'v01'); await page.waitForSelector('.heard', { timeout: 60000 }); await sleep(500);
await page.evaluate(() => document.querySelectorAll('.phone, .phone *').forEach(e => { if (e.scrollHeight > e.clientHeight + 4) e.scrollTop = e.scrollHeight; })); await sleep(300);
await page.locator('.phone').screenshot({ path: path.join(OUT, 'app-driver-phone.png') });
await b.close(); srv.kill('SIGTERM'); console.log('shots ok');
