// The two Hugging Face models behind the Exception Desk, shared by server.mjs and eval/voice-eval.mjs.
// - transcribe(Float32Array 16 kHz) -> text      speech-to-text: onnx-community/moonshine-base-ONNX
// - classify(text, causes?) -> {cause, conf, model, via}   zero-shot cause: Inference API first, local model as fallback.
//   `causes` narrows the candidates (the driver already tapped the type, so only that type's causes compete).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from '@huggingface/transformers';

export const ASR_MODEL = 'onnx-community/moonshine-base-ONNX';
const API_MODEL = 'MoritzLaurer/deberta-v3-base-zeroshot-v2.0';
export const LOCAL_MODEL = 'Xenova/nli-deberta-v3-base';

const tokenFile = path.join(os.homedir(), '.cache', 'huggingface', 'token');
export const TOKEN = (process.env.HF_TOKEN || (fs.existsSync(tokenFile) ? fs.readFileSync(tokenFile, 'utf8') : '')).trim();
if (TOKEN) process.env.HF_TOKEN = TOKEN;

// One plain-English hypothesis per root cause: NLI models compare the message against each sentence.
const CAUSES = {
  'Address typo at order entry': 'the street address is misspelled or does not exist',
  'Customer moved / old address': 'the customer moved and the address is old',
  'Suite/dock number missing': 'the suite, unit or building number is missing',
  'Carrier late to dock': 'the carrier truck arrived late for pickup',
  'Driver shortage / no truck assigned': 'no driver or truck was assigned',
  'Pickup window not confirmed': 'the pickup time was never confirmed',
  'Receiving dock closed': 'the receiving dock is closed',
  'No one available to sign': 'the person who signs for deliveries is not available',
  'Access restricted / gate code missing': 'the gate is locked or the access code is missing',
  'Highway construction': 'road construction or a detour is causing a delay',
  'Weather': 'bad weather like snow, rain or ice is causing a delay',
  'Route overloaded (too many stops)': 'the driver has too many stops and is behind schedule',
  'Insufficient packaging': 'the packaging was weak, torn or wet',
  'Pallet shifted in transit': 'the pallet shifted or was crushed in the truck',
  'Rough handling at cross-dock': 'the package was dropped or handled roughly at the warehouse',
};
const HYP = Object.values(CAUSES);
const CAUSE_OF = Object.fromEntries(Object.entries(CAUSES).map(([c, h]) => [h, c]));

export let apiNote = '';
let apiOffUntil = 0;
async function viaApi(text, hyp) {
  if (!TOKEN || Date.now() < apiOffUntil) return null;
  try {
    const r = await fetch(`https://router.huggingface.co/hf-inference/models/${API_MODEL}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inputs: text, parameters: { candidate_labels: hyp, hypothesis_template: '{}.' } }),
    });
    if (!r.ok) { apiNote = `Inference API ${r.status}`; apiOffUntil = Date.now() + 10 * 60000; return null; }
    const j = await r.json(), top = Array.isArray(j) ? j[0] : { label: j.labels[0], score: j.scores[0] };
    return { cause: CAUSE_OF[top.label], conf: top.score, model: API_MODEL, via: 'Inference API' };
  } catch (e) { apiNote = 'Inference API unreachable'; apiOffUntil = Date.now() + 60000; return null; }
}

let local = null;
export const loadLocal = () => local || (local = pipeline('zero-shot-classification', LOCAL_MODEL, { dtype: 'q8' }));
async function viaLocal(text, hyp) {
  const clf = await loadLocal();
  const r = await clf(text, hyp, { hypothesis_template: '{}.' });
  return { cause: CAUSE_OF[r.labels[0]], conf: r.scores[0], model: LOCAL_MODEL, via: 'running locally, downloaded from the Hub' };
}

const cache = new Map();
export async function classify(text, causes) {
  const hyp = causes && causes.length ? causes.map(c => CAUSES[c]).filter(Boolean) : HYP, key = hyp.join('|') + '|' + text;
  if (!cache.has(key)) cache.set(key, (async () => (await viaApi(text, hyp)) || viaLocal(text, hyp))());
  return cache.get(key);
}

let asr = null;
export const loadAsr = () => asr || (asr = pipeline('automatic-speech-recognition', ASR_MODEL, { dtype: 'q8' }));
export async function transcribe(samples) {
  const r = await (await loadAsr())(samples);
  return r.text.trim();
}

// 16-bit PCM mono WAV -> Float32Array (the sample clips and the bake-off audio are all 16 kHz).
export function readWav(buf) {
  let p = 12, fmt = null;
  while (p < buf.length - 8) {
    const id = buf.toString('ascii', p, p + 4), size = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { rate: buf.readUInt32LE(p + 12), bits: buf.readUInt16LE(p + 22) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16 || fmt.rate !== 16000) throw new Error('expected 16 kHz 16-bit WAV');
      const out = new Float32Array(size / 2);
      for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(p + 8 + i * 2) / 32768;
      return out;
    }
    p += 8 + size;
  }
  throw new Error('no data chunk');
}
