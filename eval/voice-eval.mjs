// Before vs after on the 10 driver voice notes (eval/notas.json + samples/v01-v10.wav, synthetic voices).
// Before: the driver taps one of 5 types and the desk fills in the most common cause for that type (LIKELY).
// After:  the driver also talks; Moonshine turns the note into text and the zero-shot model picks the cause
//         among the 3 causes of the type the driver tapped.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transcribe, classify, readWav, ASR_MODEL, LOCAL_MODEL } from '../ai.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SAMPLES = path.join(HERE, '..', 'samples');
const notes = JSON.parse(fs.readFileSync(path.join(HERE, 'notas.json'), 'utf8'));

// Same tables as the app (exception-desk-before.html): cause -> type, and the one-tap guess per type.
const TYPE_OF = {
  'Address typo at order entry': 'incorrect_address', 'Suite/dock number missing': 'incorrect_address',
  'Receiving dock closed': 'failed_delivery', 'No one available to sign': 'failed_delivery', 'Access restricted / gate code missing': 'failed_delivery',
  'Highway construction': 'traffic_delay', 'Weather': 'traffic_delay', 'Route overloaded (too many stops)': 'traffic_delay',
  'Insufficient packaging': 'damaged_package', 'Pallet shifted in transit': 'damaged_package',
};
const CAUSES_OF = {
  incorrect_address: ['Address typo at order entry', 'Customer moved / old address', 'Suite/dock number missing'],
  missed_pickup: ['Carrier late to dock', 'Driver shortage / no truck assigned', 'Pickup window not confirmed'],
  failed_delivery: ['Receiving dock closed', 'No one available to sign', 'Access restricted / gate code missing'],
  traffic_delay: ['Highway construction', 'Weather', 'Route overloaded (too many stops)'],
  damaged_package: ['Insufficient packaging', 'Pallet shifted in transit', 'Rough handling at cross-dock'],
};
const LIKELY = { missed_pickup: 'Carrier late to dock', traffic_delay: 'Highway construction', damaged_package: 'Insufficient packaging', incorrect_address: 'Address typo at order entry', failed_delivery: 'Receiving dock closed' };

const rows = [];
for (const n of notes) {
  const t0 = Date.now();
  const heard = await transcribe(readWav(fs.readFileSync(path.join(SAMPLES, `${n.id}.wav`))));
  const t1 = Date.now();
  const type = TYPE_OF[n.cause], g = await classify(heard, CAUSES_OF[type]);
  const before = LIKELY[TYPE_OF[n.cause]];
  rows.push({ id: n.id, truth: n.cause, before, beforeOk: before === n.cause, heard, after: g.cause, conf: g.conf, afterOk: g.cause === n.cause, flagged: g.conf < 0.6, asrMs: t1 - t0, clsMs: Date.now() - t1 });
  console.error(`${n.id} done`);
}

const ok = k => rows.filter(r => r[k]).length;
let out = `Voice note -> cause, ${rows.length} driver notes (synthetic voices + truck noise at 10 dB SNR)\n`;
out += `Speech-to-text: ${ASR_MODEL} · Cause: ${LOCAL_MODEL}\n\n`;
out += `| Note | True cause | Before (one tap) | After (voice) | Conf |\n|---|---|---|---|---|\n`;
for (const r of rows) out += `| ${r.id} | ${r.truth} | ${r.beforeOk ? '✓' : '✗'} ${r.before} | ${r.afterOk ? '✓' : '✗'} ${r.after} | ${Math.round(r.conf * 100)}%${r.flagged ? ' ⚑' : ''} |\n`;
out += `\nBefore: ${ok('beforeOk')}/${rows.length} right cause · After: ${ok('afterOk')}/${rows.length} right cause\n`;
out += `Wrong after AND confident (>=60%, no flag): ${rows.filter(r => !r.afterOk && !r.flagged).length}\n`;
out += `Median speech-to-text: ${rows.map(r => r.asrMs).sort((a, b) => a - b)[5]} ms · median cause: ${rows.map(r => r.clsMs).sort((a, b) => a - b)[5]} ms\n\nTranscripts:\n`;
for (const r of rows) out += `${r.id}: ${r.heard}\n`;
fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'voice-eval.txt'), out);
console.log(out);
