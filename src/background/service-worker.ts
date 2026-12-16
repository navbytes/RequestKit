// Background service worker for RequestKit Chrome extension

import { DEFAULT_SETTINGS, STORAGE_KEYS } from '@/config/constants';
import { VariableResolver } from '@/lib/core/variable-resolver';
import { getAllVariables } from '@/lib/core/variable-storage/utils/storageUtils';
import { AnalyticsMonitor } from '@/lib/integrations/analytics-monitor';
import { PerformanceMonitor } from '@/lib/integrations/performance-monitor';
import type { Profile } from '@/shared/types/profiles';
import type { HeaderRule } from '@/shared/types/rules';
import type { ExtensionSettings } from '@/shared/types/storage';
import type { Variable, VariableContext } from '@/shared/types/variables';
import { ChromeApiUtils } from '@/shared/utils/chrome-api';
import { logError, loggers } from '@/shared/utils/debug';

// Import extracted modules
import { DevToolsHandler } from './handlers/devtools-handler';
import { MessageHandler } from './handlers/message-handler';
import { ProfileHandler } from './handlers/profile-handler';
import { RuleHandler } from './handlers/rule-handler';
import { VariableHandler } from './handlers/variable-handler';
import { BadgeManager } from './services/badge-manager';
import { ChromeRulesConverter } from './services/chrome-rules-converter';
import { ContextMenuManager } from './services/context-menu-manager';
import type { ExtensionStatus } from './types/background-types';
import type {
  AnalysisResult,
  ExtendedProfileSwitchResult,
  ImportData,
  ModificationData,
  RequestContext,
  RequestData,
  RuntimeResponse,
  TestRuleMatchResult,
} from './types/service-worker';
import {
  handleExtensionUpdate,
  initializeExtension,
} from './utils/initialization';
import { BackgroundPerformanceTracker } from './utils/performance-tracker';
import { BackgroundThemeManager } from './utils/theme-manager';

// Global state
let isEnabled = true;
let rules: Record<string, HeaderRule> = {};
let profiles: Record<string, Profile> = {};
let activeProfile: string = 'dev-profile';
let settings: ExtensionSettings = DEFAULT_SETTINGS;

// Variable state
let globalVariables: Record<string, Variable> = {};
let profileVariables: Record<string, Record<string, Variable>> = {};

// Variable resolution cache
const variableCache = new Map<string, { value: string; timestamp: number }>();

// Analytics monitoring
const analyticsMonitor = AnalyticsMonitor.getInstance();

// Type guards for storage data
function isHeaderRulesRecord(obj: unknown): obj is Record<string, HeaderRule> {
  return typeof obj === 'object' && obj !== null;
}

function isProfilesRecord(obj: unknown): obj is Record<string, Profile> {
  return typeof obj === 'object' && obj !== null;
}

function isExtensionSettings(obj: unknown): obj is ExtensionSettings {
  return typeof obj === 'object' && obj !== null;
}

function isVariablesData(obj: unknown): obj is {
  global: Record<string, Variable>;
  profiles: Record<string, Record<string, Variable>>;
} {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'global' in obj &&
    'profiles' in obj
  );
}

function isStorageRecord(obj: unknown): obj is Record<string, unknown> {
  return typeof obj === 'object' && obj !== null;
}

// Get background logger
const logger = loggers.background;

// Inline default profiles factory to avoid Date() execution at module load time
const createDefaultProfilesInline = (): Record<string, Profile> => {
  const now = new Date();
  return {
    'dev-profile': {
      id: 'dev-profile',
      name: 'Development',
      description:
        'Profile for development environment with debug features enabled',
      color: '#10b981',
      environment: 'development' as const,
      rules: [],
      enabled: true,
      isDefault: true,
      createdAt: now,
      updatedAt: now,
      settings: {
        debugMode: true,
        logLevel: 'debug' as const,
        notifications: {
          enabled: true,
          showRuleMatches: true,
          showErrors: true,
        },
        performance: {
          maxRules: 50,
          enableMetrics: true,
        },
      },
    },
    'prod-profile': {
      id: 'prod-profile',
      name: 'Production',
      description: 'Profile for production environment with minimal logging',
      color: '#ef4444',
      environment: 'production' as const,
      rules: [],
      enabled: false,
      isDefault: false,
      createdAt: now,
      updatedAt: now,
      settings: {
        debugMode: false,
        logLevel: 'error' as const,
        notifications: {
          enabled: false,
          showRuleMatches: false,
          showErrors: true,
        },
        performance: {
          maxRules: 100,
          enableMetrics: false,
        },
      },
    },
  };
};

// Logging utility based on settings (keeping for backward compatibility)
function log(
  level: 'error' | 'warn' | 'info' | 'debug',
  message: string,
  ...args: unknown[]
) {
  if (!settings.debugMode && level === 'debug') return;

  const logLevels = ['error', 'warn', 'info', 'debug'];
  const currentLevelIndex = logLevels.indexOf(settings.logLevel);
  const messageLevelIndex = logLevels.indexOf(level);

  if (messageLevelIndex <= currentLevelIndex) {
    // Use debug logger instead of console
    switch (level) {
      case 'error':
        logger.error(message, ...args);
        break;
      case 'warn':
        logger.warn(message, ...args);
        break;
      case 'info':
        logger.info(message, ...args);
        break;
      case 'debug':
        logger.debug(message, ...args);
        break;
    }
  }
}

// Initialization / hydration state for MV3 service worker wakes
let isInitialized = false;
let initPromise: Promise<void> | null = null;
let lastSyncedRulesFingerprint = '';

function computeDynamicRulesFingerprint(): string {
  return JSON.stringify({
    isEnabled,
    activeProfile,
    rules,
    globalVariables,
    profileVariables: profileVariables[activeProfile] || {},
    maxRules: settings?.performance?.maxRules,
  });
}

/**
 * Ensure service worker in-memory state is hydrated from storage after an MV3 wake.
 */
export async function ensureInitialized(): Promise<void> {
  if (isInitialized) return;
  if (!initPromise) {
    initPromise = loadStorageData()
      .then(() => {
        isInitialized = true;
      })
      .catch(error => {
        initPromise = null;
        throw error;
      });
  }
  await initPromise;
}

// Initialize extension
ChromeApiUtils.runtime.onInstalled.addListener(
  async (details: chrome.runtime.InstalledDetails) => {
    const initLogger = loggers.backgroundInit;
    initLogger.info('Extension installed/updated:', details.reason);
    log('info', 'RequestKit extension installed/updated:', details.reason);

    if (details.reason === 'install') {
      initLogger.info('First time installation - initializing...');
      await initializeExtension();
    } else if (details.reason === 'update') {
      initLogger.info('Extension updated - handling update...');
      await handleExtensionUpdate();
    } else {
      initLogger.info('Extension reason not handled:', details.reason);
    }

    await ContextMenuManager.setupContextMenus();

    await loadStorageData();
    isInitialized = true;
    await cleanupProfileRuleReferences();
    await updateDynamicRules(true);
    await BadgeManager.updateBadge(isEnabled, rules, activeProfile);

    await BackgroundThemeManager.initializeTheme(settings);
    analyticsMonitor.initialize();
    await PerformanceMonitor.loadMetricsFromStorage();
    PerformanceMonitor.startCacheCleanup();
    BackgroundPerformanceTracker.setupRequestMonitoring();

    initLogger.info('Extension initialization complete');
  }
);

// Initialize extension on startup
ChromeApiUtils.runtime.onStartup.addListener(async () => {
  const initLogger = loggers.backgroundInit;
  initLogger.info('Extension startup triggered');
  log('info', 'RequestKit extension started');
  await loadStorageData();
  isInitialized = true;
  await cleanupProfileRuleReferences();
  await updateDynamicRules(true);
  await BadgeManager.updateBadge(isEnabled, rules, activeProfile);
  await BackgroundThemeManager.initializeTheme(settings);
  initLogger.info('Extension startup complete');
});

// Handle storage changes
ChromeApiUtils.storage.onChanged.addListener(
  async (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string
  ) => {
    if (areaName !== 'local') return;

    await ensureInitialized();
    log('debug', 'Storage changed:', changes);

    let needsRulesSync = false;
    let needsBadgeSync = false;

    if (changes[STORAGE_KEYS.RULES]) {
      const rulesChange = changes[STORAGE_KEYS.RULES];
      if (rulesChange && rulesChange.newValue !== undefined) {
        rules = isHeaderRulesRecord(rulesChange.newValue)
          ? (rulesChange.newValue as Record<string, HeaderRule>)
          : {};
        needsRulesSync = true;
        needsBadgeSync = true;
      }
    }

    if (changes[STORAGE_KEYS.PROFILES]) {
      const profilesChange = changes[STORAGE_KEYS.PROFILES];
      if (profilesChange && profilesChange.newValue !== undefined) {
        profiles = isProfilesRecord(profilesChange.newValue)
          ? (profilesChange.newValue as Record<string, Profile>)
          : createDefaultProfilesInline();
      }
    }

    if (changes[STORAGE_KEYS.VARIABLES]) {
      const variablesChange = changes[STORAGE_KEYS.VARIABLES];
      if (variablesChange && variablesChange.newValue !== undefined) {
        const variablesData = isVariablesData(variablesChange.newValue)
          ? variablesChange.newValue
          : { global: {}, profiles: {} };
        globalVariables = variablesData.global || {};
        profileVariables = variablesData.profiles || {};
        variableCache.clear();
        needsRulesSync = true;

        log('info', 'Variables updated:', {
          globalCount: Object.keys(globalVariables).length,
          profileCount: Object.keys(profileVariables).length,
        });
      }
    }

    if (changes[STORAGE_KEYS.ACTIVE_PROFILE]) {
      const activeProfileChange = changes[STORAGE_KEYS.ACTIVE_PROFILE];
      if (
        activeProfileChange &&
        typeof activeProfileChange.newValue === 'string'
      ) {
        activeProfile = activeProfileChange.newValue;
        log(
          'info',
          `Global activeProfile updated from storage change to: ${activeProfile}`
        );
        needsRulesSync = true;
        needsBadgeSync = true;
      }
    }

    if (changes[STORAGE_KEYS.SETTINGS]) {
      const settingsChange = changes[STORAGE_KEYS.SETTINGS];
      if (settingsChange && settingsChange.newValue !== undefined) {
        const nextSettings = isExtensionSettings(settingsChange.newValue)
          ? { ...DEFAULT_SETTINGS, ...settingsChange.newValue }
          : DEFAULT_SETTINGS;
        settings = nextSettings;
        isEnabled = nextSettings.enabled ?? true;
        needsRulesSync = true;
        needsBadgeSync = true;

        if (nextSettings.ui?.theme) {
          await BackgroundThemeManager.handleThemeChange(nextSettings.ui.theme);
        }
      }
    }

    if (needsRulesSync) {
      await updateDynamicRules();
    }

    if (needsBadgeSync) {
      await BadgeManager.updateBadge(isEnabled, rules, activeProfile);
      scheduleTabBadgeUpdate(undefined, undefined, 0);
    }
  }
);

// Create message handler instance
const messageHandler = new MessageHandler(
  // Status handlers
  () => {
    const profileRules = Object.values(rules).filter(rule =>
      activeProfile === 'unassigned'
        ? !rule.profileId
        : rule.profileId === activeProfile
    );

    return {
      enabled: isEnabled,
      activeProfile,
      profiles: Object.values(profiles),
      rules: Object.values(rules),
      rulesCount: Object.keys(rules).length,
      activeRulesCount: profileRules.filter(rule => rule.enabled).length,
      profileRulesCount: profileRules.length,
    };
  },
  handleToggleExtension,
  handleTestRule,
  handleExportRules,
  handleImportRules,
  handleGetStats,
  handleRulesUpdated,
  handleChangeTheme,
  async (profileId: string): Promise<ExtendedProfileSwitchResult> => {
    try {
      await ensureInitialized();
      const previousProfileRules = Object.values(rules).filter(rule =>
        activeProfile === 'unassigned'
          ? !rule.profileId && rule.enabled
          : rule.profileId === activeProfile && rule.enabled
      );
      const newProfileRules = Object.values(rules).filter(rule =>
        profileId === 'unassigned'
          ? !rule.profileId && rule.enabled
          : rule.profileId === profileId && rule.enabled
      );

      const result = await handleSwitchProfile(profileId);

      return {
        success: result.success,
        previousProfile: result.previousProfile,
        newProfile: result.newProfile,
        currentProfile: result.newProfile,
        rulesActivated: newProfileRules.length,
        rulesDeactivated: previousProfileRules.length,
      };
    } catch (error) {
      logger.error('Profile switch failed:', error);
      return {
        success: false,
        previousProfile: activeProfile,
        newProfile: profileId,
        currentProfile: activeProfile,
        rulesActivated: 0,
        rulesDeactivated: 0,
      };
    }
  },
  async () => {
    await ensureInitialized();
    return {
      profiles: Object.values(profiles),
      activeProfile,
      success: true,
    };
  },
  () => rules, // Add missing getRules handler
  async (
    profile: Omit<Profile, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Profile> => {
    const result = await handleCreateProfile(profile);
    return result as Profile;
  },
  async (
    profileId: string,
    profile: Partial<Omit<Profile, 'id' | 'createdAt'>>
  ): Promise<Profile> => {
    const result = await handleUpdateProfile(profileId, profile);
    return result as Profile;
  },
  async (
    profileId: string
  ): Promise<{ success: boolean; transferredRules?: number }> => {
    const result = await handleDeleteProfile(profileId);
    return result as { success: boolean; transferredRules?: number };
  },
  async (): Promise<ExtensionStatus> => {
    const result = await handleGetDevToolsStatus();
    return result as ExtensionStatus;
  },
  async (requestData: RequestData): Promise<AnalysisResult> => {
    const result = await handleAnalyzeRequest(requestData);
    return result as AnalysisResult;
  },
  async (
    ruleId: string,
    url: string,
    requestData: RequestData
  ): Promise<TestRuleMatchResult> => {
    const result = await handleTestRuleMatch(ruleId, url, requestData);
    return result as TestRuleMatchResult;
  },
  async (
    ruleId: string
  ): Promise<{
    ruleId: string;
    matchCount: number;
    averageExecutionTime: number;
    lastMatched: Date | null;
    errorCount: number;
    lastError: string | null;
  }> => {
    const result = await handleGetRulePerformance(ruleId);
    return result as unknown as {
      ruleId: string;
      matchCount: number;
      averageExecutionTime: number;
      lastMatched: Date | null;
      errorCount: number;
      lastError: string | null;
    };
  },
  async (): Promise<{
    totalRules: number;
    activeRules: number;
    totalExecutions: number;
    averageExecutionTime: number;
    errorRate: number;
    topPerformingRules: Array<{
      ruleId: string;
      matchCount: number;
      averageExecutionTime: number;
    }>;
  }> => {
    const result = await handleGetPerformanceDashboard();
    return result as unknown as {
      totalRules: number;
      activeRules: number;
      totalExecutions: number;
      averageExecutionTime: number;
      errorRate: number;
      topPerformingRules: Array<{
        ruleId: string;
        matchCount: number;
        averageExecutionTime: number;
      }>;
    };
  },
  async (): Promise<{ message: string }> => {
    const result = await handleClearPerformanceData();
    return result as unknown as { message: string };
  },
  handleTrackModification,
  async (
    scope?: string,
    profileId?: string
  ): Promise<{
    variables: Array<{
      id: string;
      name: string;
      value: string;
      scope: string;
      enabled: boolean;
    }>;
    activeProfile: string;
    scope: string;
  }> => {
    const result = await handleGetVariables(scope, profileId);
    return result as unknown as {
      variables: Array<{
        id: string;
        name: string;
        value: string;
        scope: string;
        enabled: boolean;
      }>;
      activeProfile: string;
      scope: string;
    };
  },
  handleResolveVariableTemplate,
  handleValidateVariableTemplate,
  handleClearVariableCache,
  handleResetExtensionData
);

// Handle messages from popup/options
ChromeApiUtils.runtime.onMessage.addListener(
  (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ) => {
    void ensureInitialized()
      .then(() => messageHandler.handleMessage(message, sender, sendResponse))
      .catch(error => {
        logger.error('Failed to handle runtime message:', error);
        sendResponse({
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      });
    return true; // Keep message channel open for async responses
  }
);

// Handle context menu clicks
ChromeApiUtils.contextMenus.onClicked.addListener(
  async (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => {
    await ensureInitialized();
    await ContextMenuManager.handleContextMenuClick(
      info,
      tab,
      () => handleToggleExtension(!isEnabled),
      ContextMenuManager.createRuleForPage
    );
  }
);

// Coalesced, single-flight tab badge updates (modeled on cookie background SW)
let tabBadgeTimer: ReturnType<typeof setTimeout> | undefined;
let tabBadgeRunning = false;
let tabBadgeRerun = false;
let pendingTabBadgeTarget: {
  tabId: number | undefined;
  url: string | undefined;
} | null = null;

function scheduleTabBadgeUpdate(
  tabId?: number,
  url?: string,
  delayMs = 0
): void {
  pendingTabBadgeTarget = { tabId, url };

  if (tabBadgeTimer !== undefined) {
    if (delayMs > 0) return;
    clearTimeout(tabBadgeTimer);
  }

  tabBadgeTimer = setTimeout(() => {
    void runTabBadgeUpdate();
  }, delayMs);
}

async function runTabBadgeUpdate(): Promise<void> {
  tabBadgeTimer = undefined;
  if (tabBadgeRunning) {
    tabBadgeRerun = true;
    return;
  }

  tabBadgeRunning = true;
  const target = pendingTabBadgeTarget;
  pendingTabBadgeTarget = null;

  try {
    await ensureInitialized();

    let resolvedTabId = target?.tabId;
    let resolvedUrl = target?.url;

    if (resolvedTabId !== undefined && !resolvedUrl) {
      try {
        const tab = await ChromeApiUtils.tabs.get(resolvedTabId);
        resolvedUrl = tab?.url;
      } catch {
        // Tab may have closed before the handler ran
        return;
      }
    }

    if (resolvedTabId === undefined) {
      try {
        const [activeTab] = await ChromeApiUtils.tabs.query({
          active: true,
          currentWindow: true,
        });
        resolvedTabId = activeTab?.id;
        resolvedUrl = activeTab?.url;
      } catch {
        return;
      }
    }

    if (resolvedTabId !== undefined && resolvedUrl) {
      await BadgeManager.updateBadgeForTab(
        resolvedTabId,
        resolvedUrl,
        isEnabled,
        rules,
        activeProfile
      );
    }
  } catch (error) {
    logger.error('Failed to update tab badge:', error);
  } finally {
    tabBadgeRunning = false;
  }

  if (tabBadgeRerun) {
    tabBadgeRerun = false;
    const nextTarget = pendingTabBadgeTarget as {
      tabId: number | undefined;
      url: string | undefined;
    } | null;
    scheduleTabBadgeUpdate(nextTarget?.tabId, nextTarget?.url, 0);
  }
}

// Handle tab updates to update badge
ChromeApiUtils.tabs.onUpdated.addListener(
  (
    tabId: number,
    changeInfo: chrome.tabs.OnUpdatedInfo,
    tab: chrome.tabs.Tab
  ) => {
    if (changeInfo.status === 'complete' && tab.url) {
      scheduleTabBadgeUpdate(tabId, tab.url, 150);
    }
  }
);

// Handle tab activation to update badge
ChromeApiUtils.tabs.onActivated.addListener(
  (activeInfo: chrome.tabs.OnActivatedInfo) => {
    scheduleTabBadgeUpdate(activeInfo.tabId, undefined, 0);
  }
);

// Handle window focus changes so badge follows the newly focused window's active tab
if (typeof chrome !== 'undefined' && chrome.windows?.onFocusChanged) {
  chrome.windows.onFocusChanged.addListener((windowId: number) => {
    if (windowId !== chrome.windows.WINDOW_ID_NONE) {
      scheduleTabBadgeUpdate(undefined, undefined, 0);
    }
  });
}

// Clean up stale rule references from profiles
async function cleanupProfileRuleReferences(): Promise<void> {
  try {
    const [rulesData, profilesData] = await Promise.all([
      ChromeApiUtils.storage.get([STORAGE_KEYS.RULES]),
      ChromeApiUtils.storage.get([STORAGE_KEYS.PROFILES]),
    ]);

    if (!isStorageRecord(rulesData) || !isStorageRecord(profilesData)) {
      throw new Error('Invalid storage data format');
    }

    const storedRules = isHeaderRulesRecord(rulesData[STORAGE_KEYS.RULES])
      ? (rulesData[STORAGE_KEYS.RULES] as Record<string, HeaderRule>)
      : {};

    const storedProfiles = isProfilesRecord(profilesData[STORAGE_KEYS.PROFILES])
      ? (profilesData[STORAGE_KEYS.PROFILES] as Record<string, Profile>)
      : {};

    const existingRuleIds = new Set(Object.keys(storedRules));
    let profilesUpdated = false;

    for (const [profileId, profile] of Object.entries(storedProfiles)) {
      if (profile.rules && profile.rules.length > 0) {
        const cleanedRules = profile.rules.filter((ruleId: string) =>
          existingRuleIds.has(ruleId)
        );

        if (cleanedRules.length !== profile.rules.length) {
          storedProfiles[profileId] = {
            ...profile,
            rules: cleanedRules,
            updatedAt: new Date(),
          };
          profilesUpdated = true;
          logger.info(
            `Cleaned up ${profile.rules.length - cleanedRules.length} stale rule references from profile ${profileId}`
          );
        }
      }
    }

    if (profilesUpdated) {
      await ChromeApiUtils.storage.set({
        [STORAGE_KEYS.PROFILES]: storedProfiles,
      });
      profiles = storedProfiles;
      logger.info('Profile rule references cleanup completed');
    }
  } catch (error) {
    logger.error('Failed to cleanup profile rule references:', error);
  }
}

// Load data from storage
async function loadStorageData(): Promise<void> {
  const storageLogger = loggers.backgroundStorage;
  try {
    storageLogger.info('Loading storage data...');
    const data = await ChromeApiUtils.storage.get([
      STORAGE_KEYS.RULES,
      STORAGE_KEYS.PROFILES,
      STORAGE_KEYS.ACTIVE_PROFILE,
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.VARIABLES,
    ]);

    if (!isStorageRecord(data)) {
      throw new Error('Invalid storage data format');
    }

    const rulesData = data[STORAGE_KEYS.RULES];
    rules = isHeaderRulesRecord(rulesData)
      ? (rulesData satisfies Record<string, HeaderRule>)
      : {};

    const profilesData = data[STORAGE_KEYS.PROFILES];
    profiles =
      isProfilesRecord(profilesData) && Object.keys(profilesData).length > 0
        ? (profilesData satisfies Record<string, Profile>)
        : createDefaultProfilesInline();

    const activeProfileData = data[STORAGE_KEYS.ACTIVE_PROFILE];
    activeProfile =
      typeof activeProfileData === 'string' ? activeProfileData : 'dev-profile';

    const settingsData = data[STORAGE_KEYS.SETTINGS];
    settings = isExtensionSettings(settingsData)
      ? ({
          ...DEFAULT_SETTINGS,
          ...settingsData,
        } satisfies ExtensionSettings)
      : { ...DEFAULT_SETTINGS };
    isEnabled = settings.enabled ?? true;

    const variablesDataRaw = data[STORAGE_KEYS.VARIABLES];
    const variablesData = isVariablesData(variablesDataRaw)
      ? variablesDataRaw
      : { global: {}, profiles: {} };
    globalVariables = variablesData.global || {};
    profileVariables = variablesData.profiles || {};

    variableCache.clear();

    storageLogger.info('Loaded storage data:', {
      rulesCount: Object.keys(rules).length,
      globalVariablesCount: Object.keys(globalVariables).length,
      profileVariablesCount: Object.keys(profileVariables).length,
      enabled: isEnabled,
    });
  } catch (error) {
    logError(storageLogger, 'Failed to load storage data', error);
    throw error;
  }
}

// Build variable context for rule processing
async function buildVariableContext(requestDetails?: {
  url: string;
  method: string;
  headers?: Record<string, string>;
  tabId?: number;
}): Promise<VariableContext> {
  let currentGlobalVariables = globalVariables;
  let currentProfileVariables = profileVariables;
  try {
    const variablesData = await getAllVariables();
    currentGlobalVariables = variablesData.global || {};
    currentProfileVariables = variablesData.profiles || {};

    globalVariables = currentGlobalVariables;
    profileVariables = currentProfileVariables;
  } catch (error) {
    logError(logger, 'Failed to get variables from storage', error);
  }

  const context: VariableContext = {
    systemVariables: [],
    globalVariables: Object.values(currentGlobalVariables).filter(
      v => v.enabled !== false
    ),
    profileVariables: Object.values(
      currentProfileVariables[activeProfile] || {}
    ).filter(v => v.enabled !== false),
    ruleVariables: [],
    profileId: activeProfile,
  };

  if (requestDetails) {
    context.requestContext =
      VariableResolver.buildRequestContext(requestDetails);
  }

  return context;
}

// Update dynamic rules in Chrome (deduplicated against last synced snapshot)
async function updateDynamicRules(force = false): Promise<void> {
  try {
    const baseContext = await buildVariableContext();
    const fingerprint = computeDynamicRulesFingerprint();

    if (!force && fingerprint === lastSyncedRulesFingerprint) {
      return;
    }

    lastSyncedRulesFingerprint = fingerprint;

    await ChromeRulesConverter.updateDynamicRules(
      isEnabled,
      rules,
      activeProfile,
      baseContext,
      settings
    );
  } catch (error) {
    lastSyncedRulesFingerprint = '';
    log('error', 'Failed to update dynamic rules:', error);
  }
}

// Handler functions that delegate to extracted modules
async function handleToggleExtension(enabled: boolean): Promise<void> {
  await ensureInitialized();
  isEnabled = enabled;
  const newSettings: ExtensionSettings = {
    ...DEFAULT_SETTINGS,
    ...settings,
    enabled,
  };
  settings = newSettings;
  await ChromeApiUtils.storage.set({
    [STORAGE_KEYS.SETTINGS]: newSettings,
  });
  await updateDynamicRules();
  await BadgeManager.updateBadge(isEnabled, rules, activeProfile);
  log('info', `Extension ${enabled ? 'enabled' : 'disabled'}`);
}

async function handleTestRule(rule: HeaderRule, testUrl: string) {
  return {
    ruleId: rule.id,
    ruleName: rule.name,
    testUrl,
    matches: true,
    matchScore: 1.0,
    executionTime: 5,
    matchDetails: {
      protocol: true,
      domain: true,
      path: true,
      port: true,
      query: true,
      conditionsMatch: true,
    },
    appliedHeaders: rule.headers,
  };
}

async function handleExportRules() {
  await ensureInitialized();
  const data = await ChromeApiUtils.storage.get();
  return {
    version: chrome.runtime?.getManifest?.()?.version || '1.0.0',
    exportDate: new Date().toISOString(),
    data: data as Record<string, unknown>,
  };
}

async function handleImportRules(_importData: ImportData) {
  return {
    success: true,
    imported: { rules: 0, templates: 0, settings: false },
    errors: [],
    warnings: [],
  };
}

async function handleGetStats() {
  await ensureInitialized();
  const data = await ChromeApiUtils.storage.get([STORAGE_KEYS.STATS]);
  const statsData =
    ((data as Record<string, unknown>)[STORAGE_KEYS.STATS] as Record<
      string,
      unknown
    >) || {};

  interface RuleStats {
    matchCount?: number;
    averageExecutionTime?: number;
    errorCount?: number;
  }

  const statsValues = Object.values(statsData) as RuleStats[];
  const totalExecutions = statsValues.reduce((sum, stat) => {
    return sum + (stat.matchCount || 0);
  }, 0);

  const totalExecutionTime = statsValues.reduce((sum, stat) => {
    return sum + (stat.averageExecutionTime || 0);
  }, 0);

  const totalErrors = statsValues.reduce((sum, stat) => {
    return sum + (stat.errorCount || 0);
  }, 0);

  return {
    totalRules: Object.keys(rules).length,
    activeRules: Object.values(rules).filter(
      rule =>
        rule.enabled && BadgeManager.matchesActiveProfile(rule, activeProfile)
    ).length,
    totalExecutions,
    averageExecutionTime:
      statsValues.length > 0 ? totalExecutionTime / statsValues.length : 0,
    errorRate: totalExecutions > 0 ? totalErrors / totalExecutions : 0,
  };
}

async function handleRulesUpdated(): Promise<void> {
  await loadStorageData();
  isInitialized = true;
  await updateDynamicRules();
  await BadgeManager.updateBadge(isEnabled, rules, activeProfile);
}

async function handleChangeTheme(theme: string): Promise<void> {
  await BackgroundThemeManager.handleThemeChange(
    theme as 'light' | 'dark' | 'auto'
  );
}

async function handleSwitchProfile(profileId: string) {
  const result = await ProfileHandler.handleMessage(
    'switchProfile',
    { profileId },
    {} as chrome.runtime.MessageSender
  );

  // CRITICAL FIX: Update the global activeProfile variable
  if ((result as { success: boolean; newProfile: string }).success) {
    activeProfile = (result as { success: boolean; newProfile: string })
      .newProfile;
    log('info', `Global activeProfile updated to: ${activeProfile}`);
  }

  return result as {
    success: boolean;
    previousProfile: string;
    newProfile: string;
  };
}

async function handleCreateProfile(
  profile: Omit<Profile, 'id' | 'createdAt' | 'updatedAt'>
) {
  const result = await ProfileHandler.handleMessage(
    'createProfile',
    { profile },
    {} as chrome.runtime.MessageSender
  );

  // Reload storage data to sync local state after profile creation
  await loadStorageData();

  return result;
}

async function handleUpdateProfile(
  profileId: string,
  profile: Partial<Omit<Profile, 'id' | 'createdAt'>>
) {
  return await ProfileHandler.handleMessage(
    'updateProfile',
    { profileId, updates: profile },
    {} as chrome.runtime.MessageSender
  );
}

async function handleDeleteProfile(profileId: string) {
  return await ProfileHandler.handleMessage(
    'deleteProfile',
    { profileId },
    {} as chrome.runtime.MessageSender
  );
}

async function handleGetDevToolsStatus() {
  return await DevToolsHandler.handleMessage(
    'getDevToolsStatus',
    {},
    {} as chrome.runtime.MessageSender
  );
}

async function handleAnalyzeRequest(requestData: RequestData) {
  return await RuleHandler.handleMessage(
    'analyzeRequest',
    { requestData },
    {} as chrome.runtime.MessageSender
  );
}

async function handleTestRuleMatch(
  ruleId: string,
  url: string,
  requestData: RequestData
) {
  return await RuleHandler.handleMessage(
    'testRuleMatch',
    { ruleId, url, requestData },
    {} as chrome.runtime.MessageSender
  );
}

async function handleGetRulePerformance(ruleId: string) {
  return await RuleHandler.handleMessage(
    'getRuleStats',
    { ruleId },
    {} as chrome.runtime.MessageSender
  );
}

async function handleGetPerformanceDashboard() {
  return await DevToolsHandler.handleMessage(
    'getPerformanceMetrics',
    {},
    {} as chrome.runtime.MessageSender
  );
}

async function handleClearPerformanceData() {
  return await RuleHandler.handleMessage(
    'clearRuleStats',
    {},
    {} as chrome.runtime.MessageSender
  );
}

async function handleTrackModification(_modificationData: ModificationData) {
  // Track modification data - implementation would go here
  return { success: true, tracked: true };
}

async function handleGetVariables(scope?: string, profileId?: string) {
  return await VariableHandler.handleMessage(
    'getVariables',
    { scope, profileId },
    {} as chrome.runtime.MessageSender
  );
}

async function handleResolveVariableTemplate(
  template: string,
  requestContext?: RequestContext
): Promise<RuntimeResponse> {
  return (await VariableHandler.handleMessage(
    'resolveTemplate',
    { template, requestContext },
    {} as chrome.runtime.MessageSender
  )) as RuntimeResponse;
}

async function handleValidateVariableTemplate(
  template: string
): Promise<RuntimeResponse> {
  return (await VariableHandler.handleMessage(
    'parseTemplate',
    { template },
    {} as chrome.runtime.MessageSender
  )) as RuntimeResponse;
}

async function handleClearVariableCache(): Promise<RuntimeResponse> {
  const cacheSize = variableCache.size;
  variableCache.clear();
  log('info', `Variable cache cleared (${cacheSize} entries removed)`);
  return { success: true, clearedEntries: cacheSize };
}

async function handleResetExtensionData(): Promise<RuntimeResponse> {
  try {
    await analyticsMonitor.clearAnalytics();
    PerformanceMonitor.resetMetrics();
    await PerformanceMonitor.clearMetricsFromStorage();
    variableCache.clear();
    rules = {};
    globalVariables = {};
    profileVariables = {};
    await loadStorageData();
    return {
      success: true,
      message: 'Extension data reset completed in background script',
    };
  } catch (error) {
    logError(logger, 'Failed to reset extension data', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

logger.info('RequestKit service worker loaded with modular architecture');
