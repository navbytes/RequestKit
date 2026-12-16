import { act, renderHook } from '@testing-library/preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DevToolsHandler } from '@/background/handlers/devtools-handler';
import { ChromeRulesConverter } from '@/background/services/chrome-rules-converter';
import { DEFAULT_SETTINGS, STORAGE_KEYS } from '@/config/constants';
import { usePopupActions } from '@/popup/components/PopupApp/hooks/usePopupActions';
import { useQuickRuleCreator } from '@/popup/components/QuickRuleCreator/hooks/useQuickRuleCreator';
import { useTemplateBrowser } from '@/popup/components/TemplateBrowser/hooks/useTemplateBrowser';
import type { HeaderRule } from '@/shared/types/rules';
import type { ExtensionSettings } from '@/shared/types/storage';
import type { VariableContext } from '@/shared/types/variables';
import {
  StorageApi,
  withStorageRetry,
} from '@/shared/utils/chrome-api/storage';

const baseContext: VariableContext = {
  systemVariables: [],
  globalVariables: [],
  profileVariables: [],
  ruleVariables: [],
  profileId: 'dev-profile',
};

describe('Wave 1 Reliability Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    StorageApi.resetMigrationStateForTests();
  });

  describe('ChromeRulesConverter DNR fixes', () => {
    it('omits the value property on remove operations for request and response headers', async () => {
      const rules: Record<string, HeaderRule> = {
        r1: {
          id: 'r1',
          name: 'Remove headers',
          enabled: true,
          profileId: 'dev-profile',
          pattern: {
            protocol: 'https',
            domain: 'api.example.com',
            path: '/v1',
          },
          headers: [
            {
              name: 'X-Powered-By',
              value: '',
              operation: 'remove',
              target: 'response',
            },
            {
              name: 'X-Debug',
              value: 'should-be-omitted',
              operation: 'remove',
              target: 'request',
            },
            {
              name: 'X-Custom',
              value: 'keep-me',
              operation: 'set',
              target: 'request',
            },
          ],
          priority: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      };

      const converted =
        await ChromeRulesConverter.convertToDeclarativeNetRequestRules(
          rules,
          'dev-profile',
          baseContext,
          DEFAULT_SETTINGS as ExtensionSettings
        );

      expect(converted).toHaveLength(1);
      const reqRemove = converted[0]?.action.requestHeaders?.find(
        h => h.header === 'X-Debug'
      );
      const reqSet = converted[0]?.action.requestHeaders?.find(
        h => h.header === 'X-Custom'
      );
      const resRemove = converted[0]?.action.responseHeaders?.find(
        h => h.header === 'X-Powered-By'
      );

      expect(reqRemove).toEqual({ header: 'X-Debug', operation: 'remove' });
      expect('value' in (reqRemove as object)).toBe(false);

      expect(resRemove).toEqual({
        header: 'X-Powered-By',
        operation: 'remove',
      });
      expect('value' in (resRemove as object)).toBe(false);

      expect(reqSet).toEqual({
        header: 'X-Custom',
        operation: 'set',
        value: 'keep-me',
      });
    });

    it('includes port and query in buildUrlFilter()', () => {
      expect(
        ChromeRulesConverter.buildUrlFilter({
          protocol: 'http',
          domain: 'localhost',
          port: '8080',
          path: '/api',
        })
      ).toBe('http://localhost:8080/api*');

      expect(
        ChromeRulesConverter.buildUrlFilter({
          protocol: 'https',
          domain: 'api.example.com',
          path: '/v1/users',
          query: 'debug=1',
        })
      ).toBe('https://api.example.com/v1/users?debug=1*');

      expect(
        ChromeRulesConverter.buildUrlFilter({
          protocol: '*',
          domain: '*.example.com',
          port: '8443',
          path: '/*',
          query: '?env=staging*',
        })
      ).toBe('*://*.example.com:8443/*?env=staging*');
    });

    it('supports more than 100 dynamic rules with default settings', async () => {
      const manyRules: Record<string, HeaderRule> = {};
      for (let i = 0; i < 125; i++) {
        manyRules[`rule_${i}`] = {
          id: `rule_${i}`,
          name: `Rule ${i}`,
          enabled: true,
          profileId: 'dev-profile',
          pattern: { domain: `s${i}.example.com`, path: '/*' },
          headers: [
            {
              name: 'X-Test',
              value: String(i),
              operation: 'set',
              target: 'request',
            },
          ],
          priority: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      }

      await ChromeRulesConverter.updateDynamicRules(
        true,
        manyRules,
        'dev-profile',
        baseContext,
        DEFAULT_SETTINGS as ExtensionSettings
      );

      expect(
        chrome.declarativeNetRequest.updateDynamicRules
      ).toHaveBeenCalledTimes(1);
      const callArg = vi.mocked(chrome.declarativeNetRequest.updateDynamicRules)
        .mock.calls[0]?.[0];
      expect(callArg?.addRules).toHaveLength(125);
    });

    it('serializes concurrent updateDynamicRules calls without overlapping', async () => {
      let activeCalls = 0;
      let maxConcurrent = 0;

      vi.mocked(
        chrome.declarativeNetRequest.updateDynamicRules
      ).mockImplementation(async () => {
        activeCalls++;
        maxConcurrent = Math.max(maxConcurrent, activeCalls);
        await new Promise(resolve => setTimeout(resolve, 20));
        activeCalls--;
      });

      const makeRuleSet = (val: string): Record<string, HeaderRule> => ({
        r1: {
          id: 'r1',
          name: 'Rule 1',
          enabled: true,
          profileId: 'dev-profile',
          pattern: { domain: 'example.com' },
          headers: [
            { name: 'X-Val', value: val, operation: 'set', target: 'request' },
          ],
          priority: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });

      await Promise.all([
        ChromeRulesConverter.updateDynamicRules(
          true,
          makeRuleSet('1'),
          'dev-profile',
          baseContext,
          DEFAULT_SETTINGS as ExtensionSettings
        ),
        ChromeRulesConverter.updateDynamicRules(
          true,
          makeRuleSet('2'),
          'dev-profile',
          baseContext,
          DEFAULT_SETTINGS as ExtensionSettings
        ),
        ChromeRulesConverter.updateDynamicRules(
          true,
          makeRuleSet('3'),
          'dev-profile',
          baseContext,
          DEFAULT_SETTINGS as ExtensionSettings
        ),
      ]);

      expect(maxConcurrent).toBe(1);
      // Coalesces intermediate updates: first ('1') + latest ('3')
      expect(
        chrome.declarativeNetRequest.updateDynamicRules
      ).toHaveBeenCalledTimes(2);
    });
  });

  describe('Popup enabled=false state & profileId assignment', () => {
    it('preserves enabled === false in usePopupActions.loadInitialData()', async () => {
      vi.mocked(chrome.runtime.sendMessage).mockImplementation(
        async (message: unknown) => {
          const msg = message as { type: string };
          if (msg.type === 'GET_STATUS') return { enabled: false };
          if (msg.type === 'GET_PROFILES') {
            return { profiles: [], activeProfile: 'dev-profile' };
          }
          return {};
        }
      );

      vi.mocked(
        chrome.storage.local.get as (
          keys?: unknown
        ) => Promise<Record<string, unknown>>
      ).mockImplementation(async keys => {
        if (
          Array.isArray(keys) &&
          keys.includes('__requestkit_sync_migrated_v1')
        ) {
          return { __requestkit_sync_migrated_v1: true };
        }
        return {
          [STORAGE_KEYS.RULES]: {},
          [STORAGE_KEYS.SETTINGS]: { ...DEFAULT_SETTINGS, enabled: false },
        };
      });

      let state = {
        enabled: true,
        rules: [] as HeaderRule[],
        profiles: [] as import('@/shared/types/profiles').Profile[],
        activeRulesCount: 0,
        loading: true,
        error: null as string | null,
        settings: null as ExtensionSettings | null,
        activeProfile: 'dev-profile',
      };
      const setState = (updater: (prev: typeof state) => typeof state) => {
        state = updater(state);
      };

      const { result } = renderHook(() =>
        usePopupActions(state, setState, null, vi.fn())
      );

      await act(async () => {
        await result.current.loadInitialData();
      });

      expect(state.enabled).toBe(false);
    });

    it('attaches activeProfile when creating a rule via useQuickRuleCreator', async () => {
      const onCreated = vi.fn();
      const { result } = renderHook(() =>
        useQuickRuleCreator(
          'https://api.example.com/v1',
          onCreated,
          'prod-profile'
        )
      );

      act(() => {
        result.current.setHeaderName('X-Api-Key');
        result.current.setHeaderValue('secret');
      });

      await act(async () => {
        await result.current.handleSubmit({
          preventDefault: vi.fn(),
        } as unknown as Event);
      });

      expect(onCreated).toHaveBeenCalledTimes(1);
      expect(onCreated.mock.calls[0]?.[0]).toMatchObject({
        profileId: 'prod-profile',
        pattern: { domain: 'api.example.com', path: '/v1', protocol: 'https' },
      });
    });

    it('omits profileId when activeProfile is unassigned in useQuickRuleCreator', async () => {
      const onCreated = vi.fn();
      const { result } = renderHook(() =>
        useQuickRuleCreator(
          'https://api.example.com/v1',
          onCreated,
          'unassigned'
        )
      );

      act(() => {
        result.current.setHeaderName('X-Api-Key');
        result.current.setHeaderValue('secret');
      });

      await act(async () => {
        await result.current.handleSubmit({
          preventDefault: vi.fn(),
        } as unknown as Event);
      });

      expect(onCreated).toHaveBeenCalledTimes(1);
      expect(onCreated.mock.calls[0]?.[0]?.profileId).toBeUndefined();
    });

    it('attaches activeProfile when applying a template via useTemplateBrowser', async () => {
      const onApply = vi.fn();
      const { result } = renderHook(() =>
        useTemplateBrowser(
          'https://api.example.com/v1',
          onApply,
          'staging-profile'
        )
      );

      await act(async () => {
        await result.current.applyTemplate({
          id: 'tpl-1',
          name: 'CORS',
          description: 'CORS headers',
          category: 'cors',
          headers: [
            {
              name: 'Access-Control-Allow-Origin',
              value: '*',
              operation: 'set',
              target: 'response',
            },
          ],
          tags: ['cors'],
          isBuiltIn: true,
          templateType: 'headers',
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      });

      expect(onApply).toHaveBeenCalledTimes(1);
      expect(onApply.mock.calls[0]?.[0]).toMatchObject({
        profileId: 'staging-profile',
      });
    });
  });

  describe('DevToolsHandler.getDevToolsStatus', () => {
    it('returns active rules, profiles, and nested status object', async () => {
      const storedRule: HeaderRule = {
        id: 'rule-1',
        name: 'Auth Rule',
        enabled: true,
        profileId: 'dev-profile',
        pattern: { domain: 'api.example.com', path: '/*' },
        headers: [
          {
            name: 'Authorization',
            value: 'Bearer test',
            operation: 'set',
            target: 'request',
          },
        ],
        priority: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      vi.mocked(
        chrome.storage.local.get as (
          keys?: unknown
        ) => Promise<Record<string, unknown>>
      ).mockImplementation(async keys => {
        if (
          Array.isArray(keys) &&
          keys.includes('__requestkit_sync_migrated_v1')
        ) {
          return { __requestkit_sync_migrated_v1: true };
        }
        return {
          [STORAGE_KEYS.SETTINGS]: { ...DEFAULT_SETTINGS, enabled: true },
          [STORAGE_KEYS.ACTIVE_PROFILE]: 'dev-profile',
          [STORAGE_KEYS.RULES]: { 'rule-1': storedRule },
          [STORAGE_KEYS.PROFILES]: {
            'dev-profile': {
              id: 'dev-profile',
              name: 'Development',
              color: '#10b981',
              environment: 'development',
              rules: ['rule-1'],
              enabled: true,
              isDefault: true,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          },
        };
      });

      const result = (await DevToolsHandler.handleMessage(
        'getDevToolsStatus',
        {},
        {} as chrome.runtime.MessageSender
      )) as {
        enabled: boolean;
        activeProfile: string;
        rules: HeaderRule[];
        status: {
          enabled: boolean;
          activeProfile: string;
          rules: HeaderRule[];
          profiles: unknown[];
        };
      };

      expect(result.enabled).toBe(true);
      expect(result.activeProfile).toBe('dev-profile');
      expect(result.rules).toHaveLength(1);
      expect(result.status.enabled).toBe(true);
      expect(result.status.activeProfile).toBe('dev-profile');
      expect(result.status.rules).toHaveLength(1);
      expect(result.status.profiles).toHaveLength(1);
    });
  });

  describe('Storage migration and transient retries', () => {
    it('migrates legacy chrome.storage.sync data to chrome.storage.local once', async () => {
      const localStore: Record<string, unknown> = {};
      const syncStore: Record<string, unknown> = {
        [STORAGE_KEYS.RULES]: { r1: { id: 'r1', name: 'Migrated Rule' } },
        [STORAGE_KEYS.SETTINGS]: { ...DEFAULT_SETTINGS, enabled: false },
      };

      vi.mocked(chrome.storage.local.get).mockImplementation(async keys => {
        const list = Array.isArray(keys)
          ? keys
          : typeof keys === 'string'
            ? [keys]
            : Object.keys(localStore);
        const out: Record<string, unknown> = {};
        for (const k of list) {
          if (k in localStore) out[k] = localStore[k];
        }
        return out;
      });

      vi.mocked(chrome.storage.local.set).mockImplementation(async items => {
        Object.assign(localStore, items);
      });

      vi.mocked(chrome.storage.sync.get).mockImplementation(async keys => {
        const list = Array.isArray(keys) ? keys : Object.keys(syncStore);
        const out: Record<string, unknown> = {};
        for (const k of list) {
          if (k in syncStore) out[k] = syncStore[k];
        }
        return out;
      });

      vi.mocked(chrome.storage.sync.remove).mockImplementation(async keys => {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) delete syncStore[k];
      });

      const result = (await StorageApi.get([
        STORAGE_KEYS.RULES,
        STORAGE_KEYS.SETTINGS,
      ])) as Record<string, unknown>;

      expect(result[STORAGE_KEYS.RULES]).toEqual({
        r1: { id: 'r1', name: 'Migrated Rule' },
      });
      expect((result[STORAGE_KEYS.SETTINGS] as ExtensionSettings).enabled).toBe(
        false
      );
      expect(localStore.__requestkit_sync_migrated_v1).toBe(true);
      expect(chrome.storage.sync.remove).toHaveBeenCalledWith([
        STORAGE_KEYS.RULES,
        STORAGE_KEYS.SETTINGS,
      ]);

      // Second read does not re-query sync
      vi.mocked(chrome.storage.sync.get).mockClear();
      await StorageApi.get([STORAGE_KEYS.RULES]);
      expect(chrome.storage.sync.get).not.toHaveBeenCalled();
    });

    it('retries transient MV3 storage failures with backoff', async () => {
      let attempts = 0;
      const value = await withStorageRetry(async () => {
        attempts++;
        if (attempts < 3) {
          throw new Error('No SW');
        }
        return 'ok';
      });

      expect(value).toBe('ok');
      expect(attempts).toBe(3);
    });
  });

  describe('Service worker MV3 cold-start wake hydration', () => {
    it('hydrates stored rules and settings on wake before handling GET_STATUS and TOGGLE_EXTENSION', async () => {
      vi.resetModules();

      const localStore: Record<string, unknown> = {
        __requestkit_sync_migrated_v1: true,
        [STORAGE_KEYS.SETTINGS]: {
          ...DEFAULT_SETTINGS,
          enabled: false,
          debugMode: true,
        },
        [STORAGE_KEYS.ACTIVE_PROFILE]: 'prod-profile',
        [STORAGE_KEYS.RULES]: {
          'rule-prod': {
            id: 'rule-prod',
            name: 'Prod Header',
            enabled: true,
            profileId: 'prod-profile',
            pattern: { domain: 'prod.example.com', path: '/*' },
            headers: [
              {
                name: 'X-Env',
                value: 'prod',
                operation: 'set',
                target: 'request',
              },
            ],
            priority: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        },
      };

      // Add runtime.onInstalled / onStartup mocks required by service-worker.ts
      Object.assign(chrome.runtime, {
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
      });

      vi.mocked(chrome.storage.local.get).mockImplementation(async keys => {
        const list = Array.isArray(keys)
          ? keys
          : typeof keys === 'string'
            ? [keys]
            : Object.keys(localStore);
        const out: Record<string, unknown> = {};
        for (const k of list) {
          if (k in localStore) out[k] = localStore[k];
        }
        return out;
      });
      vi.mocked(chrome.storage.local.set).mockImplementation(async items => {
        Object.assign(localStore, items);
      });

      let onMessageListener:
        | ((
            message: unknown,
            sender: chrome.runtime.MessageSender,
            sendResponse: (response?: unknown) => void
          ) => boolean | void)
        | undefined;
      vi.mocked(chrome.runtime.onMessage.addListener).mockImplementation(fn => {
        onMessageListener = fn as typeof onMessageListener;
      });

      await import('@/background/service-worker');

      expect(onMessageListener).toBeDefined();

      // Send GET_STATUS right after cold start (without onInstalled/onStartup firing)
      const statusResponse = await new Promise<Record<string, unknown>>(
        resolve => {
          onMessageListener?.(
            { type: 'GET_STATUS' },
            {} as chrome.runtime.MessageSender,
            resp => resolve(resp as Record<string, unknown>)
          );
        }
      );

      expect(statusResponse.enabled).toBe(false);
      expect(statusResponse.activeProfile).toBe('prod-profile');
      expect(statusResponse.rulesCount).toBe(1);
      expect(statusResponse.activeRulesCount).toBe(1);

      // Toggle extension on and confirm loaded settings (debugMode: true) are preserved
      await new Promise<void>(resolve => {
        onMessageListener?.(
          { type: 'TOGGLE_EXTENSION', enabled: true },
          {} as chrome.runtime.MessageSender,
          () => resolve()
        );
      });

      const savedSettings = localStore[
        STORAGE_KEYS.SETTINGS
      ] as ExtensionSettings;
      expect(savedSettings.enabled).toBe(true);
      expect(savedSettings.debugMode).toBe(true);
    });
  });
});
