# Snagline Desk

> Formerly "RouteWise" (working name). The product is now **Snagline Desk**; "RouteWise Distribution" is only the fictional client from the course problem statement, used as demo data. The repository keeps its old URL.

One shared queue for failed deliveries. A driver reports a problem in one tap plus a short voice note. Two Hugging Face models turn the note into text and pick the cause. The case lands in a queue ranked by a score that shows its reasons. One dispatcher owns it, and everyone else sees it locked.

CS399 Innovating with AI, Bentley University, Fall 2026. Team: Samuel Franco, Nicolás Álvarez, Valentina López.

- **Run it:** `npm install && npm start`, then open http://localhost:4799. The two AI models need about 1.1 GB of memory, more than free cloud hosting allows, so for the course the desk runs on the team's laptop. `deploy/hf-space/` has a ready Docker Space for a paid Hugging Face plan, and the `Dockerfile` runs on any Docker host.
- **Before view** (the desk without voice notes, kept for the before/after comparison): http://localhost:4799/before
- **Settings:** `.env.example` (all optional: `HF_TOKEN`, `PORT`, `DATA_DIR`). **Architecture diagram:** [docs/architecture.md](docs/architecture.md).
- **User tests:** open the desk as `http://localhost:4799/?tester=Name`. Each timed task (find the most urgent case, handle one case, name the top 3 causes) is saved to `data/testlog.jsonl` and listed at `/api/testlog`, and it survives "Reset demo data".

## Try it in 3 minutes

1. Open the app. Top right, **Acting as** sets who you are. Jamal is the manager. Priya and Marcus are dispatchers.
2. **Driver app** tab: pick a stop, tap a problem, press **Say what happened**, talk, then **Send to dispatch**. The case shows up in the queue with the cause the AI read from your voice.
3. **Queue** tab: the top case is the most urgent. Open it to see why (each reason and its points).
4. **Two people at once:** open the app on a second computer or phone. One person acts as Priya, the other as Marcus. Open the same unowned case and both press **Take this case**. Only one gets it. The other sees it locked within about 3 seconds, with no reload.
5. **Insights** tab: why deliveries failed today, and the top recurring causes over 30 days.

Menu ☰ → **Reset demo data** puts the desk back to the starting data for everyone.

## What is real and what is a demo

| Part | Status |
|---|---|
| Shared desk (queue, owners, history, notes, updates) | Real. One copy on the server for every user. |
| Owner lock across users | Real, and checked by the server, not only the page (see tests M1-M3). |
| Data survives reload and server restart | Real. Saved to `DATA_DIR/state.json`. On Hugging Face, `DATA_DIR` is a mounted Storage Bucket. |
| Voice note → text → cause | Real Hugging Face models running on the server. |
| Orders, customers, carriers | Demo data. There is no TMS or ERP connection yet. |
| Sign-in | Not built. "Acting as" picks the user. The pilot adds real accounts. |
| Messages to drivers, carriers and customers | Simulated. Nothing is sent outside the app. |

## How it works

```
Browser (app/exception-desk-voice.html)          server.mjs (Node 20, no framework)
  queue · case · driver app · insights   ──HTTP──  /api/state   one shared copy of the desk
  reads before every click, polls 2.5 s             /api/voice   Moonshine speech-to-text + zero-shot cause
                                                    /api/classify
                                                    DATA_DIR/state.json, DATA_DIR/recordings/
```

- **Concurrency.** Each save says which revision it was based on. If someone saved first, the server answers 409 and the page redoes the action on the fresh copy once. If the action no longer makes sense (the case now has an owner), it is refused and the user is told.
- **Owner lock on the server.** A save that moves a case away from its owner is refused (403) unless it comes from the owner, the manager or the system.
- **AI.** `ai.mjs`. Speech-to-text: `onnx-community/moonshine-base-ONNX`. Cause: zero-shot NLI, `MoritzLaurer/deberta-v3-base-zeroshot-v2.0` on the Inference API when a token is set, otherwise `Xenova/nli-deberta-v3-base` running on the server. The tapped problem type narrows the choice to 3 causes.
- **Voice recordings.** Notes recorded with the microphone are kept in `DATA_DIR/recordings/` (WAV + what the AI heard) so the speech model can be checked on real voices. The app says so next to the mic button. List: `/api/recordings`.

## Run it on your computer

Needs Node 20+.

```
npm install
npm start            # http://localhost:4799 (data in ./data)
```

Optional: put a Hugging Face token in `HF_TOKEN` to use the Inference API for the cause model. Without it everything runs locally.

## Tests

Need Chrome installed (set `CHROME` to its path if it is not in the default place).

| Command | What it checks | Last result |
|---|---|---|
| `node tests/multiuser.mjs` | Two separate browsers: lock seen without reload (M1), same-moment Take (M2), server refuses stealing and stale saves (M3), data survives reload and restart (M4) | 4/4 PASS local |
| `BASE=http://localhost:4799 node tests/multiuser.mjs` | M1-M3 + reload against an already running desk | 4/4 PASS |
| `npm start` then `node tests/mvp-tests.mjs` | The 4 MVP success metrics of Problem Statement #4 | 4/4 PASS |
| `node eval/voice-eval.mjs` | Voice note → cause on the recorded notes (synthetic voices) | 21/22 causes (Oct 2026) |
| `node eval/unseen-eval.mjs` | Cause model on 30 messages never used for tuning | 25/30 with the tap, 18/30 without |
| `INTERVIEW_WAV=... node eval/real-voice.mjs` | Speech-to-text on a real phone recording (interview, not in the repo) | see `eval/real-voice.txt` |
| `node tests/user-tests-sim.mjs` | Five scripted AI personas do the 4 user-test tasks on the real app, with the real microphone path (simulated users, disclosed) | 5/5 finished, AI cause 5/5 |

Passing tests means the app passed those checks. It does not prove the product works for real dispatchers: that needs the user tests in the report.

## Deploy

`deploy/hf-space/` is a Hugging Face Docker Space that builds from this repository at a pinned commit (it downloads `https://github.com/safrancop/routewise/archive/<commit>.tar.gz`). Docker Spaces need a paid Hugging Face plan; mount a Storage Bucket at `/data` so the desk survives restarts.

Any Docker host works the same way: `docker build -t routewise . && docker run -p 7860:7860 -v $PWD/data:/data routewise`.

## Next steps for a pilot

Real sign-in, Postgres instead of the JSON file, import of orders from the customer's TMS or spreadsheet, offline queue for drivers in areas without signal, and real SMS/WhatsApp messages.

## Files

| Path | What it is |
|---|---|
| `server.mjs` | The server: shared state, owner lock, AI endpoints |
| `ai.mjs` | The two Hugging Face models |
| `app/exception-desk-voice.html` | The app (single file) |
| `app/exception-desk-before.html` | The app before voice notes (before/after demo; keeps its data in the browser) |
| `samples/` | Recorded sample driver notes (synthetic voices) used by the demo buttons |
| `tests/` | Multi-user tests, MVP tests, voice demo |
| `eval/` | Speech and cause evaluation |
