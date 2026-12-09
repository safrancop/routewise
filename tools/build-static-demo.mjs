// Builds docs/demo/: the same Snagline desk, running entirely in the visitor's browser (GitHub Pages, no server).
// - The desk state lives in this browser's localStorage, with the server's rules (409 on stale saves, 403 on stolen cases).
//   Tabs of the same browser share it, so "Priya" in one tab and "Jamal" in another still see one desk.
// - The two Hugging Face models (Moonshine base for speech, DeBERTa-v3 zero-shot for the cause) run in the browser
//   with transformers.js, downloaded once from the Hub and cached.
// Run: node tools/build-static-demo.mjs
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const OUT = path.join(DIR, 'docs', 'demo');
let html = fs.readFileSync(path.join(DIR, 'app', 'exception-desk-voice.html'), 'utf8');
const ai = fs.readFileSync(path.join(DIR, 'ai.mjs'), 'utf8');
const CAUSES = ai.slice(ai.indexOf('const CAUSES = {') + 'const CAUSES = '.length, ai.indexOf('};', ai.indexOf('const CAUSES = {')) + 1);
const srv = fs.readFileSync(path.join(DIR, 'server.mjs'), 'utf8');
const CAUSES_OF = srv.slice(srv.indexOf('const CAUSES_OF = {') + 'const CAUSES_OF = '.length, srv.indexOf('};', srv.indexOf('const CAUSES_OF = {')) + 1);

const shim = `
<script>
/* Snagline online demo: no server. Everything the server did now happens in this browser. */
(function(){
  const KEY='snagline-demo-desk', MANAGERS=new Set(['jamal']);
  const CAUSES=${CAUSES};
  const CAUSES_OF=${CAUSES_OF};
  const CAUSE_OF=Object.fromEntries(Object.entries(CAUSES).map(([c,h])=>[h,c]));
  const load=()=>{try{return JSON.parse(localStorage.getItem(KEY))||{rev:0,state:null}}catch(e){return{rev:0,state:null}}};
  function ownerViolation(prev,next,by){
    if(!prev||!Array.isArray(prev.cases))return null;
    const old=new Map(prev.cases.map(c=>[c.id,c]));
    for(const c of next.cases||[]){const o=old.get(c.id);if(!o||!o.owner||o.owner===c.owner)continue;if(by===o.owner||MANAGERS.has(by)||by==='system')continue;return c.id}
    return null;
  }
  function state(method,url,body){
    const db=load(),since=new URL(url,location.href).searchParams.get('since');
    if(method==='GET'){if(since===String(db.rev))return[200,{rev:db.rev,same:true}];return[200,{rev:db.rev,state:db.state}]}
    if(!body||!body.state)return[400,{error:'missing state'}];
    if(body.reset!==true){
      if(body.baseRev!==db.rev)return[409,{error:'stale',rev:db.rev,state:db.state}];
      const bad=ownerViolation(db.state,body.state,String(body.by||''));
      if(bad)return[403,{error:'case '+bad+' belongs to someone else',rev:db.rev,state:db.state}];
    }
    const rev=db.rev+1;localStorage.setItem(KEY,JSON.stringify({rev,state:body.state}));return[200,{rev}];
  }
  window.__snagState=state;

  /* the AI: loaded on demand by the module script below */
  let ready;const aiReady=new Promise(r=>ready=r);window.__snagAIReady=ready;
  const badge=t=>{const b=document.getElementById('snagAI');if(b)b.textContent=t};
  window.__snagBadge=badge;
  async function classify(text,causes){
    const m=await aiReady,hyp=causes&&causes.length?causes.map(c=>CAUSES[c]).filter(Boolean):Object.values(CAUSES);
    const r=await (await m.clf())(text,hyp,{hypothesis_template:'{}.'});
    return{cause:CAUSE_OF[r.labels[0]],conf:r.scores[0],model:'Xenova/nli-deberta-v3-base',via:'running in your browser, downloaded from the Hub'};
  }
  async function bodyBytes(b){if(!b)return new ArrayBuffer(0);if(b instanceof ArrayBuffer)return b;if(ArrayBuffer.isView(b))return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);if(b instanceof Blob)return b.arrayBuffer();return new TextEncoder().encode(String(b)).buffer}
  const json=(code,obj)=>new Response(JSON.stringify(obj),{status:code,headers:{'Content-Type':'application/json'}});
  const realFetch=window.fetch.bind(window);
  window.fetch=async function(input,init){
    init=init||{};const raw=typeof input==='string'?input:(input&&input.url)||String(input);
    if(!raw.startsWith('/'))return realFetch(input,init);
    const u=new URL(raw,location.origin),p=u.pathname,method=(init.method||'GET').toUpperCase();
    if(p.startsWith('/samples/'))return realFetch('samples/'+p.split('/').pop(),init);
    if(p==='/api/health')return json(200,{ok:true,mode:'browser'});
    if(p==='/api/state'){const [c,j]=state(method,raw,init.body?JSON.parse(init.body):null);return json(c,j)}
    if(p==='/api/classify'){const j=JSON.parse(init.body||'{}');if(!String(j.text||'').trim())return json(400,{error:'empty text'});return json(200,await classify(String(j.text).slice(0,1000),j.causes))}
    if(p==='/api/voice'){
      const buf=await bodyBytes(init.body),s=new Float32Array(buf.slice(0,buf.byteLength-(buf.byteLength%4)));
      if(s.length<16000*0.3)return json(400,{error:'voice note must be at least 0.3 seconds'});
      const m=await aiReady,t0=Date.now();badge('AI: reading the voice note…');
      const text=((await (await m.asr())(s)).text||'').trim();
      const g=text?await classify(text,CAUSES_OF[u.searchParams.get('type')]):{};
      badge('AI ready · runs in your browser');
      return json(200,{text,...g,asrModel:'onnx-community/moonshine-base-ONNX',ms:Date.now()-t0});
    }
    if(p==='/api/testlog')return json(200,method==='GET'?{count:0,rows:[]}:{ok:true});
    if(p==='/api/recordings')return json(200,{count:0,recordings:[]});
    return json(404,{error:'not found'});
  };
})();
</script>
<script type="module">
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5';
env.allowLocalModels = false;
let clf, asr;
const m = {
  clf: () => clf || (clf = pipeline('zero-shot-classification', 'Xenova/nli-deberta-v3-base', { dtype: 'q8' })),
  asr: () => asr || (asr = pipeline('automatic-speech-recognition', 'onnx-community/moonshine-base-ONNX', { dtype: 'q8' })),
};
window.__snagAIReady(m);
window.__snagBadge('AI: downloading the models (first visit only)…');
Promise.all([m.clf(), m.asr()]).then(() => window.__snagBadge('AI ready · runs in your browser'))
  .catch(e => window.__snagBadge('AI could not load in this browser: ' + e.message));
</script>
<style>#snagAI{position:fixed;left:12px;bottom:12px;z-index:9999;background:#1D2B36;color:#fff;font:600 12px/1.3 system-ui,sans-serif;padding:7px 11px;border-radius:8px;opacity:.92;max-width:320px}</style>`;

const xhrStart = html.indexOf('function xhr(method,url,body){');
const xhrEnd = html.indexOf('\n}', xhrStart) + 2;
if (xhrStart < 0) throw new Error('xhr() not found in the app');
html = html.slice(0, xhrStart) + `function xhr(method,url,body){const [status,j]=window.__snagState(method,url,body);return{status,j}}\n` + html.slice(xhrEnd);
html = html.replace('<head>', '<head>' + shim);
html = html.replace('<body>', '<body><div id="snagAI">AI: starting…</div>');
html = html.replace(/Class project: recorded notes are saved to test the speech model\./g, 'Online demo: your voice note stays in this browser.');

fs.mkdirSync(path.join(OUT, 'samples'), { recursive: true });
fs.writeFileSync(path.join(OUT, 'index.html'), html);
for (const f of fs.readdirSync(path.join(DIR, 'samples'))) if (f.endsWith('.wav')) fs.copyFileSync(path.join(DIR, 'samples', f), path.join(OUT, 'samples', f));
console.log('wrote', path.join(OUT, 'index.html'));
