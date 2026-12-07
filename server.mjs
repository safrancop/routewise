// RouteWise Exception Desk: one shared server for every dispatcher, driver and manager.
// - GET  /                      the desk (driver voice notes, queue, case workspace, insights)
// - GET  /before                the desk as it was before the voice notes (kept for the before/after demo)
// - GET  /api/state             -> {rev, state}          the one shared copy of the desk
// - PUT  /api/state             {baseRev, by, state}     saved only if baseRev is still current (else 409 + latest);
//                                                        the server also refuses to move a case away from its owner
// - POST /api/classify          {text, causes?}          -> {cause, conf, model, via}
// - POST /api/voice?type=<type> Float32 16 kHz           -> {text, cause, conf, model, asrModel, ms}
// - GET  /api/recordings        list of real voice notes saved for the speech-model evaluation
// - POST /api/testlog, GET /api/testlog   timings from user tests (open the desk as /?tester=Name)
// - GET  /samples/v01.wav ...   recorded sample notes for the demo
// State is kept in memory and written to DATA_DIR/state.json (on Hugging Face, DATA_DIR is a mounted Storage Bucket,
// so it survives restarts). Postgres replaces the JSON file in the pilot.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, transcribe, loadLocal, loadAsr, TOKEN, apiNote, ASR_MODEL, LOCAL_MODEL } from './ai.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4799;
const DATA_DIR = process.env.DATA_DIR || path.join(DIR, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const REC_DIR = path.join(DATA_DIR, 'recordings');
fs.mkdirSync(REC_DIR, { recursive: true });

const AFTER = path.join(DIR, 'app', 'exception-desk-voice.html');
const BEFORE = path.join(DIR, 'app', 'exception-desk-before.html');
const SAMPLES = path.join(DIR, 'samples');

// The 3 causes of each exception type, same table as the app: the tap narrows what the voice note can mean.
const CAUSES_OF = {
  incorrect_address: ['Address typo at order entry', 'Customer moved / old address', 'Suite/dock number missing'],
  missed_pickup: ['Carrier late to dock', 'Driver shortage / no truck assigned', 'Pickup window not confirmed'],
  failed_delivery: ['Receiving dock closed', 'No one available to sign', 'Access restricted / gate code missing'],
  traffic_delay: ['Highway construction', 'Weather', 'Route overloaded (too many stops)'],
  damaged_package: ['Insufficient packaging', 'Pallet shifted in transit', 'Rough handling at cross-dock'],
};
// Who may move a case that already has an owner: the owner, a manager, or the system. Same rule as the app.
const MANAGERS = new Set(['jamal']);

// ---------- the shared desk ----------
let rev = 0, state = null;
try {
  const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  rev = saved.rev || 0; state = saved.state || null;
  console.log(`Loaded desk state rev ${rev} from ${STATE_FILE}`);
} catch { console.log(`No saved state in ${STATE_FILE}; the first browser seeds the demo data.`); }

let dirty = false;
function persist() {
  if (!dirty) return;
  dirty = false;
  const tmp = STATE_FILE + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify({ rev, savedAt: new Date().toISOString(), state }));
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    try { fs.writeFileSync(STATE_FILE, JSON.stringify({ rev, savedAt: new Date().toISOString(), state })); } catch (e) { console.error('persist failed', e.message); dirty = true; }
  }
}
setInterval(persist, 1000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { persist(); process.exit(0); });

// Returns the id of the first case whose owner was changed by someone who is not allowed to, or null.
function ownerViolation(prev, next, by) {
  if (!prev || !Array.isArray(prev.cases)) return null;
  const old = new Map(prev.cases.map(c => [c.id, c]));
  for (const c of next.cases || []) {
    const o = old.get(c.id);
    if (!o || !o.owner || o.owner === c.owner) continue;
    if (by === o.owner || MANAGERS.has(by) || by === 'system') continue;
    return c.id;
  }
  return null;
}

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readBody = async (req, max = 8e6) => {
  const ch = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error('body too large'); ch.push(c); }
  return Buffer.concat(ch);
};

// 16 kHz Float32 -> 16-bit PCM WAV, to keep real voice notes for the speech-model evaluation.
function toWav(f32) {
  const b = Buffer.alloc(44 + f32.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + f32.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(f32.length * 2, 40);
  for (let i = 0; i < f32.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(f32[i] * 32767))), 44 + i * 2);
  return b;
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/') return send(res, 200, fs.readFileSync(AFTER), 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/before') return send(res, 200, fs.readFileSync(BEFORE), 'text/html; charset=utf-8');
    if (req.method === 'GET' && /^\/samples\/[vd]\d\d\.wav$/.test(url.pathname)) return send(res, 200, fs.readFileSync(path.join(SAMPLES, path.basename(url.pathname))), 'audio/wav');
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, rev, token: !!TOKEN, api: apiNote || 'not tried yet', local: LOCAL_MODEL, asr: ASR_MODEL, dataDir: DATA_DIR });

    if (req.method === 'GET' && url.pathname === '/api/state') {
      if (url.searchParams.get('since') === String(rev)) return send(res, 200, { rev, same: true });
      return send(res, 200, { rev, state });
    }
    if (req.method === 'PUT' && url.pathname === '/api/state') {
      const j = JSON.parse((await readBody(req)).toString() || '{}');
      if (!j.state || typeof j.state !== 'object') return send(res, 400, { error: 'missing state' });
      const reset = j.reset === true;
      if (!reset && j.baseRev !== rev) return send(res, 409, { error: 'stale', rev, state });
      if (!reset) {
        const bad = ownerViolation(state, j.state, String(j.by || ''));
        if (bad) return send(res, 403, { error: `case ${bad} belongs to someone else`, rev, state });
      }
      state = j.state; rev++; dirty = true;
      return send(res, 200, { rev });
    }

    if (req.method === 'POST' && url.pathname === '/api/classify') {
      const j = JSON.parse((await readBody(req)).toString() || '{}');
      const text = String(j.text || '').slice(0, 1000);
      if (!text.trim()) return send(res, 400, { error: 'empty text' });
      return send(res, 200, await classify(text, j.causes));
    }
    if (req.method === 'POST' && url.pathname === '/api/voice') {
      const buf = await readBody(req);
      if (buf.length < 16000 * 4 * 0.3 || buf.length > 16000 * 4 * 60) return send(res, 400, { error: 'voice note must be 0.3 to 60 seconds' });
      const samples = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length - (buf.length % 4)));
      const type = url.searchParams.get('type');
      const t0 = Date.now(), text = await transcribe(samples), t1 = Date.now();
      const g = text ? await classify(text, CAUSES_OF[type]) : {};
      const out = { text, ...g, asrModel: ASR_MODEL, ms: Date.now() - t0 };
      // Live microphone notes (not the sample clips) are kept so the speech model can be evaluated on real voices.
      if (url.searchParams.get('src') === 'mic') {
        const id = new Date().toISOString().replace(/[:.]/g, '-');
        try {
          fs.writeFileSync(path.join(REC_DIR, id + '.wav'), toWav(samples));
          fs.writeFileSync(path.join(REC_DIR, id + '.json'), JSON.stringify({ id, type, ...out, asrMs: t1 - t0 }));
        } catch (e) { console.error('recording not saved', e.message); }
      }
      return send(res, 200, out);
    }
    // User tests: every timed task is appended here, so the timings survive "Reset demo data" between testers.
    if (req.method === 'POST' && url.pathname === '/api/testlog') {
      const j = JSON.parse((await readBody(req, 1e4)).toString() || '{}');
      const row = { at: new Date().toISOString(), tester: String(j.tester || 'unnamed').slice(0, 40), actingAs: String(j.actingAs || ''), task: String(j.task || '').slice(0, 40), seconds: Number(j.seconds), caseId: j.caseId || null };
      fs.appendFileSync(path.join(DATA_DIR, 'testlog.jsonl'), JSON.stringify(row) + '\n');
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/testlog') {
      const f = path.join(DATA_DIR, 'testlog.jsonl');
      const rows = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
      return send(res, 200, { count: rows.length, rows });
    }
    if (req.method === 'GET' && url.pathname === '/api/recordings') {
      const list = fs.readdirSync(REC_DIR).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(fs.readFileSync(path.join(REC_DIR, f), 'utf8')));
      return send(res, 200, { count: list.length, recordings: list });
    }
    if (req.method === 'GET' && /^\/api\/recordings\/[\w-]+\.wav$/.test(url.pathname)) {
      const f = path.join(REC_DIR, path.basename(url.pathname));
      return fs.existsSync(f) ? send(res, 200, fs.readFileSync(f), 'audio/wav') : send(res, 404, { error: 'not found' });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: e.message }); }
}).listen(PORT, () => {
  console.log(`RouteWise Exception Desk on http://localhost:${PORT}  (before: /before · data: ${DATA_DIR} · HF token: ${TOKEN ? 'found' : 'none, local models only'})`);
  loadLocal().then(() => console.log(`Cause model ready: ${LOCAL_MODEL}`));
  loadAsr().then(() => console.log(`Speech-to-text model ready: ${ASR_MODEL}`));
});
