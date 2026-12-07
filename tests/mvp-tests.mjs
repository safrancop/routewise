// The four MVP Success Metrics from Problem Statement #4, run as acceptance tests on the real desk.
// Needs server.mjs running (iniciar.bat). Usage: node tests/mvp-tests.mjs
// The desk is shared on the server, so tests 1, 2 and 4 start with Demo tools -> Reset demo data (test 3 continues test 2).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DIR, 'results', 'mvp-tests'); fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.BASE || 'http://localhost:4799';
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const log = [];
let checks = [];
const check = (name, ok, saw = '') => { checks.push(ok); log.push(`  ${ok ? 'ok  ' : 'MISS'} ${name}${saw ? '  [saw: ' + saw + ']' : ''}`); };
const test = async (id, title, input, expect, fn) => {
  checks = [];
  log.push(`\n${id} ${title}\n  Input:  ${input}\n  Expect: ${expect}`);
  try { await fn(); } catch (e) { check('ran without error', false, e.message.split('\n')[0]); }
  const n = checks.filter(Boolean).length;
  const verdict = n === checks.length ? 'PASS' : n === 0 ? 'FAIL' : 'PARTIAL';
  log.push(`  => ${verdict} (${n}/${checks.length} checks)`);
  return verdict;
};

const browser = await chromium.launch({ executablePath: CHROME });
const fresh = async () => (await browser.newContext({ viewport: { width: 1440, height: 1100 } })).newPage();
const menu = async (page, action) => { await page.click('[data-a="menu"]'); await page.click(`[data-a="${action}"]`); };
const resetDesk = async page => { await page.waitForSelector('#qList .row'); await menu(page, 'reset'); await page.waitForTimeout(400); };
const results = {};

// TEST 1 · "Dispatcher can identify the most urgent cases within 1 minute"
results.T1 = await test('TEST 1', 'Most urgent case in under 1 minute',
  'Demo data (open exceptions, mixed due times and customers). Jamal opens the Queue.',
  'Queue sorted by priority score, highest first; top case opens in 1 click; its reasons add up to its score and a next step is shown; under 60 s.',
  async () => {
    const page = await fresh();
    { const p0 = await fresh(); await p0.goto(BASE); await resetDesk(p0); await p0.close(); }
    const t0 = Date.now();
    await page.goto(BASE);
    await page.waitForSelector('#qList .row');
    const scores = await page.$$eval('#qList .row .rscore', els => els.map(e => +e.textContent));
    const sorted = scores.every((s, i) => i === 0 || scores[i - 1] >= s);
    check('queue is sorted highest score first', sorted, scores.slice(0, 6).join(', ') + '…');
    const topCust = await page.textContent('#qList .row .rcust');
    const startWith = await page.textContent('#casePane');
    check('"Start with" names the top case', startWith.includes('Start with') && startWith.includes(topCust), topCust);
    const chips = await page.$$eval('#qList .row:first-of-type .chip', els => els.length);
    check('top row shows why (reason chips)', chips > 0, `${chips} chips`);
    await page.click('#qList .row >> nth=0');
    await page.waitForSelector('#casePane table.why');
    const sec = (Date.now() - t0) / 1000;
    const why = await page.$$eval('#casePane table.why tbody td:last-child', els => els.map(e => +e.textContent.replace('+', '')));
    const total = +(await page.textContent('#casePane table.why tfoot td:last-child'));
    check('reasons add up to the priority score', why.reduce((a, b) => a + b, 0) === total, `${why.join('+')} = ${total}`);
    check('next step is shown', /Next step/.test(await page.textContent('#casePane')));
    check('found and opened in under 60 s (1 click)', sec < 60, `${sec.toFixed(1)} s`);
    await page.screenshot({ path: path.join(OUT, 'test1-top-case.png') });
    await page.close();
  });

// TEST 2 · "Each exception has a visible owner, status, and resolution history"
let caseId = '';
const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
results.T2 = await test('TEST 2', 'Owner, status and history persist',
  'Driver taps Failed delivery on RW-48655 and sends. Jamal assigns it to Priya Nair. Priya adds the note "Called receiving: gate code 4471, reattempt after 2 PM". Page is refreshed.',
  'Case shows owner Priya Nair, a status, and history with the report, the assignment and the note, still there after refresh. After "Assign all unowned", every open case shows an owner.',
  async () => {
    const page = await ctx2.newPage();
    await page.goto(BASE);
    await resetDesk(page);
    await page.click('[data-a="tab"][data-t="driver"]');
    await page.click('[data-a="dstop"][data-o="RW-48655"]');
    await page.click('[data-a="dtype"][data-t="failed_delivery"]');
    await page.click('[data-a="dsend"]');
    await page.click('#driverBody [data-a="open"]');
    await page.waitForSelector('#casePane .cid');
    caseId = (await page.textContent('#casePane .cid')).trim();
    await page.selectOption('#casePane select[data-a="assign"]', 'priya');
    await page.selectOption('#who', 'priya');
    await page.click('[data-a="tab"][data-t="queue"]');
    await page.click(`#qList [data-id="${caseId}"]`);
    await page.fill('#noteIn', 'Called receiving: gate code 4471, reattempt after 2 PM');
    await page.click('[data-a="note"]');
    await page.reload();
    await page.click(`#qList [data-id="${caseId}"]`);
    await page.waitForSelector('#casePane .cid');
    const pane = await page.textContent('#casePane');
    const hist = await page.textContent('#casePane .hist-list');
    check('owner visible: Priya Nair', /Priya Nair/.test(await page.textContent('#casePane .chead')), caseId);
    const st = await page.textContent('#casePane .chead .st');
    check('status visible', st.trim().length > 0, st.trim());
    check('history has the driver report', /driver|Driver app|reported/i.test(hist));
    check('history has the assignment', /Priya/.test(hist));
    check('history has the note, after refresh', hist.includes('gate code 4471'));
    await page.screenshot({ path: path.join(OUT, 'test2-case-history.png'), fullPage: true });
    await page.selectOption('#who', 'jamal');
    await menu(page, 'assign-all');
    await page.waitForTimeout(300);
    const rows = await page.$$eval('#qList .row', els => els.map(r => !!r.querySelector('.own')));
    check('every open case shows an owner', rows.length > 0 && rows.every(Boolean), `${rows.filter(Boolean).length} of ${rows.length}`);
    await page.close();
  });

// TEST 3 · "Customer updates are consistent with the underlying case data"
results.T3 = await test('TEST 3', 'Customer update matches the case',
  `Same case (${caseId || 'from TEST 2'}), Priya picks the suggested action, then switches to another action, and sends "update and wait".`,
  'Draft names the customer contact, order RW-48655 and the case number; it rewrites itself when the action changes; the sent update is in the history with the same action and the queue shows no "update out of date" flag. Insights: consistent updates = 100%.',
  async () => {
    const page = await ctx2.newPage();
    await page.goto(BASE);
    await page.selectOption('#who', 'priya');
    await page.click(`#qList [data-id="${caseId}"]`);
    await page.waitForSelector('#preview');
    const contact = (await page.textContent('#casePane dl.ship dd:nth-of-type(2)')).trim().split(' ')[0];
    const d1 = await page.textContent('#preview');
    check('draft has the contact, order and case number', d1.includes(`Hi ${contact}`) && d1.includes('RW-48655') && d1.includes(caseId), d1.split('\n')[0]);
    const opts = page.locator('#casePane [data-a="pick"]');
    const second = opts.nth(1);
    const label = (await second.locator('b').textContent()).trim();
    await second.click();
    const d2 = await page.textContent('#preview');
    check('draft rewrites itself when the action changes', d2 !== d1, label);
    await page.click('#btnWait');
    await page.waitForTimeout(300);
    await page.click(`#qList [data-id="${caseId}"]`);
    const hist = await page.textContent('#casePane .hist-list');
    check('history records the update with the same action', hist.includes(`Sent customer update by Email (simulated): ${label}`), label);
    const flag = await page.$$eval(`#qList [data-id="${caseId}"] .flag`, els => els.map(e => e.textContent).join(' '));
    check('no "Customer update out of date" flag', !/out of date/.test(flag));
    await page.click('[data-a="tab"][data-t="insights"]');
    const row = await page.$$eval('table.kpi tbody tr', trs => {
      const r = trs.find(tr => tr.cells[0].textContent.startsWith('Consistent customer updates'));
      return r ? `${r.cells[2].textContent} · ${r.cells[3].textContent} · ${r.cells[0].querySelector('div').textContent}` : '';
    });
    check('Insights: consistent customer updates = 100%', row.startsWith('100%'), row || 'row not found');
    await page.screenshot({ path: path.join(OUT, 'test3-insights.png'), fullPage: true });
    await page.close();
  });

// TEST 4 · "Managers can identify recurring exception causes from the dashboard"
results.T4 = await test('TEST 4', 'Recurring causes on the dashboard',
  'Demo tools → Simulate a day of driver reports (12 driver-app reports with voice notes, cause read by the Hugging Face models). Jamal opens Insights.',
  'Panel "Why deliveries failed today" names the top cause with a count out of 12; the 30-day view lists the top 3 recurring causes with count, % and the most affected carrier.',
  async () => {
    const page = await fresh();
    await page.goto(BASE);
    await resetDesk(page);
    await page.waitForFunction(() => /Hugging Face/.test(document.body.innerText), null, { timeout: 90000 }).catch(() => {});
    await menu(page, 'sim-day');
    await page.waitForFunction(() => /\(\d+ of 12\)/.test(document.body.innerText), null, { timeout: 180000 });
    await page.click('[data-a="tab"][data-t="insights"]');
    const head = (await page.textContent('.why .head')).trim();
    check('top cause named with a count out of 12', /Why deliveries failed today: .+ \(\d+ of 12\)/.test(head), head);
    check('top cause is the gate code', /gate code/i.test(head), head.replace('Why deliveries failed today: ', ''));
    const causes = await page.$$eval('#insBody li.cause', els => els.map(e => e.innerText.replace(/\s+/g, ' ')));
    check('top 3 recurring causes listed', causes.length === 3, causes.map(c => c.slice(2, 40)).join(' | '));
    check('each shows count, % and carrier', causes.length > 0 && causes.every(c => /\d+ exceptions, \d+%/.test(c) && /Most affected carrier/.test(c)));
    await page.screenshot({ path: path.join(OUT, 'test4-dashboard.png'), fullPage: true });
    await page.close();
  });

await browser.close();
const summary = Object.entries(results).map(([k, v]) => `${k} ${v}`).join(' · ');
const text = `RouteWise Exception Desk · MVP Success Metric tests (Problem Statement #4)\nRun ${new Date().toISOString()}\n${log.join('\n')}\n\nSUMMARY: ${summary}\n`;
fs.writeFileSync(path.join(OUT, 'run.txt'), text);
console.log(text);
