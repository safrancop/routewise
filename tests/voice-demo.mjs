// Drives the real desk in Chromium, before and after, and saves the screenshots used in the deck.
// Needs server.mjs running. Usage: CHROME=<chrome.exe> node tests/voice-demo.mjs
// The "after" mic test feeds Chrome a WAV as a fake microphone, so it goes through the real record path.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(DIR, 'results'); fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:4799';
const log = [];
const check = (name, ok, extra = '') => { log.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' · ' + extra : ''}`); };

async function report(page, url, shot, voice) {
  await page.goto(url);
  await page.click('[data-a="tab"][data-t="driver"]');
  await page.click('[data-a="dstop"][data-o="RW-48655"]');
  await page.click('[data-a="dtype"][data-t="failed_delivery"]');
  if (voice) await voice(page);
  await page.locator('#driverView').screenshot({ path: path.join(OUT, `${shot}-1-report.png`) });
  await page.locator('.phone').screenshot({ path: path.join(OUT, `${shot}-1-phone.png`) });
  await page.click('[data-a="dsend"]');
  await page.click('#driverBody [data-a="open"]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${shot}-2-case.png`) });
  return page.locator('body').innerText();
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${path.join(DIR, 'bakeoff', 'audio', 'v10.wav')}`],
});
const fresh = async () => (await browser.newContext({ viewport: { width: 1440, height: 1500 }, permissions: ['microphone'] })).newPage();

// Before: one tap, the cause is filled in from the type.
let page = await fresh();
let txt = await report(page, BASE + '/before', 'before');
check('before: case opened with the guessed cause', /Receiving dock closed/.test(txt));
await page.close();

// After, demo sample: the driver's recorded note "gate locked, no code".
page = await fresh();
txt = await report(page, BASE + '/', 'after-sample', async p => {
  await p.selectOption('[data-a="dsample"]', 'v01');
  await p.waitForSelector('.heard', { timeout: 60000 });
});
check('after (sample): note written down', /gate is locked/i.test(txt));
check('after (sample): cause from the voice note', /Cause from the voice note: Access restricted \/ gate code missing/.test(txt));
await page.close();

// After, live microphone: Chrome plays v10.wav ("the person who signs went home sick") into the mic.
page = await fresh();
txt = await report(page, BASE + '/', 'after-mic', async p => {
  await p.click('[data-a="dvoice"]');
  await p.waitForTimeout(6500);
  await p.click('[data-a="dvoice"]');
  await p.waitForSelector('.heard, .vcause.low', { timeout: 60000 });
});
const heard = (txt.match(/Voice note: "([^"]*)"/) || [])[1] || '';
check('after (mic): recorded and written down', /sign/i.test(heard), heard.slice(0, 90));
check('after (mic): cause chosen or flagged', /Cause from the voice note: (No one available to sign|.*Low confidence)/.test(txt), (txt.match(/Cause from the voice note: [^\n]*/) || [''])[0].slice(0, 160));

// A day of driver reports (12): what Jamal sees in Insights and on the queue, before and after.
async function day(url, shot) {
  const page = await fresh();
  await page.goto(url);
  await page.click('[data-a="menu"]');
  await page.click('[data-a="sim-day"]');
  await page.waitForSelector('.why ol', { timeout: 120000 });
  await page.waitForFunction(() => /reports (sent|read)/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 120000 });
  await page.locator('.why').screenshot({ path: path.join(OUT, `${shot}-6-why.png`) });
  const why = await page.locator('.why').innerText();
  await page.click('[data-a="tab"][data-t="queue"]');
  await page.fill('input[placeholder^="Search order"]', 'RW-487');
  await page.waitForTimeout(400);
  await page.locator('#qList').screenshot({ path: path.join(OUT, `${shot}-7-queue.png`) });
  await page.close();
  return why;
}
let why = await day(BASE + '/before', 'before');
check('before day: top cause is the guess', /Receiving dock closed \(7 of 12\)/.test(why), why.split('\n')[0]);
why = await day(BASE + '/', 'after');
check('after day: top cause is what drivers said', /Access restricted \/ gate code missing \(\d+ of 12\)/.test(why), why.split('\n')[0]);

await browser.close();
fs.writeFileSync(path.join(OUT, 'voice-demo.txt'), log.join('\n') + '\n');
console.log(log.join('\n'));
