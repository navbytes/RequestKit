// Shared zero-dep Chrome CDP fixture for Chrome Web Store asset builders.
// Launches headless Chrome with the built extension (dist/) loaded via
// CDP Extensions.loadUnpacked, seeds realistic RequestKit profiles, rules,
// and variables into chrome.storage.local, and exposes helpers for opening
// popup/options views in light or dark theme with a mocked active tab.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DIST = path.resolve('dist');
export const ACTIVE_URL = 'https://api.acme.dev/v2/orders';
export const CHROME_BIN =
  process.env.CHROME_BIN ||
  process.env.CHROME ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : '/usr/bin/google-chrome');

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function findImageMagick() {
  for (const bin of ['magick', 'convert']) {
    try {
      execFileSync(bin, ['-version'], { stdio: 'ignore' });
      return bin;
    } catch {
      // Try next binary
    }
  }
  throw new Error(
    'ImageMagick (magick or convert) is required to build store assets.'
  );
}

// Minimal CDP-over-pipe transport (fd 3 write, fd 4 read, \0-delimited JSON),
// matching scripts/e2e-smoke.mjs and scripts/perf-popup-open.mjs.
export class PipeCDPClient {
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

export async function evaluateInSession(cdp, sessionId, expression) {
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

export function buildSeedData() {
  const now = new Date('2026-12-16T12:00:00.000Z').toISOString();
  const earlier = new Date('2026-12-10T09:30:00.000Z').toISOString();

  const rules = {
    'rule-staging-auth': {
      id: 'rule-staging-auth',
      name: 'Auth: Staging Token',
      description:
        'Attach Bearer token and staging environment tag on API calls',
      enabled: true,
      priority: 100,
      profileId: 'staging-api',
      pattern: {
        protocol: 'https',
        domain: '*.api.acme.dev',
        path: '/v2/*',
      },
      headers: [
        {
          name: 'Authorization',
          value: 'Bearer ${api_token}',
          operation: 'set',
          target: 'request',
        },
        {
          name: 'X-Env',
          value: '${env_name}',
          operation: 'set',
          target: 'request',
        },
      ],
      tags: ['auth', 'staging'],
      createdAt: earlier,
      updatedAt: now,
    },
    'rule-local-cors': {
      id: 'rule-local-cors',
      name: 'CORS: Local Dev',
      description:
        'Allow cross-origin API responses during frontend development',
      enabled: true,
      priority: 80,
      profileId: 'staging-api',
      pattern: {
        protocol: '*',
        domain: '*.acme.dev',
        path: '/*',
      },
      headers: [
        {
          name: 'Access-Control-Allow-Origin',
          value: '*',
          operation: 'set',
          target: 'response',
        },
        {
          name: 'Access-Control-Allow-Headers',
          value: 'Authorization, Content-Type',
          operation: 'set',
          target: 'response',
        },
      ],
      tags: ['cors', 'api'],
      createdAt: earlier,
      updatedAt: now,
    },
    'rule-custom-ua': {
      id: 'rule-custom-ua',
      name: 'Custom User-Agent',
      description: 'Simulate QA mobile client on Acme v2 API endpoints',
      enabled: true,
      priority: 60,
      profileId: 'staging-api',
      pattern: {
        protocol: 'https',
        domain: 'api.acme.dev',
        path: '/v2/*',
      },
      headers: [
        {
          name: 'User-Agent',
          value: 'RequestKit-QA/2.4 (Staging)',
          operation: 'set',
          target: 'request',
        },
      ],
      tags: ['qa', 'ua'],
      createdAt: earlier,
      updatedAt: now,
    },
    'rule-strip-tracking': {
      id: 'rule-strip-tracking',
      name: 'Strip X-Powered-By',
      description: 'Remove server fingerprint and telemetry response headers',
      enabled: false,
      priority: 40,
      profileId: 'staging-api',
      pattern: {
        protocol: '*',
        domain: '*.acme.dev',
        path: '/*',
      },
      headers: [
        {
          name: 'X-Powered-By',
          value: '',
          operation: 'remove',
          target: 'response',
        },
      ],
      tags: ['privacy', 'cleanup'],
      createdAt: earlier,
      updatedAt: now,
    },
    'rule-dev-trace': {
      id: 'rule-dev-trace',
      name: 'Inject Distributed Trace ID',
      description: 'Attach per-request correlation ID and debug mode header',
      enabled: true,
      priority: 90,
      profileId: 'dev-profile',
      pattern: {
        protocol: '*',
        domain: '*.acme.dev',
        path: '/*',
      },
      headers: [
        {
          name: 'X-Trace-Id',
          value: '${trace_id}',
          operation: 'set',
          target: 'request',
        },
        {
          name: 'X-Debug-Mode',
          value: 'true',
          operation: 'set',
          target: 'request',
        },
      ],
      tags: ['debug', 'tracing'],
      createdAt: earlier,
      updatedAt: now,
    },
    'rule-dev-gateway': {
      id: 'rule-dev-gateway',
      name: 'Local API Gateway Key',
      description: 'Forward local developer token to localhost services',
      enabled: true,
      priority: 75,
      profileId: 'dev-profile',
      pattern: {
        protocol: 'http',
        domain: 'localhost',
        path: '/api/*',
      },
      headers: [
        {
          name: 'X-Api-Key',
          value: '${api_token}',
          operation: 'set',
          target: 'request',
        },
      ],
      tags: ['dev', 'auth'],
      createdAt: earlier,
      updatedAt: now,
    },
    'rule-cors-debug': {
      id: 'rule-cors-debug',
      name: 'Permissive Preflight CORS',
      description: 'Unblock local frontend preflight requests on staging APIs',
      enabled: true,
      priority: 95,
      profileId: 'cors-debug',
      pattern: {
        protocol: '*',
        domain: '*.acme.dev',
        path: '/*',
      },
      headers: [
        {
          name: 'Access-Control-Allow-Origin',
          value: '*',
          operation: 'set',
          target: 'response',
        },
        {
          name: 'Access-Control-Allow-Credentials',
          value: 'true',
          operation: 'set',
          target: 'response',
        },
      ],
      tags: ['cors', 'preflight'],
      createdAt: earlier,
      updatedAt: now,
    },
  };

  const profiles = {
    'staging-api': {
      id: 'staging-api',
      name: 'Staging API',
      description: 'Staging auth token, env tags, and CORS headers',
      color: '#f59e0b',
      environment: 'staging',
      rules: [
        'rule-staging-auth',
        'rule-local-cors',
        'rule-custom-ua',
        'rule-strip-tracking',
      ],
      enabled: true,
      isDefault: false,
      createdAt: earlier,
      updatedAt: now,
    },
    'dev-profile': {
      id: 'dev-profile',
      name: 'Development',
      description: 'Local development overrides and trace headers',
      color: '#10b981',
      environment: 'development',
      rules: ['rule-dev-trace', 'rule-dev-gateway'],
      enabled: false,
      isDefault: true,
      createdAt: earlier,
      updatedAt: now,
    },
    'cors-debug': {
      id: 'cors-debug',
      name: 'CORS Debug',
      description: 'Cross-origin preflight headers for local testing',
      color: '#8b5cf6',
      environment: 'custom',
      rules: ['rule-cors-debug'],
      enabled: false,
      isDefault: false,
      createdAt: earlier,
      updatedAt: now,
    },
  };

  const variables = {
    global: {
      'var-api-token': {
        id: 'var-api-token',
        name: 'api_token',
        value: 'rk_staging_9f8a7c6e5d4b3a21',
        scope: 'global',
        description: 'Bearer API token for Acme staging & dev endpoints',
        isSecret: true,
        enabled: true,
        tags: ['auth', 'api'],
        metadata: {
          createdAt: earlier,
          updatedAt: now,
          usageCount: 18,
        },
      },
      'var-env-name': {
        id: 'var-env-name',
        name: 'env_name',
        value: 'staging',
        scope: 'global',
        description: 'Target deployment environment injected via X-Env',
        isSecret: false,
        enabled: true,
        tags: ['env', 'routing'],
        metadata: {
          createdAt: earlier,
          updatedAt: now,
          usageCount: 12,
        },
      },
      'var-trace-id': {
        id: 'var-trace-id',
        name: 'trace_id',
        value: '${uuid()}',
        scope: 'global',
        description:
          'Dynamic UUID v4 generated for distributed request tracing',
        isSecret: false,
        enabled: true,
        tags: ['debug', 'tracing'],
        metadata: {
          createdAt: earlier,
          updatedAt: now,
          usageCount: 24,
        },
      },
      'var-client-version': {
        id: 'var-client-version',
        name: 'client_version',
        value: '2.4.0-staging',
        scope: 'global',
        description: 'Client build version sent in X-Client-Version headers',
        isSecret: false,
        enabled: true,
        tags: ['qa', 'release'],
        metadata: {
          createdAt: earlier,
          updatedAt: now,
          usageCount: 9,
        },
      },
      'var-tenant-id': {
        id: 'var-tenant-id',
        name: 'tenant_id',
        value: 'acme_enterprise_01',
        scope: 'global',
        description: 'Multi-tenant organization header for staging tests',
        isSecret: false,
        enabled: true,
        tags: ['api', 'staging'],
        metadata: {
          createdAt: earlier,
          updatedAt: now,
          usageCount: 15,
        },
      },
    },
    profiles: {
      'staging-api': {
        'var-staging-region': {
          id: 'var-staging-region',
          name: 'staging_region',
          value: 'us-west-2',
          scope: 'profile',
          profileId: 'staging-api',
          description: 'Cluster region override for the Staging API profile',
          isSecret: false,
          enabled: true,
          tags: ['staging', 'region'],
          metadata: {
            createdAt: earlier,
            updatedAt: now,
            usageCount: 7,
          },
        },
      },
      'dev-profile': {
        'var-local-port': {
          id: 'var-local-port',
          name: 'local_port',
          value: '8080',
          scope: 'profile',
          profileId: 'dev-profile',
          description: 'Local API gateway port for development profile',
          isSecret: false,
          enabled: true,
          tags: ['dev', 'local'],
          metadata: {
            createdAt: earlier,
            updatedAt: now,
            usageCount: 5,
          },
        },
      },
    },
    rules: {},
  };

  const settings = {
    enabled: true,
    debugMode: false,
    logLevel: 'info',
    notifications: {
      enabled: false,
      showRuleMatches: false,
      showErrors: true,
      showUpdates: false,
    },
    ui: {
      theme: 'auto',
      compactMode: false,
      showAdvancedOptions: false,
      defaultTab: 'rules',
    },
    performance: {
      maxRules: 5000,
      cacheTimeout: 300000,
      enableMetrics: true,
    },
    backup: {
      autoBackup: true,
      backupInterval: 24,
      maxBackups: 5,
    },
    security: {
      requireConfirmation: false,
      allowExternalImport: true,
      validatePatterns: true,
    },
  };

  return {
    __requestkit_sync_migrated_v1: true,
    rules,
    profiles,
    activeProfile: 'staging-api',
    variables,
    settings,
    stats: {},
    profileStats: {},
    templates: {},
  };
}

export async function launchChrome({
  loadExtension = false,
  windowSize = '1280,900',
} = {}) {
  if (loadExtension && !fs.existsSync(path.join(DIST, 'manifest.json'))) {
    throw new Error(
      `No built extension found at ${DIST}; run npm run build first.`
    );
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-store-'));
  const chromeArgs = [
    '--headless=new',
    '--remote-debugging-pipe',
    ...(loadExtension ? ['--enable-unsafe-extension-debugging'] : []),
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--allow-file-access-from-files',
    '--hide-scrollbars',
    '--font-render-hinting=none',
    `--window-size=${windowSize}`,
    ...(process.platform === 'linux'
      ? ['--no-sandbox', '--disable-dev-shm-usage']
      : []),
    'about:blank',
  ];

  const proc = spawn(CHROME_BIN, chromeArgs, {
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
  });
  const cdp = new PipeCDPClient(proc.stdio[3], proc.stdio[4]);

  let extId = null;
  if (loadExtension) {
    await cdp.send('Target.setDiscoverTargets', { discover: true });
    const loaded = await cdp.send('Extensions.loadUnpacked', { path: DIST });
    extId = loaded.id;

    for (let i = 0; i < 30; i++) {
      const { targetInfos } = await cdp.send('Target.getTargets');
      if (
        targetInfos.some(
          t => t.type === 'service_worker' && t.url.includes(extId)
        )
      ) {
        break;
      }
      await sleep(100);
    }
  }

  const close = async () => {
    proc.kill('SIGTERM');
    await new Promise(resolve => {
      const t = setTimeout(resolve, 2500);
      t.unref?.();
      proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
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
  };

  return { cdp, extId, close };
}

export async function openPage(
  cdp,
  url,
  {
    width = 1280,
    height = 800,
    scale = 1,
    theme = null,
    initScript = null,
  } = {}
) {
  const { targetId } = await cdp.send('Target.createTarget', {
    url: 'about:blank',
  });
  const { sessionId } = await cdp.send('Target.attachToTarget', {
    targetId,
    flatten: true,
  });

  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: scale, mobile: false },
    sessionId
  );

  if (theme) {
    await cdp.send(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-color-scheme', value: theme }] },
      sessionId
    );
  }

  if (initScript) {
    await cdp.send(
      'Page.addScriptToEvaluateOnNewDocument',
      { source: initScript },
      sessionId
    );
  }

  const loadPromise = new Promise(resolve => {
    const off = cdp.on(`${sessionId}:Page.loadEventFired`, () => {
      off();
      resolve();
    });
  });

  await cdp.send('Page.navigate', { url }, sessionId);
  await loadPromise;
  await evaluateInSession(
    cdp,
    sessionId,
    'document.fonts ? document.fonts.ready.then(() => true) : true'
  );

  const page = {
    targetId,
    sessionId,
    cdp,
    eval: expr => evaluateInSession(cdp, sessionId, expr),
    async waitFor(expr, timeoutMs = 10000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const value = await evaluateInSession(cdp, sessionId, expr);
        if (value) return value;
        await sleep(50);
      }
      throw new Error(`Timed out waiting for condition: ${expr}`);
    },
    async screenshot(filePath) {
      const { data } = await cdp.send(
        'Page.captureScreenshot',
        { format: 'png' },
        sessionId
      );
      fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
    },
    async mouseMove(x, y) {
      await cdp.send(
        'Input.dispatchMouseEvent',
        { type: 'mouseMoved', x, y, button: 'none', buttons: 0 },
        sessionId
      );
    },
    async mouseDown(x, y) {
      await cdp.send(
        'Input.dispatchMouseEvent',
        {
          type: 'mousePressed',
          x,
          y,
          button: 'left',
          buttons: 1,
          clickCount: 1,
        },
        sessionId
      );
    },
    async mouseUp(x, y) {
      await cdp.send(
        'Input.dispatchMouseEvent',
        {
          type: 'mouseReleased',
          x,
          y,
          button: 'left',
          buttons: 0,
          clickCount: 1,
        },
        sessionId
      );
    },
    async clickAt(x, y) {
      await page.mouseDown(x, y);
      await sleep(70);
      await page.mouseUp(x, y);
    },
    async close() {
      await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    },
  };

  return page;
}

export async function launchFixture() {
  const { cdp, extId, close } = await launchChrome({ loadExtension: true });

  // Wait for first-install initialization to finish before seeding fixture data
  const seedUrl = `chrome-extension://${extId}/src/options/index.html`;
  const reseed = async () => {
    const seedPage = await openPage(cdp, seedUrl, {
      width: 600,
      height: 400,
      scale: 1,
    });
    try {
      await sleep(600);
      const data = buildSeedData();
      await seedPage.eval(`(async () => {
        await chrome.storage.local.clear();
        await chrome.storage.local.set(${JSON.stringify(data)});
        try {
          await chrome.runtime.sendMessage({ type: 'RULES_UPDATED' });
        } catch {}
        return true;
      })()`);
      await sleep(300);
    } finally {
      await seedPage.close();
    }
  };

  await reseed();

  const mockActiveTabScript = `(() => {
    const mockTab = {
      id: 101,
      url: ${JSON.stringify(ACTIVE_URL)},
      title: 'Acme API — Orders v2',
      active: true,
      windowId: 1,
      incognito: false,
    };
    const origQuery = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = function(queryInfo, callback) {
      if (queryInfo && queryInfo.active) {
        if (typeof callback === 'function') {
          callback([mockTab]);
          return;
        }
        return Promise.resolve([mockTab]);
      }
      return origQuery(queryInfo, callback);
    };
  })();`;

  const open = async (
    relPath,
    { theme = 'light', width = 384, height = 560, scale = 2, hash = '' } = {}
  ) => {
    const url = `chrome-extension://${extId}/${relPath}${hash ? `#${hash}` : ''}`;
    const page = await openPage(cdp, url, {
      width,
      height,
      scale,
      theme,
      initScript: mockActiveTabScript,
    });
    return page;
  };

  const openPopup = async (theme = 'light') => {
    const page = await open('src/popup/index.html', {
      theme,
      width: 384,
      height: 560,
      scale: 2,
    });
    await page.waitFor(
      `Boolean(document.querySelector('[role="switch"]') && document.body.innerText.includes('Staging API'))`
    );
    await sleep(350);
    return page;
  };

  const openOptions = async (tab = 'rules', theme = 'light') => {
    const page = await open('src/options/index.html', {
      theme,
      width: 1280,
      height: 800,
      scale: 2,
      hash: tab,
    });
    await page.waitFor(
      `Boolean(document.body.innerText.includes('RequestKit') && !document.querySelector('.spinner'))`
    );
    await sleep(600);
    return page;
  };

  return {
    cdp,
    extId,
    reseed,
    open,
    openPopup,
    openOptions,
    close,
  };
}
