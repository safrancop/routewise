// Escalate to manager: a dispatcher escalates in one browser, the manager sees it in another without reloading.
// Usage: node tests/escalate.mjs   (starts its own server on a temp data folder)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DIR, 'results', 'escalate'); fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4813, BASE = `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-esc-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const server = spawn(process.execPath, ['server.mjs'], { cwd: DIR, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await sleep(250); }

const log = []; let ok = 0, n = 0;
const check = (name, pass, saw = '') => { n++; if (pass) ok++; log.push(`${pass ? 'ok  ' : 'MISS'} ${name}${saw ? '  [saw: ' + saw + ']' : ''}`); };
const caseOf = async id => (await (await fetch(BASE + '/api/state')).json()).state.cases.find(c => c.id === id);

const browser = await chromium.launch({ executablePath: CHROME });
const user = async who => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(BASE); await page.waitForSelector('#qList .row');
  await page.selectOption('#who', who); await page.waitForTimeout(300); page.errs = errs; return page;
};
try {
  const A = await user('priya');
  await A.click('[data-a="menu"]'); await A.click('[data-a="reset"]'); await A.waitForTimeout(600);
  const B = await user('jamal');
  const X = await A.evaluate(() => S.cases.find(c => c.status !== 'resolved' && c.owner === 'priya').id);
  log.push(`Case ${X}, owner Priya (browser A); manager Jamal (browser B)`);
  await B.click('[data-a="filter"][data-f="esc"]');
  check('manager sees an Escalated chip at 0 before', (await B.textContent('[data-a="filter"][data-f="esc"]')).includes('0'));
  await A.click(`#qList .row[data-id="${X}"]`); await A.waitForSelector('#escIn');
  await A.fill('#escIn', 'Customer threatens to cancel the contract');
  await A.click('[data-a="escalate"]'); await A.waitForTimeout(400);
  let c = await caseOf(X);
  check('server stores the escalation', !!(c.escalated && c.escalated.by === 'priya'), JSON.stringify(c.escalated));
  check('owner is unchanged (Priya)', c.owner === 'priya', c.owner);
  let seen = false; const t0 = Date.now();
  while (Date.now() - t0 < 4500) { if ((await B.textContent('[data-a="filter"][data-f="esc"]')).includes('1') && await B.$(`#qList .row[data-id="${X}"] .esc-f`)) { seen = true; break; } await sleep(250); }
  check(`manager sees chip count 1 and the flag without reload (${((Date.now() - t0) / 1000).toFixed(1)} s)`, seen);
  await B.click(`#qList .row[data-id="${X}"]`); await B.waitForSelector('[data-a="esc-done"]');
  await B.click('[data-a="filter"][data-f="esc"]'); await sleep(3900);
  await A.screenshot({ path: path.join(OUT, 'case-escalated.png') });
  await A.locator('.hist-list').scrollIntoViewIfNeeded(); await sleep(300);
  await A.screenshot({ path: path.join(OUT, 'case-history.png') });
  await B.screenshot({ path: path.join(OUT, 'manager-queue.png') });
  await B.click('[data-a="esc-done"]'); await B.waitForTimeout(400);
  c = await caseOf(X);
  check('manager cleared the escalation', !c.escalated);
  check('history has the escalation line', c.history.some(h => /escalated the case to the manager: Customer threatens/.test(h.text)));
  check('history has the handled line', c.history.some(h => /marked the escalation as handled/.test(h.text)));
  check('owner still Priya after the manager acted', c.owner === 'priya', c.owner);
  check('no page errors', !A.errs.length && !B.errs.length, [...A.errs, ...B.errs].join(' | '));
  await B.click('[data-a="tab"][data-t="insights"]'); await B.waitForTimeout(800);
  await B.screenshot({ path: path.join(OUT, 'insights.png') });
  // Driver app: a recorded sample note goes through the real speech and cause models.
  const D = await user('priya');
  await D.click('[data-a="tab"][data-t="driver"]');
  await D.click('[data-a="dstop"][data-o="RW-48655"]');
  await D.click('[data-a="dtype"][data-t="failed_delivery"]');
  await D.selectOption('[data-a="dsample"]', 'v01');
  await D.waitForSelector('.heard', { timeout: 90000 }); await sleep(400);
  check('driver voice note written down and cause filed', /gate code missing/i.test(await D.locator('#driverView').innerText()));
  await sleep(3800); await D.locator('.phone').screenshot({ path: path.join(OUT, 'driver-voice.png') });
} catch (e) { check('ran without error', false, e.message.split('\n')[0]); }
await browser.close(); server.kill();
const text = `Escalate to manager · ${new Date().toISOString()}\n${log.join('\n')}\n\nResult: ${ok}/${n} ${ok === n ? 'PASS' : 'FAIL'}\n`;
fs.writeFileSync(path.join(OUT, 'results.txt'), text); console.log(text);
