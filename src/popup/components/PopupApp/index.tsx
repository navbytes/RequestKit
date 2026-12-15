import { Heart } from 'lucide-preact';
import { useState, useEffect } from 'preact/hooks';

import { matchURLPattern } from '@/lib/core/pattern-matcher';
import { useI18n } from '@/shared/hooks/useI18n';
import type { HeaderRule } from '@/shared/types/rules';

import { LoadingSpinner } from '../LoadingSpinner';
import { PopupHeader } from '../PopupHeader';

import { usePopupActions } from './hooks/usePopupActions';
import { usePopupState } from './hooks/usePopupState';
import { useThemeManager } from './hooks/useThemeManager';
import { PopupContent } from './PopupContent';

export function PopupApp() {
  const { t } = useI18n();
  const [currentTab, setCurrentTab] = useState<chrome.tabs.Tab | null>(null);
  const [showQuickCreator, setShowQuickCreator] = useState(false);
  const [showTemplateBrowser, setShowTemplateBrowser] = useState(false);

  const { state, setState } = usePopupState();
  const { currentTheme, handleToggleTheme } = useThemeManager();

  const {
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
  } = usePopupActions(state, setState, currentTab, setShowQuickCreator);

  useEffect(() => {
    loadInitialData();
    getCurrentTab().then(setCurrentTab);
  }, [getCurrentTab, loadInitialData]);

  // Recalculate active rules count when current tab, rules, or active profile changes
  useEffect(() => {
    if (!currentTab?.url || state.rules.length === 0) {
      setState(prev =>
        prev.activeRulesCount === 0 ? prev : { ...prev, activeRulesCount: 0 }
      );
      return;
    }

    const activeCount = state.rules.filter((rule: HeaderRule) => {
      if (!rule.enabled) return false;
      if (state.activeProfile === 'unassigned') {
        if (rule.profileId) return false;
      } else {
        if (rule.profileId !== state.activeProfile) return false;
      }
      try {
        if (!currentTab.url) return false;
        const result = matchURLPattern(currentTab.url, rule.pattern);
        return result.matches;
      } catch {
        return false;
      }
    }).length;

    setState(prev => ({
      ...prev,
      activeRulesCount: activeCount,
    }));
  }, [currentTab?.url, setState, state.activeProfile, state.rules]);

  const isCompact = state.settings?.ui?.compactMode || false;

  if (state.loading) {
    return (
      <div
        className={`${isCompact ? 'w-80 h-[480px]' : 'w-96 h-[560px]'} flex items-center justify-center bg-white dark:bg-gray-900`}
      >
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div
      className={`${isCompact ? 'w-80 h-[480px]' : 'w-96 h-[560px]'} flex flex-col overflow-hidden bg-white dark:bg-gray-900 text-gray-900 dark:text-white`}
    >
      <PopupHeader
        enabled={state.enabled}
        activeRulesCount={state.activeRulesCount}
        currentTheme={currentTheme}
        onOpenOptions={openOptionsPage}
        onToggleTheme={handleToggleTheme}
      />

      <main className="flex-1 min-h-0 overflow-y-auto">
        {state.error && (
          <div className="mx-4 mt-3 p-3 bg-error-50 border border-error-200 rounded-lg text-error-800 text-sm">
            {state.error}
          </div>
        )}

        <PopupContent
          state={state}
          currentTab={currentTab}
          showQuickCreator={showQuickCreator}
          showTemplateBrowser={showTemplateBrowser}
          isCompact={isCompact}
          onToggleExtension={handleToggleExtension}
          onToggleRule={handleToggleRule}
          onEditRule={handleEditRule}
          onDeleteRule={handleDeleteRule}
          onQuickRuleCreated={handleQuickRuleCreated}
          onCreateRuleForCurrentPage={() => setShowQuickCreator(true)}
          onOpenAdvancedRuleCreator={openAdvancedRuleCreator}
          onShowTemplateBrowser={() => setShowTemplateBrowser(true)}
          onCancelQuickCreator={() => setShowQuickCreator(false)}
          onCloseTemplateBrowser={() => setShowTemplateBrowser(false)}
          onProfileChange={handleProfileChange}
        />
      </main>

      <footer className="shrink-0 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 px-4 py-2.5 text-center">
        <p className="text-xs text-gray-600 dark:text-gray-400">
          {t('popup_footer_license')}
          <br />
          {t('popup_footer_built_with')}&nbsp;
          <Heart className="w-3.5 h-3.5 inline mx-1 text-red-500" />{' '}
          {t('popup_footer_developers')}
        </p>
      </footer>
    </div>
  );
}
