import { X } from 'lucide-preact';
import { useEffect } from 'preact/hooks';

import { useI18n } from '@/shared/hooks/useI18n';
import type { HeaderRule } from '@/shared/types/rules';

import { useQuickRuleCreator } from './hooks/useQuickRuleCreator';
import { QuickRuleForm } from './QuickRuleForm';

interface QuickRuleCreatorProps {
  currentUrl: string;
  activeProfile?: string;
  onRuleCreated: (rule: HeaderRule) => void;
  onCancel: () => void;
}

export function QuickRuleCreator({
  currentUrl,
  activeProfile,
  onRuleCreated,
  onCancel,
}: Readonly<QuickRuleCreatorProps>) {
  const { t } = useI18n();
  const {
    ruleName,
    setRuleName,
    headerName,
    setHeaderName,
    headerValue,
    setHeaderValue,
    isSubmitting,
    domain,
    handleSubmit,
  } = useQuickRuleCreator(currentUrl, onRuleCreated, activeProfile);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  return (
    <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-4 bg-gray-50 dark:bg-gray-800">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-gray-900 dark:text-white">
          {t('quick_rule_title')} {domain}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded"
          title={t('common_cancel')}
          aria-label={t('common_cancel')}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <QuickRuleForm
        ruleName={ruleName}
        setRuleName={setRuleName}
        headerName={headerName}
        setHeaderName={setHeaderName}
        headerValue={headerValue}
        setHeaderValue={setHeaderValue}
        isSubmitting={isSubmitting}
        domain={domain}
        onSubmit={handleSubmit}
        onCancel={onCancel}
      />

      <p className="text-xs text-gray-600 dark:text-gray-400 mt-2">
        {t('quick_rule_description')} {domain}
      </p>
    </div>
  );
}
