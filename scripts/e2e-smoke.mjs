// Smoke E2E test for the built RequestKit extension in real Chrome via CDP.
// Loads `dist/` via Extensions.loadUnpacked, opens the popup and options pages,
// checks for zero uncaught runtime/console errors, verifies interactive popup
// controls (including persisting disabled state), and checks dynamic manifest version.
//
// Usage:
//   CHROME=/usr/bin/google-chrome node scripts/e2e-smoke.mjs
//   (On headless Linux, run under `xvfb-run -a`.)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const DIST = path.resolve('dist');
const CHROME =
  process.env.CHROME ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/bin/google-chrome');

const sleep = ms => new Promise(r => setTimeout(r, ms));

class PipeCDPClient {
  constructor(writeStream, readStream) {
    this.writeStream = writeStream;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.buffer = '';

    readStream.setEncoding('utf8');
    readStream.on('data', chunk => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\0')) !== -1) {
        const raw = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 1);
        if (!raw) continue;
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          continue;
        }
        if (msg.id) {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            if (msg.error) {
              entry.reject(
                new Error(
                  `${entry.method}: ${msg.error.message || 'CDP error'}`
                )
              );
            } else {
              entry.resolve(msg.result);
            }
          }
        } else if (msg.method) {
          const key = msg.sessionId
            ? `${msg.sessionId}:${msg.method}`
            : msg.method;
          for (const fn of this.listeners.get(key) || []) fn(msg.params);
          for (const fn of this.listeners.get(msg.method) || [])
            fn(msg.params, msg.sessionId);
        }
      }
    });
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = sessionId
      ? { id, method, params, sessionId }
      : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.writeStream.write(`${JSON.stringify(payload)}\0`);
    });
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }
}

async function evaluateInSession(cdp, sessionId, expression) {
  const res = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId
  );
  if (res.exceptionDetails) {
    throw new Error(
      res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Evaluation failed'
    );
  }
  return res.result?.value;
}

async function openAndAttach(cdp, url) {
  const { targetId } = await cdp.send('Target.createTarget', { url });
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId,
    flatten: true,
  });

  const errors = [];
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Page.enable', {}, sessionId);

  const offException = cdp.on(
    `${sessionId}:Runtime.exceptionThrown`,
    params => {
      errors.push(
        params.exceptionDetails?.exception?.description ||
          params.exceptionDetails?.text ||
          'Uncaught exception'
      );
    }
  );
  const offConsole = cdp.on(`${sessionId}:Runtime.consoleAPICalled`, params => {
    if (params.type === 'error') {
      const text = (params.args || [])
        .map(a => a.value ?? a.description ?? '')
        .join(' ');
      errors.push(`console.error: ${text}`);
    }
  });

  await evaluateInSession(
    cdp,
    sessionId,
    `new Promise(res => {
      if (document.readyState === 'complete') return res();
      window.addEventListener('load', () => res(), { once: true });
    })`
  );

  return {
    targetId,
    sessionId,
    errors,
    close: async () => {
      offException();
      offConsole();
      await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    },
  };
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
    throw new Error(
      `No built extension found at ${DIST}; run npm run build first.`
    );
  }

  const manifest = JSON.parse(
    fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8')
  );

  const results = [];
  const check = (name, pass, detail = '') => {
    results.push(pass);
    console.log(`${pass ? '✓' : '✗'} ${name}${pass ? '' : ` — ${detail}`}`);
  };

  const server = http.createServer((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>Smoke Target</title><p>ok</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const targetUrl = `http://127.0.0.1:${server.address().port}/`;

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-e2e-smoke-'));
  const chromeArgs = [
    '--remote-debugging-pipe',
    '--enable-unsafe-extension-debugging',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1280,900',
    ...(process.platform === 'linux'
      ? ['--no-sandbox', '--disable-dev-shm-usage']
      : []),
    targetUrl,
  ];

  const proc = spawn(CHROME, chromeArgs, {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
  });
  const cdp = new PipeCDPClient(proc.stdio[3], proc.stdio[4]);

  try {
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    const { id: extId } = await cdp.send('Extensions.loadUnpacked', {
      path: DIST,
    });
    check('loaded unpacked extension from dist/', Boolean(extId), extId);

    // Wait briefly for MV3 service worker registration
    let workerTarget = null;
    for (let i = 0; i < 20; i++) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      workerTarget = targetInfos.find(
        t => t.type === 'service_worker' && t.url.includes(extId)
      );
      if (workerTarget) break;
      await sleep(150);
    }
    check(
      'background service worker is registered',
      Boolean(workerTarget),
      'service_worker target not found'
    );

    // 1. Open popup and verify UI + toggle persistence
    const popupUrl = `chrome-extension://${extId}/src/popup/index.html`;
    const popup = await openAndAttach(cdp, popupUrl);
    const popupState = await evaluateInSession(
      cdp,
      popup.sessionId,
      `(async () => {
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          const sw = document.querySelector('[role="switch"]');
          if (sw) {
            const buttons = [...document.querySelectorAll('button')];
            const themeBtn = buttons.find(b => (b.getAttribute('aria-label') || '').toLowerCase().includes('theme'));
            const optionsBtn = buttons.find(b => (b.getAttribute('aria-label') || '').toLowerCase().includes('option'));
            return {
              found: true,
              ariaChecked: sw.getAttribute('aria-checked'),
              hasThemeAria: Boolean(themeBtn),
              hasOptionsAria: Boolean(optionsBtn),
              text: document.body.innerText.slice(0, 300),
            };
          }
          await new Promise(r => setTimeout(r, 50));
        }
        return { found: false, text: document.body.innerText.slice(0, 300) };
      })()`
    );

    check(
      'popup renders interactive switch and RequestKit header',
      popupState.found && popupState.text.includes('RequestKit'),
      JSON.stringify(popupState)
    );
    check(
      'popup header icon buttons have accessible aria-labels',
      popupState.hasThemeAria && popupState.hasOptionsAria,
      JSON.stringify(popupState)
    );
    check(
      'popup renders with zero runtime/console errors',
      popup.errors.length === 0,
      popup.errors.join('; ')
    );

    // Click toggle to disable and reopen popup to ensure `enabled: false` persists
    await evaluateInSession(
      cdp,
      popup.sessionId,
      `document.querySelector('[role="switch"]').click()`
    );
    await sleep(500);
    await popup.close();

    const popup2 = await openAndAttach(cdp, popupUrl);
    const reopenedState = await evaluateInSession(
      cdp,
      popup2.sessionId,
      `(async () => {
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          const sw = document.querySelector('[role="switch"]');
          if (sw) {
            return {
              ariaChecked: sw.getAttribute('aria-checked'),
              errors: window.__errors || [],
            };
          }
          await new Promise(r => setTimeout(r, 50));
        }
        return { ariaChecked: null };
      })()`
    );
    check(
      'popup preserves disabled state (enabled === false) after reopen',
      reopenedState.ariaChecked === 'false',
      JSON.stringify(reopenedState)
    );
    check(
      'reopened popup has zero runtime/console errors',
      popup2.errors.length === 0,
      popup2.errors.join('; ')
    );
    await popup2.close();

    // 2. Open options page and verify clean render + Help/About dynamic version
    const optionsUrl = `chrome-extension://${extId}/src/options/index.html`;
    const options = await openAndAttach(cdp, optionsUrl);
    const optionsState = await evaluateInSession(
      cdp,
      options.sessionId,
      `(async () => {
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          const text = document.body.innerText || '';
          if (text.includes('RequestKit')) {
            return {
              loaded: true,
              manifestVersion: chrome.runtime.getManifest().version,
              textSample: text.slice(0, 300),
            };
          }
          await new Promise(r => setTimeout(r, 50));
        }
        return { loaded: false, textSample: (document.body.innerText || '').slice(0, 300) };
      })()`
    );

    check(
      'options page renders cleanly',
      optionsState.loaded,
      JSON.stringify(optionsState)
    );
    check(
      'options page reads dynamic manifest version',
      optionsState.manifestVersion === manifest.version,
      `${optionsState.manifestVersion} !== ${manifest.version}`
    );
    check(
      'options page renders with zero runtime/console errors',
      options.errors.length === 0,
      options.errors.join('; ')
    );
    await options.close();
  } catch (err) {
    check('smoke harness execution', false, String(err));
  } finally {
    proc.kill('SIGTERM');
    await new Promise(resolve => {
      const t = setTimeout(resolve, 1500);
      t.unref?.();
      proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
    server.close();
    try {
      fs.rmSync(userDataDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    } catch {
      // Ignore cleanup errors
    }
  }

  process.exit(results.every(Boolean) && results.length > 0 ? 0 : 1);
}

main().catch(err => {
  console.error(String(err));
  process.exit(1);
});
