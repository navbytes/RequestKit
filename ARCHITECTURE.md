# RequestKit Architecture

RequestKit is a Manifest V3 Chrome extension for modifying HTTP request and response headers with wildcard URL patterns, environment profiles, dynamic variables, and a DevTools inspector panel.

## Stack

- **UI**: Preact 10 + TypeScript + Tailwind CSS 3 + `lucide-preact`
- **Build**: Vite 8 (multi-entry ESM bundle: popup, options, devtools, panel, service worker)
- **Validation**: Zod (loaded only in Options / import-export paths, never in the popup startup bundle)
- **Tests & Quality**: Vitest + Testing Library, ESLint + Prettier + Lefthook, zero-dep Chrome CDP E2E & popup-latency scripts

## Extension Surfaces

| Surface                   | Entry                                                               | Purpose                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Background Service Worker | `src/background/service-worker.ts`                                  | Hydrates state on wake, syncs `declarativeNetRequest` dynamic rules, manages toolbar badge, context menus, and DevTools status             |
| Toolbar Popup             | `src/popup/index.html` → `src/popup/boot.ts` → `src/popup/main.tsx` | Fast-opening (`384px × 560px`) quick toggle, profile switcher, active-tab rule list, and lazy-loaded Quick Rule Creator / Template Browser |
| Options Page              | `src/options/index.html` → `src/options/main.tsx`                   | Full rule editor, profile management, variable scoping, ModHeader/JSON import-export, settings, and Help & About                           |
| DevTools Panel            | `src/devtools/devtools.html` + `src/devtools/panel.html`            | Inspects network requests, shows which rules matched, and displays resolved variable values                                                |

## Core MV3 Invariants

### 1. Service Worker Cold-Start Hydration (`src/background/service-worker.ts`)

MV3 service workers are terminated after ~30 seconds of idle time. RequestKit registers all Chrome event listeners (`onInstalled`, `onStartup`, `onMessage`, `tabs.onUpdated`, `tabs.onActivated`, `windows.onFocusChanged`, `storage.onChanged`, `contextMenus.onClicked`) synchronously at top level and guards every handler behind a memoized `ensureInitialized()` promise. On wake, `ensureInitialized()` reloads `rules`, `profiles`, `activeProfile`, `settings`, `isEnabled`, `globalVariables`, and `profileVariables` from storage so cold wakes never drop state or overwrite user settings.

### 2. Single-Flight Coalesced DNR Sync (`src/background/services/chrome-rules-converter.ts`)

Concurrent `storage.onChanged` and `RULES_UPDATED` events can race on `chrome.declarativeNetRequest.updateDynamicRules()` rule IDs. Dynamic rule updates are serialized through a single-flight coalesced queue so at most one Chrome DNR update runs at a time and any queued changes coalesce into one trailing sync.

- `operation: 'remove'` header entries omit the `value` property (required by Chrome DNR schema).
- `buildUrlFilter()` supports `protocol`, `domain`, `port`, `path`, and `query` wildcards.
- Dynamic rule cap defaults to Chrome's `MAX_DYNAMIC_RULES` (`5000`).

### 3. Coalesced Toolbar Badge (`src/background/services/badge-manager.ts`)

Badge counts filter rules by the active profile (`activeProfile`) and match against the active tab's `http(s)://` URL. When the extension is disabled (`OFF`), per-tab badges are cleared so stale counts never mask the global `OFF` badge. Rapid tab/window events coalesce through a single pending timer, and `chrome.tabs.get()` calls are guarded against closed tabs and non-`http(s)://` URLs.

### 4. Local Storage, One-Time Sync Migration & Retries (`src/shared/utils/chrome-api/storage.ts`)

Rules, profiles, variables, stats, and settings are stored in `chrome.storage.local` rather than `chrome.storage.sync` to avoid the 8,192-byte per-item sync quota and to keep auth headers/tokens local to the browser.

- On first access after upgrade, `ensureSyncMigrated()` checks a sentinel key (`__requestkit_sync_migrated_v1`) and transparently migrates any legacy data found in `chrome.storage.sync` into `chrome.storage.local`.
- All `chrome.storage` reads and writes use bounded exponential backoff retries (`[50, 200, 500]` ms) for transient MV3 wake errors while failing immediately on quota errors.

### 5. Deferred Popup Boot & Minimal Startup Bundle (`src/popup/`)

Chrome only displays the toolbar popup bubble after the popup document's `load` event fires.

- `src/popup/index.html` inlines a fixed `384px × 560px` light/dark placeholder canvas and loads a tiny `src/popup/boot.ts` (~0.5 kB) that defers `import('./main')` until `window.load` fires.
- `vite.config.ts` disables Vite's modulepreload polyfill (`build.modulePreload: { polyfill: false }`).
- Popup components avoid barrel imports that drag in Zod, template catalogs, or the 75-icon `Icon.tsx` map; `QuickRuleCreator` and `TemplateBrowser` are lazy-loaded on demand.
- Initial popup data (`GET_STATUS`, active tab, rules, profiles) loads in parallel via `Promise.all`.

### 6. Incognito Spanning Mode & Privacy Guards

`manifest.json` explicitly declares `"incognito": "spanning"`. Dynamic DNR rules apply across regular and incognito windows when the user enables "Allow in Incognito", while UI and background surfaces guard against persisting incognito browsing context:

- `openAdvancedRuleCreator` and `ContextMenuManager` never pass an incognito tab's URL into a regular Options tab.
- DevTools `FilterService` and `useRegexSearch` detect incognito inspected tabs and skip writing presets or search history to `localStorage`.

## Verification & Benchmarks

- **Unit & Strict Locale Parity Tests**: `npm test` (Vitest, including on-disk `_locales/*/messages.json` key, placeholder, and CWS 132-char description checks)
- **Type Check & Lint**: `npm run type-check`, `npm run lint`, `npm run format:check`
- **Production Build**: `npm run build` (CI enforces 350 KB max JS chunk budget and zero `.map` / `.vite` artifacts)
- **Real Chrome Smoke E2E**: `xvfb-run -a npm run e2e:smoke`
- **Real Chrome Incognito E2E**: `xvfb-run -a npm run e2e:incognito`
- **Toolbar-Click Popup Open Benchmark**: `xvfb-run -a npm run perf:popup`
- **Chrome Web Store Publishing**: `.github/workflows/publish-cws.yml` (manual `workflow_dispatch`, CWS API v2 direct RS256 JWT minting behind `environment: chrome-web-store`)
