import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.TEST_LAB_PORT || 4175);
const TEMPO_URL = process.env.TEMPO_URL || 'http://127.0.0.1:8787';
const ARTIFACTS = join(ROOT, 'artifacts');

if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(TEMPO_URL)) {
  console.error('[Tempo Test Lab] Refusing non-local target:', TEMPO_URL);
  console.error('The first version is deliberately restricted to localhost.');
  process.exit(1);
}

const scenario = [
  {
    name: 'Start a real timer',
    detail: 'Enter an activity and start it through Tempo.',
    actions: [
      {
        name: 'Find activity input',
        detail: 'Locate the activity field.',
        run: async () => {
          const title = tempoFrame().getByPlaceholder('What are you doing?');
          await title.waitFor({ state: 'visible', timeout: 10000 });
        },
      },
      {
        name: 'Enter activity name',
        detail: 'Type Test Lab · Focus work.',
        run: async () => {
          await tempoFrame()
            .getByPlaceholder('What are you doing?')
            .fill('Test Lab · Focus work');
        },
      },
      {
        name: 'Click Start',
        detail: 'Click Tempo’s actual Start button.',
        run: async () => {
          await tempoFrame()
            .getByRole('button', { name: 'Start', exact: true })
            .click();
        },
      },
      {
        name: 'Verify running timer',
        detail: 'Wait until Tempo displays its Stop control and IndexedDB records the active entry.',
        run: async () => {
          await tempoFrame()
            .getByRole('button', { name: /Stop/ })
            .waitFor({ state: 'visible', timeout: 10000 });
          await waitForEntry('Test Lab · Focus work', true);
        },
      },
    ],
  },
  {
    name: 'Stop and save the timer',
    detail: 'Stop the timer and verify persistence.',
    actions: [
      {
        name: 'Click Stop',
        detail: 'Use Tempo’s real Stop button.',
        run: async () => {
          const stop = tempoFrame().getByRole('button', { name: /Stop/ });
          await stop.waitFor({ state: 'visible', timeout: 10000 });
          await stop.click();
        },
      },
      {
        name: 'Verify saved entry',
        detail: 'Wait until the entry has an end time in IndexedDB.',
        run: async () => {
          await waitForEntry('Test Lab · Focus work', false);
        },
      },
    ],
  },
  {
    name: 'Cross-check the saved result',
    detail: 'Compare the UI with IndexedDB and check data integrity.',
    actions: [
      {
        name: 'Find saved entry',
        detail: 'Verify exactly one matching entry exists.',
        run: async () => {
          const snapshot = await readSnapshot();
          const entries = Object.values(snapshot?.entries || {}).filter((e) => !e.deleted);
          const matches = entries.filter((e) => e.title === 'Test Lab · Focus work');

          if (matches.length !== 1) {
            throw new Error(`Expected exactly one saved test entry; found ${matches.length}.`);
          }
          if (matches[0].end == null) {
            throw new Error('The saved test entry is still running.');
          }
          if (matches[0].end <= matches[0].start) {
            throw new Error('The saved entry has an invalid time range.');
          }
        },
      },
      {
        name: 'Check active timers',
        detail: 'Verify there are no remaining active timers.',
        run: async () => {
          const snapshot = await readSnapshot();
          const entries = Object.values(snapshot?.entries || {}).filter((e) => !e.deleted);
          const running = entries.filter((e) => e.end == null);

          if (running.length !== 0) {
            throw new Error(`Expected no active timers; found ${running.length}.`);
          }
        },
      },
      {
        name: 'Verify visible Tempo result',
        detail: 'Confirm the saved activity is visible in the interface.',
        run: async () => {
          const visible = await tempoFrame().locator('body').innerText();

          if (!visible.includes('Test Lab · Focus work')) {
            throw new Error('The saved entry exists in IndexedDB but is not visible in Tempo.');
          }
        },
      },
    ],
  },
];

const actionList = scenario.flatMap((step, stepIndex) =>
  step.actions.map((action, actionInStep) => ({
    ...action,
    stepIndex,
    actionInStep,
  })),
);

const stepStart = scenario.map((step, i) =>
  scenario.slice(0, i).reduce((sum, item) => sum + item.actions.length, 0),
);

function stepForAction(index) {
  if (index >= actionList.length) return scenario.length - 1;
  return actionList[index]?.stepIndex ?? 0;
}

let browser = null;
let context = null;
let page = null;
let checkpoints = [];
let busy = false;
let playing = false;
let speedMs = 900;

const state = {
  status: 'idle',
  index: 0,
  actionIndex: 0,
  steps: scenario.map((s) => ({ name: s.name, detail: s.detail, done: false })),
  logs: [],
  error: null,
  target: TEMPO_URL,
  screenshot: null,
};

function log(message, type = 'info') {
  state.logs.unshift({ at: new Date().toLocaleTimeString(), message, type });
  state.logs = state.logs.slice(0, 40);
}

function publicState() {
  const currentStep = stepForAction(state.actionIndex);
  const currentAction = actionList[state.actionIndex];

  return {
    ...state,
    index: currentStep,
    actionIndex: state.actionIndex,
    totalActions: actionList.length,
    currentAction: currentAction
      ? {
          name: currentAction.name,
          detail: currentAction.detail,
          stepIndex: currentAction.stepIndex,
          actionInStep: currentAction.actionInStep,
        }
      : null,
    steps: scenario.map((step, i) => ({
      name: step.name,
      detail: step.detail,
      done: state.actionIndex >= stepStart[i] + step.actions.length,
      current: i === currentStep && state.actionIndex < actionList.length,
      actions: step.actions.map((action, j) => {
        const position = stepStart[i] + j;
        return {
          name: action.name,
          detail: action.detail,
          done: state.actionIndex > position,
          current: state.actionIndex === position,
        };
      }),
    })),
    canBack: state.actionIndex > 0 && !busy,
    canNext: state.actionIndex < actionList.length && !busy,
    canBackStep: currentStep > 0 && !busy,
    canNextStep: currentStep < scenario.length - 1 && !busy,
    busy,
    playing,
    speedMs,
  };
}

function tempoFrame() {
  const frame = page?.frames().find((candidate) => candidate.url().startsWith(TEMPO_URL));
  if (!frame) throw new Error('The embedded Tempo frame is not available yet.');
  return frame;
}

async function readSnapshot() {
  return tempoFrame().evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('tempo-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open Tempo IndexedDB.'));
    });
    try {
      const tx = db.transaction('kv', 'readonly');
      const record = await new Promise((resolve, reject) => {
        const request = tx.objectStore('kv').get('snapshot');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Could not read Tempo snapshot.'));
      });
      return record?.value ?? null;
    } finally {
      db.close();
    }
  });
}

async function waitForEntry(title, shouldRun) {
  await tempoFrame().waitForFunction(
    async ({ title, shouldRun }) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('tempo-local', 1);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction('kv', 'readonly');
        const record = await new Promise((resolve, reject) => {
          const req = tx.objectStore('kv').get('snapshot');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const entries = Object.values(record?.value?.entries || {}).filter((e) => !e.deleted);
        const matches = entries.filter((e) => e.title === title);
        return shouldRun
          ? matches.length === 1 && matches[0].end == null
          : matches.length === 1 && matches[0].end != null;
      } finally {
        db.close();
      }
    },
    { title, shouldRun },
    { timeout: 12000 },
  );
}

async function checkInvariants() {
  if (!page) return;
  const snapshot = await readSnapshot();
  if (!snapshot) throw new Error('Tempo has not persisted a local snapshot yet.');

  const entries = Object.values(snapshot.entries || {}).filter((e) => !e.deleted);
  const running = entries.filter((e) => e.end == null);

  if (running.length > 1) {
    throw new Error(`Invariant failed: ${running.length} active timers exist. Tempo must have at most one.`);
  }

  for (const entry of entries) {
    if (!Number.isFinite(entry.start)) {
      throw new Error(`Invariant failed: entry "${entry.title}" has an invalid start time.`);
    }
    if (entry.end != null && (!Number.isFinite(entry.end) || entry.end <= entry.start)) {
      throw new Error(`Invariant failed: entry "${entry.title}" has an invalid end time.`);
    }
    for (const pause of entry.pauses || []) {
      if (pause.end != null && pause.end < pause.start) {
        throw new Error(`Invariant failed: entry "${entry.title}" has a pause ending before it starts.`);
      }
    }
  }
  return { entries: entries.length, running: running.length };
}

async function saveCheckpoint(position) {
  await page.waitForTimeout(350);
  checkpoints[position] = await context.storageState({ indexedDB: true });
}

async function openFreshBrowser(storageState = undefined) {
  if (!browser) browser = await chromium.launch({ headless: false, slowMo: 90 });
  if (context) await context.close();
  context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
    ...(storageState ? { storageState } : {}),
  });
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`http://127.0.0.1:${PORT}/?automation=1`, { waitUntil: 'domcontentloaded' });
  await page.locator('#tempoFrame').waitFor({ state: 'attached', timeout: 10000 });
  await tempoFrame().locator('#app .app').waitFor({ state: 'visible', timeout: 25000 });
}

async function startSession() {
  if (busy) return;
  busy = true;
  try {
    state.status = 'starting';
    state.index = 0;
    state.actionIndex = 0;
    state.error = null;
    state.screenshot = null;
    state.logs = [];
    state.steps = scenario.map((s) => ({ name: s.name, detail: s.detail, done: false }));
    checkpoints = [];
    log(`Opening isolated browser at ${TEMPO_URL}`);
    await openFreshBrowser();
    checkpoints[0] = await context.storageState({ indexedDB: true });
    state.status = 'paused';
    log('Tempo loaded in a fresh browser context. Existing browser data is untouched.', 'success');
  } catch (error) {
    state.status = 'failed';
    state.error = String(error?.stack || error);
    log(`Could not start: ${error.message}`, 'error');
  } finally {
    busy = false;
  }
}

async function executeNextAction() {
  if (busy || !page || state.actionIndex >= actionList.length) return;

  busy = true;

  const position = state.actionIndex;
  const action = actionList[position];
  const step = scenario[action.stepIndex];

  try {
    state.error = null;
    log(
      `Action ${position + 1}/${actionList.length}: ${action.name}`,
    );

    await action.run();

    const result = await checkInvariants();

    state.actionIndex += 1;
    state.index = stepForAction(state.actionIndex);

    await saveCheckpoint(state.actionIndex);

    log(
      `Action passed. ${result.entries} saved entries; ${result.running} active timer(s).`,
      'success',
    );

    if (state.actionIndex >= actionList.length) {
      playing = false;
      state.status = 'completed';
      log('All scenario actions completed successfully.', 'success');
    } else {
      state.status = playing ? 'running' : 'paused';
    }
  } catch (error) {
    playing = false;
    state.status = 'failed';
    state.error = String(error?.stack || error);

    log(`FAILED at action ${position + 1}: ${error.message}`, 'error');

    try {
      await mkdir(ARTIFACTS, { recursive: true });

      const stamp = new Date().toISOString().replaceAll(':', '-');
      const shot = join(ARTIFACTS, `failure-${stamp}.png`);

      await page.screenshot({ path: shot, fullPage: true });
      state.screenshot = shot;

      const snapshot = await readSnapshot().catch(() => null);

      await writeFile(
        join(ARTIFACTS, `failure-${stamp}.json`),
        JSON.stringify({
          step: action.stepIndex + 1,
          stepName: step.name,
          action: position + 1,
          actionName: action.name,
          error: state.error,
          snapshot,
        }, null, 2),
      );

      log('Failure screenshot and snapshot saved in artifacts/.');
    } catch (artifactError) {
      log(`Could not save failure artifacts: ${artifactError.message}`, 'error');
    }
  } finally {
    busy = false;
  }
}

async function playLoop() {
  if (busy || !page || playing || state.actionIndex >= actionList.length) return;

  playing = true;
  state.status = 'running';

  while (playing && state.actionIndex < actionList.length) {
    await executeNextAction();

    if (!playing || state.status === 'failed' || state.status === 'completed') break;

    await new Promise((resolve) => setTimeout(resolve, speedMs));
  }

  if (!playing && state.status === 'running') {
    state.status = 'paused';
  }
}

async function restoreAction(position, message) {
  if (busy || !browser || position < 0 || position >= actionList.length) return;

  busy = true;
  playing = false;

  try {
    log(message);

    const checkpoint = checkpoints[position];
    if (!checkpoint) throw new Error(`Checkpoint ${position} is unavailable.`);

    await openFreshBrowser(checkpoint);

    state.actionIndex = position;
    state.index = stepForAction(position);
    state.steps = scenario.map((s) => ({
      name: s.name,
      detail: s.detail,
      done: false,
    }));

    state.status = 'paused';
    state.error = null;
    state.screenshot = null;

    log(`Restored. Ready for action ${position + 1}.`, 'success');
  } catch (error) {
    state.status = 'failed';
    state.error = String(error?.stack || error);
    log(`Could not restore checkpoint: ${error.message}`, 'error');
  } finally {
    busy = false;
  }
}

async function goBackAction() {
  if (state.actionIndex <= 0) return;

  await restoreAction(
    state.actionIndex - 1,
    `Restoring checkpoint before action ${state.actionIndex}.`,
  );
}

async function goBackStep() {
  const currentStep = stepForAction(state.actionIndex);
  if (currentStep <= 0) return;

  await restoreAction(
    stepStart[currentStep - 1],
    `Returning to the beginning of step ${currentStep}.`,
  );
}

async function goNextStep() {
  if (busy || !page || state.actionIndex >= actionList.length) return;

  const currentStep = stepForAction(state.actionIndex);
  const end = stepStart[currentStep] + scenario[currentStep].actions.length;

  while (state.actionIndex < end && state.status !== 'failed') {
    await executeNextAction();
  }
}

async function restartSession() {
  if (busy) return;
  playing = false;
  if (context) await context.close().catch(() => {});
  context = null;
  page = null;
  checkpoints = [];
  state.actionIndex = 0;
  state.index = 0;
  await startSession();
}

async function command(name, payload = {}) {
  if (name === 'start') return startSession();
  if (name === 'next') return executeNextAction();
  if (name === 'back') return goBackAction();
  if (name === 'nextStep') return goNextStep();
  if (name === 'backStep') return goBackStep();

  if (name === 'restart') return restartSession();
  if (name === 'play') return playLoop();
  if (name === 'pause') {
    playing = false;
    if (!busy && state.status === 'running') state.status = 'paused';
    log('Pause requested.');
    return;
  }
  if (name === 'speed') {
    speedMs = Math.max(100, Math.min(5000, Number(payload.value) || 900));
    return;
  }
  if (name === 'close') {
    playing = false;
    if (context) await context.close().catch(() => {});
    context = null;
    page = null;
    state.status = 'idle';
    state.index = 0;
    log('Test browser closed.');
  }
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/api/state') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(publicState()));
    return;
  }

  if (req.method === 'POST' && req.url?.startsWith('/api/')) {
    let body = '';
    for await (const chunk of req) body += chunk;
    let payload = {};
    try { payload = body ? JSON.parse(body) : {}; } catch {}
    const name = req.url.slice('/api/'.length);
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ accepted: true }));
    void command(name, payload).catch((error) => {
      state.status = 'failed';
      state.error = String(error?.stack || error);
      log(`Controller error: ${error.message}`, 'error');
    });
    return;
  }

  const pathname = new URL(req.url || '/', `http://127.0.0.1:${PORT}`).pathname;
  if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    const html = await readFile(join(ROOT, 'public', 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('Tempo Test Lab');
  console.log(`Dashboard: http://127.0.0.1:${PORT}`);
  console.log(`Tempo target: ${TEMPO_URL}`);
  console.log('Target is restricted to localhost for safety.');
  console.log('');
});

process.on('SIGINT', async () => {
  playing = false;
  if (context) await context.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  server.close(() => process.exit(0));
});
