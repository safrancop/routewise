// Simulated user tests (AI personas, disclosed). Five scripted personas use the real app in Chrome:
// the 4 tasks of the user-test guide, the real microphone path (Chrome plays a recorded note into the mic),
// and the app's own timers (/api/testlog). Think-time per persona is scripted, so the times show the flow
// works at a human-like pace; they are NOT measurements of real people.
// Usage: node tests/user-tests-sim.mjs   (starts its own server on a temp data folder, port 4813)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DIR, 'results', 'user-tests-sim'); fs.mkdirSync(OUT, { recursive: true });
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 4813, BASE = `http://localhost:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'snag-sim-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const NOTES = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(DIR, 'eval', 'notas.json'), 'utf8')).map(n => [n.id, n]));

// Each persona: who they are, how long they take to read a screen (ms), the note they say, and the slips they make.
const PERSONAS = [
  { id: 'SIM-1', name: 'Rosa Delgado', who: 'Warehouse supervisor, building-supply yard, 52, uses little software', read: 5200, note: 'v06', type: 'incorrect_address', stop: 1, slip: 'opens-wrong-case' },
  { id: 'SIM-2', name: 'Kevin Osei', who: 'Business student, part-time courier dispatcher, 24', read: 1800, note: 'v02', type: 'traffic_delay', stop: 2, slip: null },
  { id: 'SIM-3', name: 'Dana Whitcomb', who: 'Former dispatcher at an HVAC distributor, 38', read: 2600, note: 'v03', type: 'failed_delivery', stop: 0, slip: null },
  { id: 'SIM-4', name: 'Luis Paredes', who: 'Delivery driver, 11 years, Spanish first language, 45', read: 4100, note: 'v04', type: 'damaged_package', stop: 0, slip: 'wrong-type-first' },
  { id: 'SIM-5', name: 'Megan Albright', who: 'Customer-service rep, medical supply distributor, 31', read: 3300, note: 'v10', type: 'failed_delivery', stop: 1, slip: 'reads-every-chip' },
];

const server = spawn(process.execPath, ['server.mjs'], { cwd: DIR, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await sleep(250); }

const rows = [];
for (const p of PERSONAS) {
  const wav = path.join(DIR, 'samples', p.note + '.wav');
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  const r = { ...p, said: NOTES[p.note].text, wanted: NOTES[p.note].cause, steps: [] };
  try {
    await page.goto(`${BASE}/?tester=${p.id}`); await page.waitForSelector('#qList .row');
    await page.click('[data-a="menu"]'); await page.click('[data-a="reset"]'); await page.waitForTimeout(600);
    await page.selectOption('#who', 'jamal');

    // T1 find the most urgent case (timer starts in Insights, stops when a Critical case opens)
    await page.click('[data-a="tab"][data-t="insights"]'); await sleep(p.read);
    await page.click('[data-a="test-start"][data-k="find"]'); await sleep(p.read);
    if (p.slip === 'opens-wrong-case') { await page.click('#qList .row >> nth=3'); r.steps.push('T1: opened the 4th row first, went back to the top'); await sleep(p.read); }
    if (p.slip === 'reads-every-chip') { await sleep(p.read * 1.5); r.steps.push('T1: read every reason chip before choosing'); }
    await page.click('#qList .row >> nth=0'); await page.waitForSelector('#casePane .cid');
    r.topCase = (await page.textContent('#casePane .cid')).trim();
    await page.screenshot({ path: path.join(OUT, `${p.id}-t1-top-case.png`) });

    // T2 handle that case and resolve it
    await sleep(p.read);
    if (await page.$('#casePane [data-a="take"]')) { await page.click('#casePane [data-a="take"]'); r.steps.push('T2: took the case'); }
    else if (await page.$('#casePane select[data-a="assign"]')) { await page.selectOption('#casePane select[data-a="assign"]', 'jamal'); r.steps.push('T2: case had another owner, manager reassigned it to himself'); }
    await page.waitForSelector('#casePane [data-a="pick"]', { timeout: 10000 }); await sleep(p.read);
    await page.click('#casePane [data-a="pick"] >> nth=0'); await sleep(p.read);
    await page.click('#btnResolve'); await page.waitForTimeout(500);

    // T3 driver voice report through the real microphone path
    await page.click('[data-a="tab"][data-t="driver"]'); await sleep(p.read);
    await page.click(`[data-a="dstop"] >> nth=${p.stop}`); await sleep(p.read / 2);
    if (p.slip === 'wrong-type-first') { await page.click('[data-a="dtype"][data-t="traffic_delay"]'); await sleep(p.read / 2); r.steps.push('T3: tapped Traffic delay by mistake, then changed to the right button'); }
    await page.click(`[data-a="dtype"][data-t="${p.type}"]`); await sleep(p.read / 2);
    const wavSec = (fs.statSync(wav).size - 44) / (16000 * 2); // 16 kHz mono 16-bit
    await page.click('[data-a="dvoice"]'); await page.waitForTimeout(Math.round(wavSec * 1000) + 700); await page.click('[data-a="dvoice"]');
    await page.waitForSelector('.heard, .vcause.low', { timeout: 90000 });
    await page.locator('.phone').screenshot({ path: path.join(OUT, `${p.id}-t3-driver.png`) });
    const dtxt = await page.locator('.phone').innerText();
    r.heard = (dtxt.match(/["“]([^"”]{15,})["”]/) || [])[1] || '';
    r.aiCause = (dtxt.match(/Cause: ([^\n·]*)/) || [])[1]?.trim() || '';
    r.aiConf = (dtxt.match(/Cause: [^\n]*·\s*(\d+)%/) || [])[1] || '';
    r.flagged = /low confidence|confirm the cause/i.test(dtxt);
    r.aiRight = r.aiCause === r.wanted;
    await page.click('[data-a="dsend"]'); await page.waitForTimeout(500);

    // T4 name the top 3 recurring causes
    await page.click('[data-a="tab"][data-t="insights"]'); await sleep(p.read / 2);
    await page.click('[data-a="test-start"][data-k="causes"]'); await sleep(p.read * 2);
    r.top3 = (await page.$$eval('.why ol li', els => els.slice(0, 3).map(e => e.innerText.split('\n')[0].replace(/\d+$/, '').trim()))).join(' | ');
    await page.click('[data-a="test-stop"]'); await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `${p.id}-t4-insights.png`), fullPage: true });
    r.ok = true;
  } catch (e) { r.ok = false; r.error = e.message.split('\n')[0]; }
  rows.push(r);
  await browser.close();
  console.log(p.id, r.ok ? 'done' : 'ERROR ' + r.error);
}

const log = (await (await fetch(BASE + '/api/testlog')).json());
const entries = log.rows || [];
for (const r of rows) {
  const mine = entries.filter(e => e.tester === r.id);
  const t = k => mine.find(e => e.task === k)?.seconds ?? null;
  Object.assign(r, { tFind: t('find-urgent'), tHandle: t('handle-one-case'), tCauses: t('top-3-causes') });
}
server.kill('SIGTERM');
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ ranAt: new Date().toISOString(), rows, testlog: entries }, null, 2));
const md = ['| ID | Persona | T1 find urgent (s) | T2 handle one case (s) | T3 AI cause right? | T4 top 3 causes (s) | Slips |', '|---|---|---|---|---|---|---|',
  ...rows.map(r => `| ${r.id} | ${r.name} | ${r.tFind ?? 'n/a'} | ${r.tHandle ?? 'n/a'} | ${r.aiRight ? 'yes' : 'no'} (${r.aiCause || r.error || '?'}${r.aiConf ? ', ' + r.aiConf + '%' : ''}) | ${r.tCauses ?? 'n/a'} | ${r.steps.join('; ') || 'none'} |`)];
fs.writeFileSync(path.join(OUT, 'results.md'), md.join('\n') + '\n');
console.log(md.join('\n'));
