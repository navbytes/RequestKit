import { useCallback } from 'preact/hooks';

import { STORAGE_KEYS } from '@/config/constants';
import { matchURLPattern } from '@/lib/core/pattern-matcher';
import { AnalyticsMonitor } from '@/lib/integrations/analytics-monitor';
import type { Profile } from '@/shared/types/profiles';
import type { HeaderRule } from '@/shared/types/rules';
import type { ExtensionSettings } from '@/shared/types/storage';
import { ChromeApiUtils } from '@/shared/utils/chrome-api';
import { loggers } from '@/shared/utils/debug';

import type { PopupState } from './usePopupState';

interface StatusResponse {
  enabled?: boolean;
  profiles?: Profile[];
  activeProfile?: string;
}

interface ProfilesResponse {
  profiles?: Profile[];
  activeProfile?: string;
}

// Get logger for this module
const logger = loggers.shared;

export function usePopupActions(
  state: PopupState,
  setState: (updater: (prev: PopupState) => PopupState) => void,
  currentTab: chrome.tabs.Tab | null,
  setShowQuickCreator: (show: boolean) => void
) {
  const calculateActiveRulesCount = (
    rules: HeaderRule[],
    currentUrl?: string,
    activeProfile?: string
  ) => {
    if (!currentUrl) return 0;
    return rules.filter(rule => {
      if (!rule.enabled) return false;
      if (activeProfile === 'unassigned') {
        if (rule.profileId) return false;
      } else {
        if (activeProfile && rule.profileId !== activeProfile) return false;
      }
      try {
        const result = matchURLPattern(currentUrl, rule.pattern);
        return result.matches;
      } catch {
        return false;
      }
    }).length;
  };

  const loadInitialData = useCallback(async () => {
    try {
      setState(prev => ({ ...prev, loading: true, error: null }));

      const [response, profileResponse, storage] = (await Promise.all([
        ChromeApiUtils.runtime.sendMessage({
          type: 'GET_STATUS',
        }),
        ChromeApiUtils.runtime.sendMessage({
          type: 'GET_PROFILES',
        }),
        ChromeApiUtils.storage.get([STORAGE_KEYS.RULES, STORAGE_KEYS.SETTINGS]),
      ])) as [StatusResponse, ProfilesResponse, Record<string, unknown>];

      const rules = Object.values(
        (storage?.[STORAGE_KEYS.RULES] as Record<string, HeaderRule>) || {}
      ) as HeaderRule[];
      const settings =
        (storage?.[STORAGE_KEYS.SETTINGS] as ExtensionSettings) || null;
      const profiles = profileResponse?.profiles || response?.profiles || [];

      setState(prev => ({
        ...prev,
        enabled: response?.enabled ?? settings?.enabled ?? true,
        rules,
        profiles,
        activeRulesCount: 0, // Will be calculated when currentTab is available
        loading: false,
        error: null,
        settings,
        activeProfile:
          profileResponse?.activeProfile ||
          response?.activeProfile ||
          'dev-profile',
      }));
    } catch (error) {
      logger.error('Failed to load popup data:', error);
      setState(prev => ({
        ...prev,
        loading: false,
        error: 'Failed to load extension data',
      }));
    }
  }, [setState]);

  const getCurrentTab = useCallback(async () => {
    try {
      const tabs = (await ChromeApiUtils.tabs.query({
        active: true,
        currentWindow: true,
      })) as chrome.tabs.Tab[];
      return tabs[0] || null;
    } catch (error) {
      logger.error('Failed to get current tab:', error);
      return null;
    }
  }, []);

  const handleToggleExtension = async () => {
    try {
      const newEnabled = !state.enabled;

      // Send message to background script
      await ChromeApiUtils.runtime.sendMessage({
        type: 'TOGGLE_EXTENSION',
        enabled: newEnabled,
      });

      setState(prev => ({ ...prev, enabled: newEnabled }));

      // Track extension toggle
      const analyticsMonitor = AnalyticsMonitor.getInstance();
      analyticsMonitor.trackUserAction('extension_toggle', {
        enabled: newEnabled,
      });
    } catch (error) {
      logger.error('Failed to toggle extension:', error);
      setState(prev => ({ ...prev, error: 'Failed to toggle extension' }));
    }
  };

  const handleToggleRule = async (ruleId: string) => {
    try {
      const rule = state.rules.find(r => r.id === ruleId);
      if (!rule) return;

      const updatedRule = { ...rule, enabled: !rule.enabled };
      const updatedRules = state.rules.map(r =>
        r.id === ruleId ? updatedRule : r
      );

      // Update storage
      const rulesObject = updatedRules.reduce(
        (acc, item) => {
          acc[item.id] = item;
          return acc;
        },
        {} as Record<string, HeaderRule>
      );

      await ChromeApiUtils.storage.set({
        [STORAGE_KEYS.RULES]: rulesObject,
      });

      setState(prev => ({
        ...prev,
        rules: updatedRules,
        activeRulesCount: calculateActiveRulesCount(
          updatedRules,
          currentTab?.url,
          prev.activeProfile
        ),
      }));

      // Track rule toggle
      const analyticsMonitor = AnalyticsMonitor.getInstance();
      analyticsMonitor.trackUserAction('rule_toggle', {
        ruleId,
        enabled: updatedRule.enabled,
      });
    } catch (error) {
      logger.error('Failed to toggle rule:', error);
      setState(prev => ({ ...prev, error: 'Failed to toggle rule' }));
    }
  };

  const handleDeleteRule = async (ruleId: string) => {
    try {
      const targetRule = state.rules.find(r => r.id === ruleId);
      if (state.settings?.security?.requireConfirmation) {
        const label = targetRule?.name ? `"${targetRule.name}"` : 'this rule';
        if (
          typeof window !== 'undefined' &&
          typeof window.confirm === 'function' &&
          !window.confirm(`Delete ${label}?`)
        ) {
          return;
        }
      }

      const updatedRules = state.rules.filter(r => r.id !== ruleId);

      // Update storage
      const rulesObject = updatedRules.reduce(
        (acc, item) => {
          acc[item.id] = item;
          return acc;
        },
        {} as Record<string, HeaderRule>
      );

      await ChromeApiUtils.storage.set({
        [STORAGE_KEYS.RULES]: rulesObject,
      });

      setState(prev => ({
        ...prev,
        rules: updatedRules,
        activeRulesCount: calculateActiveRulesCount(
          updatedRules,
          currentTab?.url,
          prev.activeProfile
        ),
      }));
    } catch (error) {
      logger.error('Failed to delete rule:', error);
      setState(prev => ({ ...prev, error: 'Failed to delete rule' }));
    }
  };

  const handleQuickRuleCreated = async (rule: HeaderRule) => {
    try {
      const ruleWithProfile: HeaderRule =
        rule.profileId !== undefined || state.activeProfile === 'unassigned'
          ? rule
          : { ...rule, profileId: state.activeProfile };

      // Add the new rule to storage
      const updatedRules = [...state.rules, ruleWithProfile];
      const rulesObject = updatedRules.reduce(
        (acc, item) => {
          acc[item.id] = item;
          return acc;
        },
        {} as Record<string, HeaderRule>
      );

      await ChromeApiUtils.storage.set({
        [STORAGE_KEYS.RULES]: rulesObject,
      });

      // Update state
      setState(prev => ({
        ...prev,
        rules: updatedRules,
        activeRulesCount: calculateActiveRulesCount(
          updatedRules,
          currentTab?.url,
          prev.activeProfile
        ),
      }));

      // Hide the creator
      setShowQuickCreator(false);

      // Notify background script to update rules
      ChromeApiUtils.runtime.sendMessage({ type: 'RULES_UPDATED' });

      // Track rule creation
      const analyticsMonitor = AnalyticsMonitor.getInstance();
      analyticsMonitor.trackUserAction('rule_created', {
        source: 'popup_quick_creator',
        ruleId: ruleWithProfile.id,
      });
    } catch (error) {
      logger.error('Failed to create rule:', error);
      setState(prev => ({ ...prev, error: 'Failed to create rule' }));
    }
  };

  const handleEditRule = (ruleId: string) => {
    const optionsUrl = ChromeApiUtils.runtime.getURL('src/options/index.html');
    const editUrl = `${optionsUrl}?action=edit&ruleId=${encodeURIComponent(
      ruleId
    )}`;
    ChromeApiUtils.tabs.create({ url: editUrl });
    window.close();
  };

  const openOptionsPage = () => {
    ChromeApiUtils.runtime.openOptionsPage();
    window.close();
  };

  const openAdvancedRuleCreator = () => {
    const optionsUrl = ChromeApiUtils.runtime.getURL('src/options/index.html');
    const isSafeWebUrl = Boolean(
      !currentTab?.incognito &&
        currentTab?.url &&
        /^https?:\/\//i.test(currentTab.url)
    );
    const createUrl =
      isSafeWebUrl && currentTab?.url
        ? `${optionsUrl}?action=create&url=${encodeURIComponent(currentTab.url)}`
        : `${optionsUrl}?action=create`;
    ChromeApiUtils.tabs.create({ url: createUrl });
    window.close();
  };

  const handleProfileChange = useCallback(
    (profileId: string) => {
      setState(prev => ({
        ...prev,
        activeProfile: profileId,
      }));
    },
    [setState]
  );

  return {
    loadInitialData,
    getCurrentTab,
    handleToggleExtension,
    handleToggleRule,
    handleDeleteRule,
    handleQuickRuleCreated,
    handleEditRule,
    openOptionsPage,
    openAdvancedRuleCreator,
    handleProfileChange,
  };
}
