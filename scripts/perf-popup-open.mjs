// Measures how long the RequestKit toolbar popup takes to open, driven through
// the real toolbar action (CDP Extensions.triggerAction), not by navigating a
// tab to the popup URL. Chrome shows the popup bubble only once the document's
// `load` event fires, so `load` below is when the user first sees the popup.
//
// Usage:
//   CHROME=/usr/bin/google-chrome node scripts/perf-popup-open.mjs [options]
//   (On Linux without a display, run under `xvfb-run -a`.)
//
//   --scenario <name>   warm (default) | cold
//   --trials <n>        clicks to time (default 3)
//   --idle <seconds>    idle before each click (default: 40 for cold, else 0)
//   --dist <dir>        unpacked build to load (default ./dist)
//   --url <url>         active tab URL when clicking (default local HTTP page)
//
// Output: one JSON line per click, times in ms since click:
//   target  popup page created        navStart  popup navigation started
//   fcp     first contentful paint    load      load event (bubble shown)
//   ui      first interactive UI rendered
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? def : args[i + 1];
};

const SCENARIO = opt('scenario', 'warm');
const TRIALS = Number(opt('trials', '3'));
const IDLE_S = Number(opt('idle', SCENARIO === 'cold' ? '40' : '0'));
const DIST = path.resolve(opt('dist', 'dist'));
const CHROME =
  process.env.CHROME ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/bin/google-chrome');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Minimal CDP-over-pipe transport (fd 3 write, fd 4 read, \0-delimited JSON).
// Using `--remote-debugging-pipe` is required by modern Chrome for the
// `Extensions.loadUnpacked` and `Extensions.triggerAction` CDP commands.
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

  waitForEvent(event, predicate = () => true, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for CDP event ${event}`));
      }, timeoutMs);
      timer.unref?.();
      const off = this.on(event, (params, sessionId) => {
        if (predicate(params, sessionId)) {
          clearTimeout(timer);
          off();
          resolve({ params, sessionId });
        }
      });
    });
  }
}

async function evaluateInSession(cdp, sessionId, expression) {
  const res = await cdp.send(
    'Runtime.evaluate',
    {
      expression,
      awaitPromise: true,
      returnByValue: true,
    },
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

  const server = http.createServer((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>RequestKit Perf Target</title><p>ok</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const targetUrl = opt('url', `http://127.0.0.1:${port}/`);

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-perf-popup-'));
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
    console.error(`extension ${extId} loaded from ${DIST}`);

    const { targetInfos } = await cdp.send('Target.getTargets');
    let pageTarget = targetInfos.find(
      t => t.type === 'page' && !t.url.startsWith('chrome-extension://')
    );
    if (!pageTarget) {
      const created = await cdp.send('Target.createTarget', { url: targetUrl });
      pageTarget = { targetId: created.targetId };
    }

    const { sessionId: pageSession } = await cdp.send('Target.attachToTarget', {
      targetId: pageTarget.targetId,
      flatten: true,
    });
    await cdp.send('Page.enable', {}, pageSession);
    const loaded = cdp.waitForEvent(
      `${pageSession}:Page.loadEventFired`,
      () => true,
      15000
    );
    await cdp.send('Page.navigate', { url: targetUrl }, pageSession);
    await loaded;
    await sleep(500);

    const { targetInfos: tabTargets } = await cdp.send('Target.getTargets', {
      filter: [{ type: 'tab' }],
    });
    const tabTarget = tabTargets.find(t => t.type === 'tab');
    if (!tabTarget) {
      throw new Error(
        'Could not find Chrome tab target for Extensions.triggerAction'
      );
    }

    const popupUrl = `chrome-extension://${extId}/src/popup/index.html`;

    for (let i = 0; i < TRIALS; i++) {
      if (IDLE_S > 0) {
        console.error(`idle ${IDLE_S}s ...`);
        await sleep(IDLE_S * 1000);
      }

      const { targetInfos: beforeTargets } =
        await cdp.send('Target.getTargets');
      const workerAlive = beforeTargets.some(
        t => t.type === 'service_worker' && t.url.includes(extId)
      );

      const t0 = Date.now();
      const targetPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          offCreated();
          offChanged();
          reject(new Error(`Timed out waiting for popup target ${popupUrl}`));
        }, 15000);
        timer.unref?.();
        const check = params => {
          if (params?.targetInfo?.url === popupUrl) {
            clearTimeout(timer);
            offCreated();
            offChanged();
            resolve(params.targetInfo);
          }
        };
        const offCreated = cdp.on('Target.targetCreated', check);
        const offChanged = cdp.on('Target.targetInfoChanged', check);
      });

      await cdp.send('Extensions.triggerAction', {
        id: extId,
        targetId: tabTarget.targetId,
      });

      const popupTarget = await targetPromise;
      const tTarget = Date.now() - t0;

      const { sessionId: popupSession } = await cdp.send(
        'Target.attachToTarget',
        { targetId: popupTarget.targetId, flatten: true }
      );

      const metrics = await evaluateInSession(
        cdp,
        popupSession,
        `(async () => {
          const nav = () => performance.getEntriesByType('navigation')[0];
          if (!nav() || nav().loadEventEnd === 0) {
            await new Promise(res => {
              if (document.readyState === 'complete') return res();
              window.addEventListener('load', () => setTimeout(res, 0), { once: true });
            });
          }
          const fcp = await new Promise(res => {
            const existing = performance.getEntriesByName('first-contentful-paint')[0];
            if (existing) return res(existing.startTime);
            const po = new PerformanceObserver(list => {
              const entry = list.getEntries().find(e => e.name === 'first-contentful-paint');
              if (entry) {
                po.disconnect();
                res(entry.startTime);
              }
            });
            po.observe({ type: 'paint', buffered: true });
            setTimeout(() => { po.disconnect(); res(0); }, 2000);
          });
          const n = nav();
          return {
            origin: performance.timeOrigin,
            fcp,
            load: n ? n.loadEventEnd : 0,
          };
        })()`
      );

      await evaluateInSession(
        cdp,
        popupSession,
        `(async () => {
          const deadline = Date.now() + 15000;
          while (Date.now() < deadline) {
            if (document.querySelector('[role="switch"]')) return true;
            await new Promise(r => setTimeout(r, 15));
          }
          return false;
        })()`
      );
      const tUi = Date.now() - t0;

      console.log(
        JSON.stringify({
          scenario: SCENARIO,
          trial: i + 1,
          workerAliveBeforeClick: workerAlive,
          target: tTarget,
          navStart: Math.round(metrics.origin - t0),
          fcp: Math.round(metrics.origin + metrics.fcp - t0),
          load: Math.round(metrics.origin + metrics.load - t0),
          ui: tUi,
        })
      );

      await cdp
        .send('Target.closeTarget', { targetId: popupTarget.targetId })
        .catch(() => {});
      await sleep(500);
    }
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
      // Ignore best-effort temp profile cleanup errors
    }
  }
}

main().catch(err => {
  console.error(String(err));
  process.exitCode = 1;
});
