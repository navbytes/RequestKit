// E2E verification for RequestKit in Chrome Incognito ("incognito": "spanning").
// Pre-enables "Allow in Incognito" in the temporary profile's Preferences and
// verifies in real Chrome via CDP:
//   1. chrome.extension.isAllowedIncognitoAccess() === true;
//   2. Visiting a private URL in an incognito window does not leak that URL or
//      hostname into chrome.storage.local (nor into regular Options tabs);
//   3. A declarativeNetRequest header rule created in RequestKit actually injects
//      the configured header on a real HTTP request made from the incognito window.
//
// Usage:
//   CHROME=/usr/bin/google-chrome node scripts/e2e-incognito.mjs
//   (On headless Linux, run under `xvfb-run -a`.)
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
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

// Unpacked Chrome extension IDs are deterministically derived from the path.
const derivedExtId = [
  ...createHash('sha256').update(DIST).digest('hex').slice(0, 32),
]
  .map(c => String.fromCharCode(97 + Number.parseInt(c, 16)))
  .join('');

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

async function main() {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
    throw new Error(
      `No built extension found at ${DIST}; run npm run build first.`
    );
  }

  const results = [];
  const check = (name, pass, detail = '') => {
    results.push(pass);
    console.log(`${pass ? '✓' : '✗'} ${name}${pass ? '' : ` — ${detail}`}`);
  };

  // Record incoming HTTP headers by path so we can assert DNR injection from incognito
  const seenRequests = new Map();
  const server = http.createServer((req, res) => {
    seenRequests.set(req.url || '/', { ...req.headers });
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>Incognito Target</title><p>ok</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const incognitoPrivatePath = '/incognito-private-probe';
  const incognitoVerifyPath = '/incognito-header-verify';
  const incognitoPrivateUrl = `http://127.0.0.1:${port}${incognitoPrivatePath}`;
  const incognitoVerifyUrl = `http://127.0.0.1:${port}${incognitoVerifyPath}`;

  // Pre-seed Preferences so Chrome allows the unpacked extension in Incognito
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'rk-e2e-incognito-')
  );
  fs.mkdirSync(path.join(userDataDir, 'Default'), { recursive: true });
  fs.writeFileSync(
    path.join(userDataDir, 'Default', 'Preferences'),
    JSON.stringify({
      extensions: {
        settings: {
          [derivedExtId]: {
            incognito: true,
          },
        },
      },
    })
  );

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
    'about:blank',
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

    // Open options page in the regular context to drive chrome.* extension APIs
    const { targetId: optionsTargetId } = await cdp.send(
      'Target.createTarget',
      {
        url: `chrome-extension://${extId}/src/options/index.html`,
      }
    );
    const { sessionId: optionsSession } = await cdp.send(
      'Target.attachToTarget',
      { targetId: optionsTargetId, flatten: true }
    );
    await cdp.send('Runtime.enable', {}, optionsSession);
    await cdp.send('Page.enable', {}, optionsSession);
    await sleep(500);
    await evaluateInSession(
      cdp,
      optionsSession,
      `new Promise(res => {
        if (document.readyState === 'complete') return res();
        window.addEventListener('load', () => res(), { once: true });
      })`
    );

    // 1. Verify incognito access is enabled
    const isAllowed = await evaluateInSession(
      cdp,
      optionsSession,
      `chrome.extension.isAllowedIncognitoAccess()`
    );
    check(
      'extension is allowed in incognito',
      isAllowed === true,
      `got ${isAllowed} (extId=${extId}, derived=${derivedExtId})`
    );

    // 2. Open an incognito window to a private URL and ensure no URL leak in storage
    const incWin = await evaluateInSession(
      cdp,
      optionsSession,
      `(async () => {
        const win = await chrome.windows.create({
          incognito: true,
          url: ${JSON.stringify(incognitoPrivateUrl)},
        });
        return { windowId: win.id, tabId: win.tabs?.[0]?.id ?? null };
      })()`
    );

    // Wait for incognito tab to finish loading
    for (let i = 0; i < 20 && !seenRequests.has(incognitoPrivatePath); i++) {
      await sleep(150);
    }
    await sleep(500);

    const storageAfterIncognito = await evaluateInSession(
      cdp,
      optionsSession,
      `(async () => JSON.stringify(await chrome.storage.local.get(null)))()`
    );
    check(
      'incognito tab navigation does not persist URL or hostname to storage',
      !storageAfterIncognito.includes('incognito-private-probe') &&
        !storageAfterIncognito.includes('127.0.0.1'),
      storageAfterIncognito.slice(0, 300)
    );

    // 3. Create an active RequestKit rule targeting 127.0.0.1 and verify header injection in incognito
    const ruleId = 'e2e-incognito-header-rule';
    const dnrCount = await evaluateInSession(
      cdp,
      optionsSession,
      `(async () => {
        const stored = await chrome.storage.local.get(['activeProfile', 'rules']);
        const activeProfile = stored.activeProfile || 'dev-profile';
        const rules = { ...(stored.rules || {}) };
        rules[${JSON.stringify(ruleId)}] = {
          id: ${JSON.stringify(ruleId)},
          name: 'Incognito E2E Header Rule',
          enabled: true,
          profileId: activeProfile,
          priority: 1,
          pattern: {
            protocol: 'http',
            domain: '127.0.0.1',
            port: ${JSON.stringify(String(port))},
            path: '/incognito-header-verify*',
          },
          headers: [
            {
              name: 'X-RequestKit-Incognito',
              value: 'applied-in-spanning',
              operation: 'set',
              target: 'request',
            },
          ],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await chrome.storage.local.set({ rules });
        await chrome.runtime.sendMessage({ type: 'RULES_UPDATED' });
        for (let i = 0; i < 20; i++) {
          const dynamicRules = await chrome.declarativeNetRequest.getDynamicRules();
          if (dynamicRules.length > 0) return dynamicRules.length;
          await new Promise(r => setTimeout(r, 150));
        }
        return (await chrome.declarativeNetRequest.getDynamicRules()).length;
      })()`
    );
    check(
      'service worker registers dynamic DNR rule for active profile',
      dnrCount > 0,
      `dynamicRules.length=${dnrCount}`
    );

    // Navigate the incognito tab to the verification path and inspect server-received headers
    await evaluateInSession(
      cdp,
      optionsSession,
      `(async () => {
        const tabId = ${JSON.stringify(incWin.tabId)};
        if (tabId) {
          await chrome.tabs.update(tabId, { url: ${JSON.stringify(incognitoVerifyUrl)} });
        } else {
          await chrome.windows.create({ incognito: true, url: ${JSON.stringify(incognitoVerifyUrl)} });
        }
      })()`
    );

    for (let i = 0; i < 25 && !seenRequests.has(incognitoVerifyPath); i++) {
      await sleep(150);
    }

    const receivedHeaders = seenRequests.get(incognitoVerifyPath) || {};
    check(
      'DNR rule injects custom request header in incognito spanning mode',
      receivedHeaders['x-requestkit-incognito'] === 'applied-in-spanning',
      JSON.stringify(receivedHeaders)
    );
  } catch (err) {
    check('incognito harness execution', false, String(err));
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
