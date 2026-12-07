// Multi-user tests: two dispatchers on two separate browsers (separate storage, like two computers) share one desk.
// Usage:  node tests/multiuser.mjs                 starts its own server on a temp data folder (includes the restart test)
//         BASE=https://... node tests/multiuser.mjs  runs against a deployed desk (no restart test)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DIR, 'results', 'multiuser'); fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const REMOTE = !!process.env.BASE;
const PORT = 4811;
const BASE = process.env.BASE || `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-data-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let server = null;
async function startServer() {
  server = spawn(process.execPath, ['server.mjs'], { cwd: DIR, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/health')).ok) return; } catch {} await sleep(250); }
  throw new Error('server did not start');
}
async function stopServer() { server.kill('SIGTERM'); await new Promise(r => server.once('exit', r)); }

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
const caseOf = async id => (await state()).state.cases.find(c => c.id === id);

if (!REMOTE) await startServer();
const browser = await chromium.launch({ executablePath: CHROME });
const dispatcher = async who => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(BASE); await page.waitForSelector('#qList .row');
  await page.selectOption('#who', who); await page.waitForTimeout(300);
  return page;
};
const open = async (page, id) => { await page.click(`#qList .row[data-id="${id}"]`); await page.waitForSelector('#casePane .sec'); };

// Fresh demo data, then two unowned cases to fight over.
const A = await dispatcher('priya');
await A.click('[data-a="menu"]'); await A.click('[data-a="reset"]'); await A.waitForTimeout(500);
const B = await dispatcher('marcus');
let free = await A.evaluate(() => S.cases.filter(c => c.status !== 'resolved' && !c.owner).map(c => c.id));
if (free.length < 2) {
  // The demo data assigns most cases; release two as the manager so there is something to take.
  const s = await state(), ids = s.state.cases.filter(c => c.status !== 'resolved' && c.owner).slice(0, 2).map(c => c.id);
  s.state.cases.forEach(c => { if (ids.includes(c.id)) { c.owner = null; c.version++; } });
  await fetch(BASE + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseRev: s.rev, by: 'jamal', state: s.state }) });
  await A.reload(); await B.reload(); await A.waitForSelector('#qList .row'); await B.waitForSelector('#qList .row');
  free = ids;
}
const [X, Y] = free;
log.push(`Server: ${BASE}${REMOTE ? '' : ' (local, temp data folder)'} · Dispatcher A = Priya (browser 1) · Dispatcher B = Marcus (browser 2) · cases ${X}, ${Y}`);

await test('M1', 'A takes a case; B, on another browser, sees it locked without reloading', async () => {
  await open(A, X); await open(B, X);
  check('B sees "Take this case" before A acts', await B.isVisible('[data-a="take"]'));
  await A.click('[data-a="take"]'); await A.waitForTimeout(400);
  check('server records Priya as owner', (await caseOf(X)).owner === 'priya', (await caseOf(X)).owner);
  await B.waitForTimeout(3500);
  const pane = await B.textContent('#casePane');
  check('B no longer sees a Take button (within 3.5 s, no reload)', !(await B.isVisible('[data-a="take"]')));
  check('B sees Priya as the owner', pane.includes('Priya'));
  await B.screenshot({ path: path.join(OUT, 'm1-b-sees-locked.png') });
});

await test('M2', 'A and B press "Take" on the same case at the same moment', async () => {
  await open(A, Y); await open(B, Y);
  await Promise.all([A.click('[data-a="take"]'), B.click('[data-a="take"]')]);
  await sleep(3500);
  const c = await caseOf(Y), takes = c.history.filter(h => /took the case/.test(h.text));
  check('exactly one owner on the server', c.owner === 'priya' || c.owner === 'marcus', c.owner);
  check('history shows exactly one "took the case"', takes.length === 1, takes.map(t => t.text).join(' | '));
  const seenA = await A.textContent('#casePane'), seenB = await B.textContent('#casePane'), name = c.owner === 'priya' ? 'Priya' : 'Marcus';
  check('both browsers show the same owner', seenA.includes(name) && seenB.includes(name), name);
  await A.screenshot({ path: path.join(OUT, 'm2-a.png') }); await B.screenshot({ path: path.join(OUT, 'm2-b.png') });
});

await test('M3', 'The server itself refuses to move a case away from its owner', async () => {
  const s = await state(), c = s.state.cases.find(x => x.id === X);
  c.owner = 'marcus';
  const r = await fetch(BASE + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseRev: s.rev, by: 'marcus', state: s.state }) });
  check('PUT by Marcus that steals Priya\'s case is refused (403)', r.status === 403, String(r.status));
  check('Priya is still the owner', (await caseOf(X)).owner === 'priya');
  const stale = await fetch(BASE + '/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseRev: s.rev - 1, by: 'priya', state: s.state }) });
  check('a save based on an old copy is refused (409)', stale.status === 409, String(stale.status));
});

await test('M4', 'Owner and history survive a reload' + (REMOTE ? '' : ' and a server restart'), async () => {
  await B.reload(); await B.waitForSelector('#qList .row'); await open(B, X);
  check('after reload B still sees Priya on the case', (await B.textContent('#casePane')).includes('Priya'));
  if (!REMOTE) {
    await sleep(1500); await stopServer(); await startServer();
    const c = await caseOf(X);
    check('after a server restart the owner is still Priya', c && c.owner === 'priya', c && c.owner);
    check('after a server restart the history is still there', c && c.history.some(h => /took the case/.test(h.text)));
  }
});

await browser.close();
if (server) await stopServer();
const summary = all.map(([id, v]) => `${id} ${v}`).join(' · ');
const text = `RouteWise multi-user tests · ${new Date().toISOString()}\n${log.join('\n')}\n\nSummary: ${summary}\n`;
fs.writeFileSync(path.join(OUT, REMOTE ? 'multiuser-deployed.txt' : 'multiuser-local.txt'), text);
console.log(text);
