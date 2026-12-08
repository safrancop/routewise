# Architecture · Snagline Desk

```mermaid
flowchart LR
  subgraph Browsers["Browsers (any number of dispatchers + driver phones)"]
    D1["Dispatcher desk<br/>queue · case · insights"]
    D2["Second dispatcher"]
    DR["Driver app<br/>tap + voice note"]
  end
  subgraph Server["Node.js server (server.mjs)"]
    ST["Shared desk state<br/>revision number<br/>409 stale edit · 403 owner lock"]
    V["/api/voice<br/>WAV in"]
    C["/api/classify<br/>text in"]
    TL["/api/testlog"]
    DISK[("DATA_DIR<br/>state.json · recordings · testlog")]
  end
  subgraph AI["AI (ai.mjs)"]
    ASR["Speech to text<br/>onnx-community/moonshine-base-ONNX<br/>runs on the server CPU"]
    ZS["Cause, zero-shot<br/>HF Inference API: MoritzLaurer/deberta-v3-base-zeroshot-v2.0<br/>fallback: Xenova/nli-deberta-v3-base (local)"]
  end
  D1 <-- "GET/PUT /api/state (poll 2.5 s)" --> ST
  D2 <-- "GET/PUT /api/state" --> ST
  DR -- "voice note" --> V --> ASR --> ZS
  DR -. "typed text" .-> C --> ZS
  ZS -- "cause + confidence<br/>(under 60%: flagged for a person)" --> DR
  ST --> DISK
  V --> DISK
  TL --> DISK
```

- **Rules, not AI, decide priority and ownership.** The score is a sum of visible factors; only the owner (or the manager) can act on a case, and the server checks it.
- **AI only reads what rules cannot:** the driver's voice and free text. A person confirms low-confidence causes and approves every customer message.
- **The token never reaches the browser.** HF_TOKEN lives on the server (see `.env.example`).
- **Out of scope (problem statement):** live carrier APIs, telematics and automatic rerouting. Those events are simulated.
