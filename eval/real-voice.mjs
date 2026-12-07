// Real voice check: the part of the customer interview (Colombian logistics manager, phone recording, Spanish-accented
// English) where he describes his last failed delivery. Moonshine transcribes it; the cause model then has to pick a
// cause. No cause description was tuned on this audio. The recording is NOT in this repo (interviewee privacy):
// set INTERVIEW_WAV to the team's copy.
import fs from 'node:fs';
import { transcribe, classify, readWav } from '../ai.mjs';
const f = readWav(fs.readFileSync(process.env.INTERVIEW_WAV || 'eval/real/interview-full.wav'));
const seg = f.slice(47 * 16000, 72 * 16000);
const t0 = Date.now(), text = await transcribe(seg), ms = Date.now() - t0;
const typeOnly = await classify(text, ['Receiving dock closed', 'No one available to sign', 'Access restricted / gate code missing']);
const all = await classify(text);
console.log(JSON.stringify({ seconds: '47-72', asrMs: ms, text, failedDeliveryCauses: typeOnly, allCauses: all }, null, 2));
