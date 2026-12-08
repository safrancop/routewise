// Records the partner demo video: the real app, driven in Chrome, with captions on screen.
// Usage: node tools-demo-video.mjs <outDir>   -> <outDir>/Snagline-Demo.webm (convert to mp4 with ffmpeg)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process'; import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const DIR = ROOT;
const PORT = 4815, BASE = `http://localhost:${PORT}`, sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn(process.execPath, ['server.mjs'], { cwd: DIR, env: { ...process.env, PORT: String(PORT), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'snag-vid-')) }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch {} await sleep(250); }

const W = 1280, H = 800;
const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${DIR}/samples/v10.wav`] });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, permissions: ['microphone'], recordVideo: { dir: OUT, size: { width: W, height: H } } });
await ctx.addInitScript(() => {
  window.__cap = (t, card) => {
    let el = document.getElementById('__cap');
    if (!el) { el = document.createElement('div'); el.id = '__cap'; document.documentElement.appendChild(el); }
    el.style.cssText = card
      ? 'position:fixed;inset:0;z-index:99999;background:#0D5C46;color:#fff;display:flex;flex-direction:column;justify-content:center;padding:0 110px;font:600 30px/1.35 "Public Sans",Arial,sans-serif'
      : 'position:fixed;left:50%;transform:translateX(-50%);bottom:22px;z-index:99999;max-width:1080px;background:rgba(29,43,54,.94);color:#fff;padding:14px 26px;border-radius:12px;font:600 23px/1.38 "Public Sans",Arial,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);pointer-events:none';
    el.innerHTML = t; el.hidden = !t;
  };
});
const page = await ctx.newPage();
const SLOW = 1.32; // reading pace: the brief asks for a 5 to 7 minute video
const cap = async (t, ms, card = false) => { await page.evaluate(([t, c]) => window.__cap(t, c), [t, card]); await sleep(Math.round(ms * SLOW)); };
const card = (t, ms) => cap(t, ms, true);
const hl = async sel => { await page.evaluate(s => { const e = document.querySelector(s); if (e) { e.style.outline = '4px solid #D9531E'; e.style.outlineOffset = '3px'; setTimeout(() => { e.style.outline = ''; }, 3500); } }, sel); };

await page.goto(BASE); await page.waitForSelector('#qList .row');
await page.click('[data-a="menu"]'); await page.click('[data-a="reset"]'); await sleep(500);
await page.selectOption('#who', 'jamal');

// 1. Title
await card('<div style="font:800 96px/1 Barlow Semi Condensed,Arial Narrow,sans-serif">Snagline Desk</div><div style="font:600 40px/1.2 Barlow Semi Condensed,Arial Narrow,sans-serif;margin:18px 0 40px;color:#DDEFE8">Every failed delivery gets an owner, a reason and a fix.</div><div style="font-size:24px;color:#CFE3DB">Product demo, about 5 minutes. The real app, running on our laptop.<br>Demo data: "RouteWise Distribution", the fictional client from our course problem statement.</div>', 9000);
await card('<div style="font:700 50px/1.15 Barlow Semi Condensed,Arial Narrow,sans-serif;margin-bottom:26px">The problem</div>When a delivery fails, a regional distributor finds out late, rebuilds the story from texts, carrier portals and spreadsheets, and two people often work the same case.<br><br>At the end of the month the manager can count failures, but cannot say why they keep happening.', 12000);

// 2. The queue
await cap('', 300);
await cap('This is the dispatcher\'s desk. Every open exception is one case, ranked by priority. Highest first.', 6500);
await hl('#qList .row'); await cap('Each row shows <b>why</b> it ranks there: overdue by 50 minutes (+40), a contract customer (+20), a failed attempt (+15).', 8000);
await hl('#casePane'); await cap('The desk also says where to start, so nobody has to scan the whole list.', 6000);

// 3. Open the top case
await page.click('#qList .row >> nth=0'); await page.waitForSelector('#casePane .cid');
await cap('One click opens the case. "What happened" pulls the driver message, the GPS export and the customer-service ticket into one view.', 9000);
await page.evaluate(() => { const t = document.querySelector('#casePane table.why'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
await cap('"Why it ranks here": the score is a sum of reasons anyone can check. 40 + 20 + 15 + 10 + 5 + 10 + 6 = 106.', 9000);
await page.evaluate(() => { document.querySelector('#casePane').scrollTop = 0; });
await cap('Nobody owns this case yet. Only the owner can act, so two people never work the same exception.', 7000);

// 4. Take it and send the customer update
await page.click('#casePane [data-a="take"]'); await sleep(600);
await cap('Jamal takes it. Now the desk suggests next steps for this kind of failure.', 6500);
await page.waitForSelector('#casePane [data-a="pick"]');
await page.evaluate(() => { const p = document.querySelector('#preview'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
await cap('The customer update is written from the case: the contact\'s name, the order, the case number and the action.', 8000);
await page.click('#casePane [data-a="pick"] >> nth=1'); await sleep(400);
await cap('Pick a different action and the message rewrites itself, so the customer never hears a story that does not match the case.', 8500);
await page.click('#casePane [data-a="pick"] >> nth=0'); await sleep(400);
await hl('#btnResolve'); await cap('A person always approves. Send the update and resolve. (Sending is simulated in the demo.)', 6500);
await page.click('#btnResolve'); await sleep(1200);
await cap('Resolved, with the full history saved on the case.', 4500);

// 5. Driver app with the microphone
await page.click('[data-a="tab"][data-t="driver"]'); await sleep(600);
await cap('Now the driver\'s side. Carlos is at a clinic and the delivery fails. This is his phone view.', 7000);
await page.click('[data-a="dstop"] >> nth=1'); await sleep(900);
await page.click('[data-a="dtype"][data-t="failed_delivery"]'); await sleep(900);
await cap('One tap for what went wrong. Then he says what happened. No typing at the gate.', 6000);
const wavSec = (fs.statSync(`${DIR}/samples/v10.wav`).size - 44) / 32000;
await page.click('[data-a="dvoice"]');
await cap('Recording... (the demo plays a recorded driver note into the microphone)', Math.round(wavSec * 1000) + 700);
await page.click('[data-a="dvoice"]');
await page.waitForSelector('.heard, .vcause.low', { timeout: 90000 });
await page.evaluate(() => document.querySelectorAll('.phone, .phone *').forEach(e => { if (e.scrollHeight > e.clientHeight + 4) e.scrollTop = e.scrollHeight; }));
await cap('Speech to text runs on our own server (Moonshine). A second model picks the cause: "No one available to sign".', 9000);
await cap('If the model is not sure, it says so and a dispatcher confirms. The tap alone would have guessed the cause wrong.', 8000);
await page.click('[data-a="dsend"]'); await sleep(900);
await cap('Sent. The driver is told who owns the case and will call back.', 5500);
await page.click('#driverBody [data-a="open"]'); await sleep(900);
await cap('On the desk it is already a case, with the driver\'s own words and the cause in its history.', 8000);

// 6. AI inbox
await page.click('[data-a="tab"][data-t="inbox"]'); await sleep(900);
await cap('The AI inbox: texts, portal alerts and tickets that came in. The AI reads each one and proposes the case. A person confirms.', 9000);
const conf = await page.$('[data-a="confirm"]:not([disabled])');
if (conf) { await hl('[data-a="confirm"]:not([disabled])'); await sleep(1500); await conf.click(); await sleep(1000); await cap('Confirmed: one more case in the queue, nothing typed twice.', 5500); }

// 7. Insights
await page.click('[data-a="tab"][data-t="insights"]'); await sleep(900);
await cap('Insights is for the manager. Let\'s run a simulated day: 12 driver voice notes go through the same AI.', 6500);
await page.click('[data-a="menu"]'); await page.click('[data-a="sim-day"]');
await cap('Reading 12 voice notes...', 2500);
await page.waitForSelector('.why ol', { timeout: 180000 });
await page.waitForFunction(() => /reports (sent|read)/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 180000 });
await page.evaluate(() => document.querySelector('.why')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
await cap('"Why deliveries failed today", in the drivers\' own words. The top cause is a missing gate code, 4 of 12.', 9500);
await cap('Before the AI, the cause was guessed from the tap and this panel said "dock closed". The manager would have fixed the wrong thing.', 9500);

// 8. Several dispatchers
await page.click('[data-a="tab"][data-t="queue"]'); await sleep(700);
await page.selectOption('#who', 'marcus'); await sleep(700);
const theirs = await page.evaluate(() => (S.cases.find(c => c.owner === 'priya' && c.status !== 'resolved') || {}).id);
if (theirs) { await page.click(`#qList .row[data-id="${theirs}"]`); await sleep(900); }
await cap('Several dispatchers share one desk. Marcus opens a case Priya owns: he can see it, but it is locked. He can only ask for a hand-off.', 9500);
await cap('The server enforces the lock too, not just the screen. We tested it with two separate browsers: 4 of 4 multi-user tests pass.', 8500);
if (theirs && await page.$('#casePane [data-a="request"]')) {
  await hl('#casePane [data-a="request"]'); await sleep(1200);
  await page.click('#casePane [data-a="request"]'); await sleep(900);
  await cap('Marcus asks Priya to hand it off. Nothing changes until the owner says yes.', 7000);
  await page.selectOption('#who', 'priya'); await sleep(900);
  await page.click(`#qList .row[data-id="${theirs}"]`); await sleep(900);
  await cap('Priya sees the request on her case: hand it over, or keep it.', 7000);
  if (await page.$('#casePane [data-a="hand-yes"]')) { await hl('#casePane [data-a="hand-yes"]'); await sleep(1200); await page.click('#casePane [data-a="hand-yes"]'); await sleep(900);
    await cap('Handed over. Marcus owns it now, and the history records who did what and when.', 7500); }
}

// 9. Close
await card('<div style="font:700 50px/1.15 Barlow Semi Condensed,Arial Narrow,sans-serif;margin-bottom:26px">What we showed</div>21 of 22 driver reports filed under the right cause (5 of 22 when guessed)<br>25 of 30 on sentences the model had never seen<br>4 of 4 MVP tests and 4 of 4 multi-user tests pass in Chrome<br><br><span style="color:#CFE3DB;font-size:24px">Most test voices were synthetic. Real driver notes are the first job of a pilot.</span>', 11000);
await card('<div style="font:800 80px/1 Barlow Semi Condensed,Arial Narrow,sans-serif">Snagline</div><div style="font:600 34px/1.3 Barlow Semi Condensed,Arial Narrow,sans-serif;margin:18px 0 30px;color:#DDEFE8">Looking for one pilot distributor: $500 for 30 days.</div><div style="font-size:24px;color:#CFE3DB">Samuel Franco · Nicolas Alvarez · Valentina Lopez · Bentley University<br>Code, setup and tests: github.com/safrancop/routewise</div>', 8000);

const vid = page.video();
await ctx.close(); await browser.close(); srv.kill('SIGTERM');
const p = await vid.path(); fs.renameSync(p, path.join(OUT, 'Snagline-Demo.webm'));
console.log('video ok');
