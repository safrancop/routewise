// Transcribes a long 16 kHz WAV in 15 s chunks with Moonshine, printing timestamps (to find segments).
import fs from 'node:fs';
import { transcribe, readWav } from '../ai.mjs';
const f = readWav(fs.readFileSync(process.argv[2])), step = 15 * 16000;
for (let i = 0; i < f.length; i += step) {
  const t = await transcribe(f.slice(i, i + step));
  console.log(`[${(i / 16000).toFixed(0)}s] ${t}`);
}
