
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';

const isWindows = process.platform === 'win32';

let wrangler;
let buildRunning = false;
let buildPending = false;
let debounceTimer;
let shuttingDown = false;

function runBuild() {
  return new Promise((resolve) => {
    console.log('\n[Tempo] Building frontend...');

    const child = spawn(process.execPath, ['build.mjs'], {
      stdio: 'inherit',
      env: process.env,
    });

    child.on('error', (error) => {
      console.error('[Tempo] Build process error:', error);
      resolve(false);
    });

    child.on('close', (code) => {
      const success = code === 0;
      console.log(
        success
          ? '[Tempo] Build successful.'
          : `[Tempo] Build failed (exit code ${code}).`
      );
      resolve(success);
    });
  });
}

async function rebuild() {
  if (buildRunning) {
    buildPending = true;
    return;
  }

  buildRunning = true;

  do {
    buildPending = false;
    await runBuild();
  } while (buildPending && !shuttingDown);

  buildRunning = false;
}

function startWrangler() {
  console.log('\n[Tempo] Starting Cloudflare Wrangler...\n');

  wrangler = spawn(
    isWindows ? 'npx.cmd' : 'npx',
    ['wrangler', 'dev', '--ip', '0.0.0.0'],
    {
      stdio: 'inherit',
      env: process.env,
      shell: isWindows,
    }
  );

  wrangler.on('error', (error) => {
    console.error('[Tempo] Wrangler error:', error);
    shutdown(1);
  });

  wrangler.on('close', (code) => {
    if (!shuttingDown) {
      console.log(`[Tempo] Wrangler stopped (exit code ${code}).`);
      shutdown(code ?? 0);
    }
  });
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  clearTimeout(debounceTimer);

  console.log('\n[Tempo] Stopping development server...');

  if (wrangler && !wrangler.killed) {
    wrangler.kill();
  }

  process.exitCode = code;
}

async function main() {
  // Build successfully before starting Wrangler.
  const success = await runBuild();

  if (!success) {
    console.error('[Tempo] Fix the build errors before starting development.');
    process.exitCode = 1;
    return;
  }

  startWrangler();

  // Watch the frontend source directory.
  const watcher = watch(
    'src',
    { recursive: true },
    (eventType, filename) => {
      if (!filename || shuttingDown) return;

      const file = filename.toString();

      if (!/\.(tsx?|css)$/.test(file)) return;

      console.log(`[Tempo] Changed: ${file}`);

      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        rebuild();
      }, 250);
    }
  );

  watcher.on('error', (error) => {
    console.error('[Tempo] File watcher error:', error);
    shutdown(1);
  });

  console.log('\n[Tempo] Watching src/ for changes.');
  console.log('[Tempo] Press Ctrl+C to stop.\n');
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

main().catch((error) => {
  console.error(error);
  shutdown(1);
});
