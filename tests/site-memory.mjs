// Site memory (prevent) and evidence pack (prove), on the real desk with two separate browsers.
// Usage:  node tests/site-memory.mjs   starts its own server on a temp data folder
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DIR, 'results', 'site-memory'); fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4813, BASE = `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-site-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = spawn(process.execPath, ['server.mjs'], { cwd: DIR, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await sleep(250); }

const log = [], all = [];
let checks = [];
const check = (name, ok, saw = '') => { checks.push(ok); log.push(`  ${ok ? 'ok  ' : 'MISS'} ${name}${saw ? '  [saw: ' + saw + ']' : ''}`); };
const test = async (id, title, fn) => {
  checks = []; log.push(`\n${id} ${title}`);
  try { await fn(); } catch (e) { check('ran without error', false, e.message.split('\n')[0]); }
  const n = checks.filter(Boolean).length, v = n === checks.length ? 'PASS' : n === 0 ? 'FAIL' : 'PARTIAL';
  log.push(`  => ${v} (${n}/${checks.length} checks)`); all.push([id, v]);
};
const state = async () => (await (await fetch(BASE + '/api/state')).json());

const browser = await chromium.launch({ executablePath: CHROME });
const errors = [];
const person = async who => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(BASE); await page.waitForSelector('#qList .row');
  await page.selectOption('#who', who); await page.waitForTimeout(300);
  return page;
};
const openCase = async (page, id) => {
  await page.evaluate(id => { V.tab = 'queue'; V.filter = 'all'; renderChrome(); openCase(id); }, id);
  await page.waitForSelector('#siteMem');
};
const tab = async (page, t) => { await page.click(`.tabs [data-t="${t}"]`); await page.waitForTimeout(250); };

// Fresh demo data.
const A = await person('marcus');
await A.click('[data-a="menu"]'); await A.click('[data-a="reset"]'); await A.waitForTimeout(500);

await test('S0', 'An older desk (no site memory) is migrated without losing cases', async () => {
  const s = await state();
  const keep = s.state.cases.filter(c => !['EX-1901', 'EX-1902'].includes(c.id));
  delete s.state.sites; s.state.cases = keep;
  await fetch(BASE + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reset: true, by: 'jamal', state: s.state }) });
  const P = await person('jamal'); await P.close();
  const after = (await state()).state;
  check('site memory added', !!after.sites && Object.keys(after.sites).length >= 5, Object.keys(after.sites || {}).join(', '));
  check('every old case kept', keep.every(c => after.cases.some(x => x.id === c.id)), `${keep.length} before`);
  check('the two earlier failures added once', after.cases.filter(c => ['EX-1901', 'EX-1902'].includes(c.id)).length === 2, `${after.cases.length} cases now`);
  await A.reload(); await A.waitForSelector('#qList .row');
});

await test('S1', 'Insights shows repeat failures and which sites have a fix on file', async () => {
  await tab(A, 'insights');
  const t = await A.textContent('#repeatFails');
  check('Old Colony Paper listed with no fix', /Old Colony Paper\s*2.*No fix yet/s.test(t), t.slice(0, 160).replace(/\s+/g, ' '));
  check('Harbor Dental Supply listed with a fix', /Harbor Dental Supply\s*2.*Yes/s.test(t));
  check('summary says 1 of 2 have a fix', /1 of 2 have a fix/.test(t));
  await A.$eval('#repeatFails', el => el.scrollIntoView({ block: 'start' })); await A.evaluate(() => document.querySelector('.ins').scrollBy(0, -20));
  await A.screenshot({ path: path.join(OUT, 'insights-repeat.png') });
});

const FIX = 'Gate code 4471. If the gate is closed, call Ben Carvalho at the front office.';
await test('S2', 'The owner saves a fix on a repeat failure (Old Colony Paper, EX-2052)', async () => {
  await openCase(A, 'EX-2052');
  const t = await A.textContent('#siteMem');
  check('panel names the site', t.includes('Site memory · Old Colony Paper'));
  check('earlier failure EX-1901 is listed', t.includes('EX-1901'));
  check('repeat-failure warning with no fix on file', /Repeat failure/.test(t) && /no fix is on file/.test(t));
  await A.fill('#siteIn', FIX); await A.click('[data-a="site-save"]'); await A.waitForTimeout(400);
  const t2 = await A.textContent('#siteMem');
  check('fix shows in the panel', t2.includes(FIX));
  check('warning is gone', !/Repeat failure/.test(t2));
  check('history says "Saved a fix to site memory"', (await A.textContent('#casePane .hist-list')).includes('Saved a fix to site memory'));
  check('toast confirms', (await A.textContent('#toast')).includes('next truck to Old Colony Paper'));
  const srv = (await state()).state.sites['Old Colony Paper'];
  check('saved on the server', !!srv && srv.notes.some(n => n.text === FIX && n.fromCase === 'EX-2052' && n.by === 'marcus'));
  await A.$eval('#siteMem', el => el.scrollIntoView({ block: 'start' })); await A.evaluate(() => document.querySelector('#casePane').scrollBy(0, -90));
  await A.screenshot({ path: path.join(OUT, 'case-panel.png') });
});

const B = await person('priya');
await test('S3', 'A second dispatcher on another browser sees the fix; the owner lock holds', async () => {
  await openCase(B, 'EX-2052');
  const t = await B.textContent('#siteMem');
  check('Priya sees the saved fix', t.includes(FIX));
  check('Priya (not the owner) cannot save on Marcus\'s case', !(await B.$('#siteIn')), 'no input shown');
});

const DRV = 'Ring the bell at door 2 if the dock door is down.';
await test('S4', 'A fix saved by the manager reaches the driver app for the next stop', async () => {
  const J = await person('jamal');
  await openCase(J, 'EX-2041');
  await J.fill('#siteIn', DRV); await J.click('[data-a="site-save"]'); await J.waitForTimeout(400);
  check('manager saved a fix on Harbor Dental Supply', (await J.textContent('#siteMem')).includes(DRV));
  await J.close();
  await B.reload(); await B.waitForSelector('#qList .row');
  await tab(B, 'driver');
  const g = await B.textContent('#byGo');
  check('driver sees "Before you go" for stop 1', g.includes('Before you go · Harbor Dental Supply'));
  check('with the fix just saved', g.includes(DRV));
  check('stops with notes are marked', (await B.$$eval('.stop .snote', e => e.length)) >= 3);
  await B.screenshot({ path: path.join(OUT, 'driver-before-you-go.png') });
});

await test('S5', 'Evidence pack: driver note, timestamps, cause, actions, in one copy', async () => {
  await tab(A, 'queue'); await openCase(A, 'EX-2052');
  await A.click('[data-a="evidence"]'); await A.waitForSelector('#evi:not([hidden])');
  const t = await A.textContent('#eviText');
  check('header', (await A.textContent('#eviH')).includes('Evidence pack · for bill-back or dispute'));
  check('order, customer, value', t.includes('RW-47921') && t.includes('Old Colony Paper') && t.includes('$1,500'));
  check('driver note in the timeline', t.includes('Second attempt. Gate is locked and the code is not on the order.'));
  check('time-stamped to the second', /\d{1,2}:\d{2}:\d{2}\s?(AM|PM) · Driver message/.test(t));
  check('cause filed', /CAUSE FILED\nAccess restricted \/ gate code missing/.test(t));
  check('earlier failure at the site', t.includes('EX-1901'));
  check('owner and the site-memory action', t.includes('Owner: Marcus Bell') && t.includes('Saved a fix to site memory'));
  check('customer updates section', t.includes('CUSTOMER UPDATES SENT'));
  await A.screenshot({ path: path.join(OUT, 'evidence-pack.png') });
  await A.keyboard.press('Escape');
  check('Escape closes it', await A.$eval('#evi', el => el.hidden));
});

await test('S6', 'Insights now counts both repeat-failure sites as fixed', async () => {
  await tab(A, 'insights');
  check('summary says 2 of 2', /2 of 2 have a fix/.test(await A.textContent('#repeatFails')));
});
check('no page errors', errors.length === 0, errors.join(' | '));

await browser.close(); server.kill('SIGTERM');
const pass = all.filter(([, v]) => v === 'PASS').length;
const out = `Site memory and evidence pack · ${new Date().toISOString()} · ${BASE} (temp data)\n${log.join('\n')}\n\n${pass} of ${all.length} PASS${errors.length ? ' · page errors: ' + errors.join(' | ') : ''}\n`;
fs.writeFileSync(path.join(OUT, 'results.txt'), out);
console.log(out);
process.exit(pass === all.length && !errors.length ? 0 : 1);
