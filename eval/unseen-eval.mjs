// Cause model on 30 driver messages written AFTER the cause descriptions were fixed (none of them was used to tune
// ai.mjs). Two per cause, written in different words from the bake-off notes: slang, typos, no keywords like "gate code".
// Text only: this checks the cause model, not speech-to-text. Usage: node eval/unseen-eval.mjs
import fs from 'node:fs';
import { classify } from '../ai.mjs';
const CAUSES_OF = {
  incorrect_address: ['Address typo at order entry', 'Customer moved / old address', 'Suite/dock number missing'],
  missed_pickup: ['Carrier late to dock', 'Driver shortage / no truck assigned', 'Pickup window not confirmed'],
  failed_delivery: ['Receiving dock closed', 'No one available to sign', 'Access restricted / gate code missing'],
  traffic_delay: ['Highway construction', 'Weather', 'Route overloaded (too many stops)'],
  damaged_package: ['Insufficient packaging', 'Pallet shifted in transit', 'Rough handling at cross-dock'],
};
const rows = fs.readFileSync(new URL('./unseen.jsonl', import.meta.url), 'utf8').trim().split('\n').map(l => JSON.parse(l));
let okType = 0, okAll = 0, flagged = 0, wrongUnflagged = 0;
const lines = [];
for (const r of rows) {
  const a = await classify(r.text, CAUSES_OF[r.type]), b = await classify(r.text);
  const hit = a.cause === r.cause; okType += hit; okAll += b.cause === r.cause;
  if (a.conf < 0.6) flagged++; if (!hit && a.conf >= 0.6) wrongUnflagged++;
  lines.push(`${hit ? 'ok  ' : 'MISS'} ${Math.round(a.conf * 100)}%  ${r.cause.padEnd(38)} <- ${a.cause.padEnd(38)} "${r.text}"`);
}
const out = `Unseen-message evaluation · ${new Date().toISOString()} · model ${(await classify('x')).model}
With the driver's tap (3 candidate causes, as in the app): ${okType}/${rows.length} correct
Without the tap (all 15 causes):                         ${okAll}/${rows.length} correct
Flagged "not sure, dispatch will confirm" (<60%):        ${flagged}/${rows.length}
Wrong AND not flagged (the dangerous case):              ${wrongUnflagged}/${rows.length}

${lines.join('\n')}
`;
fs.writeFileSync(new URL('./unseen-eval.txt', import.meta.url), out); console.log(out);
