# Tempo Test Lab — first milestone

This is a separate developer tool. It does not add testing code to the Tempo app and does not modify the root `package.json`.

## Safety

- The test runner only accepts `localhost` / `127.0.0.1` targets.
- It launches a separate Chromium browser context with isolated cookies, local storage and IndexedDB.
- It does not use your everyday browser profile or production Tempo data.
- Do not change the target to the live website. The first version intentionally blocks non-local URLs.

## Install

Open two terminals on your Windows PC.

### Terminal 1 — run Tempo locally

From your existing Tempo project folder (`F:\Apache\htdocs\tempo2`):

```powershell
npm run dev
```

Wait until Wrangler reports that the local server is ready. The default address is:

```text
http://127.0.0.1:8787
```

### Terminal 2 — run the Test Lab

```powershell
cd F:\Apache\htdocs\tempo2\test-lab
npm install
npx playwright install chromium
npm start
```

Open the dashboard:

```text
http://127.0.0.1:4175
```

Click **Open test browser**. A separate Chromium window should open with Tempo.

## Controls

- **Play** — run the remaining scenario automatically.
- **Pause** — stop after the current action.
- **Next step** — execute one action.
- **Back** — restore the checkpoint before the previous action.
- **Restart** — create a fresh isolated browser context and start again.
- **Close browser** — close the test context.

If a step fails, the runner pauses and saves a screenshot plus the IndexedDB snapshot under `artifacts/`.

## What this first milestone tests

1. Start a timer through Tempo's real Start form.
2. Stop it through Tempo's real stop control.
3. Cross-check the visible UI against the saved IndexedDB entry.
4. Run basic invariants after each step:
   - at most one active timer;
   - valid start/end timestamps;
   - valid pause intervals.

This is deliberately a small first journey. Next we will add manual entries, projects, tasks, timeline checks, then pairwise / three-way combinations and seeded randomized journeys.

## Optional local port override

If your local Wrangler server uses a different port:

```powershell
$env:TEMPO_URL = "http://127.0.0.1:8788"
npm start
```

The target must remain localhost.
