// Renders print HTML to PDF + PNG preview. Usage: node tools-render.mjs <in.html> <out.pdf> <widthIn> <heightIn> [preview.png]
import { chromium } from 'playwright-core';
import path from 'node:path';
const [inp, out, w, h, png] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: Math.round(w * 96), height: Math.round(h * 96) } });
await page.goto('file:///' + path.resolve(inp).split(path.sep).join('/'));
await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(800);
const over = await page.evaluate(() => [...document.querySelectorAll('*')].filter(e => e.scrollHeight > e.clientHeight + 2 && getComputedStyle(e).overflow === 'hidden').map(e => (e.className || e.tagName) + ':' + (e.scrollHeight - e.clientHeight)).slice(0, 12));
if (over.length) console.log('OVERFLOW', over.join(' | '));
await page.pdf({ path: out, width: w + 'in', height: h + 'in', printBackground: true, preferCSSPageSize: false });
if (png) await page.screenshot({ path: png, fullPage: false });
await browser.close(); console.log('ok', out);
