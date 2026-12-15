import { FileText } from 'lucide-preact';

import { RuleItem } from '@/shared/components/rules/RuleItem';
import { useI18n } from '@/shared/hooks/useI18n';
import type { HeaderRule } from '@/shared/types/rules';

import { useRulesList } from './hooks/useRulesList';
import { RulesListHeader } from './RulesListHeader';

interface RulesListProps {
  rules: HeaderRule[];
  currentUrl?: string | undefined;
  onToggleRule: (ruleId: string) => void;
  onEditRule: (ruleId: string) => void;
  onDeleteRule: (ruleId: string) => void;
  compact?: boolean;
}

export function RulesList({
  rules,
  currentUrl,
  onToggleRule,
  onEditRule,
  onDeleteRule,
  compact = false,
}: Readonly<RulesListProps>) {
  const { t } = useI18n();
  const { matchingRules, activeRules, otherRules } = useRulesList(
    rules,
    currentUrl
  );

  if (rules.length === 0) {
    return (
      <div className="text-center py-6">
        <div className="flex justify-center mb-3">
          <FileText className="w-10 h-10 text-gray-400 dark:text-gray-500" />
        </div>
        <h3 className="text-sm font-medium text-gray-900 dark:text-white mb-1">
          {t('rules_empty_state_title')}
        </h3>
        <p className="text-xs text-gray-600 dark:text-gray-400">
          {t('rules_empty_description')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <RulesListHeader
        rulesCount={rules.length}
        activeRulesCount={activeRules.length}
        currentUrl={currentUrl}
      />

      <div className="space-y-2">
        {/* Matching rules first */}
        {matchingRules.map(rule => (
          <RuleItem
            key={rule.id}
            rule={rule}
            isMatching={true}
            onToggle={() => onToggleRule(rule.id)}
            onEdit={() => onEditRule(rule.id)}
            onDelete={() => onDeleteRule(rule.id)}
            compact={compact}
          />
        ))}

        {/* Other rules */}
        {otherRules.map(rule => (
          <RuleItem
            key={rule.id}
            rule={rule}
            isMatching={false}
            onToggle={() => onToggleRule(rule.id)}
            onEdit={() => onEditRule(rule.id)}
            onDelete={() => onDeleteRule(rule.id)}
            compact={compact}
          />
        ))}
      </div>
    </div>
  );
}
