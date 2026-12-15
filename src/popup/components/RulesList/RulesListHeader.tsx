import { useI18n } from '@/shared/hooks/useI18n';

interface RulesListHeaderProps {
  rulesCount: number;
  activeRulesCount: number;
  currentUrl?: string | undefined;
}

export function RulesListHeader({
  rulesCount,
  activeRulesCount,
  currentUrl,
}: Readonly<RulesListHeaderProps>) {
  const { t } = useI18n();

  return (
    <div className="flex items-center justify-between">
      <h3 className="text-sm font-medium text-gray-700 dark:text-gray-300">
        {t('tab_rules')} ({rulesCount})
      </h3>
      {currentUrl && activeRulesCount > 0 && (
        <span className="inline-flex items-center font-medium rounded-full bg-primary-100 text-primary-800 dark:bg-primary-900 dark:text-primary-200 px-2 py-1 text-xs">
          {activeRulesCount} {t('status_active')}
        </span>
      )}
    </div>
  );
}
