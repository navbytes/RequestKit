import { FileText, Globe, Plus, Zap } from 'lucide-preact';
import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { useI18n } from '@/shared/hooks/useI18n';
import type { HeaderRule } from '@/shared/types/rules';

import { ProfileSwitcher } from '../ProfileSwitcher';
import { QuickToggle } from '../QuickToggle';
import { RulesList } from '../RulesList';

import type { PopupState } from './hooks/usePopupState';

interface QuickRuleCreatorProps {
  currentUrl: string;
  activeProfile?: string;
  onRuleCreated: (rule: HeaderRule) => void;
  onCancel: () => void;
}

interface TemplateBrowserProps {
  currentUrl?: string;
  activeProfile?: string;
  onTemplateApply: (rule: HeaderRule) => void;
  onClose: () => void;
}

interface PopupContentProps {
  state: PopupState;
  currentTab: chrome.tabs.Tab | null;
  showQuickCreator: boolean;
  showTemplateBrowser: boolean;
  isCompact: boolean;
  onToggleExtension: () => void;
  onToggleRule: (ruleId: string) => void;
  onEditRule: (ruleId: string) => void;
  onDeleteRule: (ruleId: string) => void;
  onQuickRuleCreated: (rule: HeaderRule) => void;
  onCreateRuleForCurrentPage: () => void;
  onOpenAdvancedRuleCreator: () => void;
  onShowTemplateBrowser: () => void;
  onCancelQuickCreator: () => void;
  onCloseTemplateBrowser: () => void;
  onProfileChange: (profileId: string) => void;
}

function isHttpUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url);
}

export function PopupContent({
  state,
  currentTab,
  showQuickCreator,
  showTemplateBrowser,
  isCompact,
  onToggleExtension,
  onToggleRule,
  onEditRule,
  onDeleteRule,
  onQuickRuleCreated,
  onCreateRuleForCurrentPage,
  onOpenAdvancedRuleCreator,
  onShowTemplateBrowser,
  onCancelQuickCreator,
  onCloseTemplateBrowser,
  onProfileChange,
}: Readonly<PopupContentProps>) {
  const { t } = useI18n();
  const [QuickRuleCreatorComponent, setQuickRuleCreatorComponent] =
    useState<ComponentType<QuickRuleCreatorProps> | null>(null);
  const [TemplateBrowserComponent, setTemplateBrowserComponent] =
    useState<ComponentType<TemplateBrowserProps> | null>(null);

  useEffect(() => {
    if (showQuickCreator && !QuickRuleCreatorComponent) {
      void import('../QuickRuleCreator').then(mod => {
        setQuickRuleCreatorComponent(() => mod.QuickRuleCreator);
      });
    }
  }, [showQuickCreator, QuickRuleCreatorComponent]);

  useEffect(() => {
    if (showTemplateBrowser && !TemplateBrowserComponent) {
      void import('../TemplateBrowser').then(mod => {
        setTemplateBrowserComponent(() => mod.TemplateBrowser);
      });
    }
  }, [showTemplateBrowser, TemplateBrowserComponent]);

  // Filter rules based on active profile
  const filteredRules = state.rules.filter(rule => {
    if (state.activeProfile === 'unassigned') {
      return !rule.profileId || rule.profileId === '';
    }
    return rule.profileId === state.activeProfile;
  });

  const isWebPage = isHttpUrl(currentTab?.url);
  const isFirstRun = state.rules.length === 0;
  const showOnboarding =
    isFirstRun && !showQuickCreator && !showTemplateBrowser;

  return (
    <div className={`${isCompact ? 'p-3 space-y-3' : 'p-4 space-y-4'}`}>
      <QuickToggle
        enabled={state.enabled}
        onToggle={onToggleExtension}
        compact={isCompact}
      />

      {/* Profile Switcher — only meaningful once rules exist */}
      {!isFirstRun && (
        <ProfileSwitcher
          className="w-full"
          profiles={state.profiles}
          activeProfile={state.activeProfile}
          onProfileChange={onProfileChange}
        />
      )}

      {!isWebPage && currentTab !== null && (
        <div
          className="flex items-start gap-2.5 p-2.5 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-300"
          role="status"
        >
          <Globe className="w-4 h-4 shrink-0 mt-0.5 text-gray-500 dark:text-gray-400" />
          <span>
            Browser internal page detected. Header rules only run on http/https
            websites.
          </span>
        </div>
      )}

      {showOnboarding && (
        <div className="text-center py-4 space-y-3">
          <div className="mx-auto w-12 h-12 rounded-full bg-primary-100 dark:bg-primary-900/30 flex items-center justify-center">
            <Zap className="w-6 h-6 text-primary-600 dark:text-primary-400" />
          </div>
          <div>
            <h2 className="font-semibold text-gray-900 dark:text-white">
              {t('popup_onboarding_title')}
            </h2>
            <p className="text-xs text-gray-600 dark:text-gray-300 mt-1">
              {t('popup_onboarding_description')}
            </p>
          </div>
          <button
            type="button"
            onClick={
              isWebPage ? onCreateRuleForCurrentPage : onOpenAdvancedRuleCreator
            }
            className="w-full btn btn-primary btn-sm"
          >
            <Plus className="w-4 h-4 mr-2" />
            {t('action_create_rule')}
          </button>
          <div className="flex items-center justify-center gap-3 text-xs">
            <button
              type="button"
              onClick={onShowTemplateBrowser}
              className="text-primary-600 dark:text-primary-400 hover:underline"
            >
              {t('template_browser_title')}
            </button>
            <span className="text-gray-400 dark:text-gray-500">·</span>
            <button
              type="button"
              onClick={onOpenAdvancedRuleCreator}
              className="text-primary-600 dark:text-primary-400 hover:underline"
            >
              {t('popup_create_advanced_rule')}
            </button>
          </div>
        </div>
      )}

      {!isFirstRun && (
        <RulesList
          rules={filteredRules}
          currentUrl={isWebPage ? currentTab?.url : undefined}
          onToggleRule={onToggleRule}
          onEditRule={onEditRule}
          onDeleteRule={onDeleteRule}
          compact={isCompact}
        />
      )}

      {!isFirstRun && !showQuickCreator && (
        <div className={`${isCompact ? 'space-y-1' : 'space-y-2'}`}>
          {isWebPage && (
            <button
              type="button"
              onClick={onCreateRuleForCurrentPage}
              className={`w-full ${isCompact ? 'p-2' : 'p-3'} border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg hover:border-primary-500 hover:bg-primary-50 dark:hover:bg-primary-900/20 transition-colors group`}
            >
              <div className="flex items-center justify-center space-x-2 text-gray-700 dark:text-gray-300 group-hover:text-primary-600 dark:group-hover:text-primary-400">
                <Plus className={`${isCompact ? 'w-4 h-4' : 'w-5 h-5'}`} />
                <span className={`font-medium ${isCompact ? 'text-sm' : ''}`}>
                  {t('popup_quick_rule')}
                </span>
              </div>
              {!isCompact && (
                <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                  {t('popup_quick_rule_description')}
                </p>
              )}
            </button>
          )}

          <div className={`${isCompact ? 'space-y-1' : 'space-y-2'}`}>
            <button
              type="button"
              onClick={onShowTemplateBrowser}
              className={`w-full btn btn-outline ${isCompact ? 'btn-xs' : 'btn-sm'}`}
            >
              <FileText
                className={`${isCompact ? 'w-3 h-3' : 'w-4 h-4'} mr-2`}
              />
              {t('template_browser_title')}
            </button>

            <button
              type="button"
              onClick={onOpenAdvancedRuleCreator}
              className={`w-full btn btn-secondary ${isCompact ? 'btn-xs' : 'btn-sm'}`}
            >
              {t('popup_create_advanced_rule')}
            </button>
          </div>
        </div>
      )}

      {isWebPage &&
        currentTab?.url &&
        showQuickCreator &&
        QuickRuleCreatorComponent && (
          <QuickRuleCreatorComponent
            currentUrl={currentTab.url}
            activeProfile={state.activeProfile}
            onRuleCreated={onQuickRuleCreated}
            onCancel={onCancelQuickCreator}
          />
        )}

      {showTemplateBrowser && TemplateBrowserComponent && (
        <TemplateBrowserComponent
          currentUrl={isWebPage ? currentTab?.url || '' : ''}
          activeProfile={state.activeProfile}
          onTemplateApply={onQuickRuleCreated}
          onClose={onCloseTemplateBrowser}
        />
      )}
    </div>
  );
}
