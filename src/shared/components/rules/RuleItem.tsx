import { CheckCircle, Edit, Eye, EyeOff, Trash2 } from 'lucide-preact';

import { useI18n } from '@/shared/hooks/useI18n';
import type { HeaderRule } from '@/shared/types/rules';

interface RuleItemProps {
  rule: HeaderRule;
  isMatching?: boolean;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  compact?: boolean;
  showPattern?: boolean;
}

export function RuleItem({
  rule,
  isMatching = false,
  onToggle,
  onEdit,
  onDelete,
  compact = false,
  showPattern = true,
}: Readonly<RuleItemProps>) {
  const { t } = useI18n();

  const formatPattern = (targetRule: HeaderRule): string => {
    const { protocol, domain, path } = targetRule.pattern;
    return `${protocol || '*'}://${domain}${path || ''}`;
  };

  return (
    <div
      className={`${compact ? 'p-2' : 'p-3'} rounded-lg border transition-colors ${
        isMatching
          ? 'border-primary-200 bg-primary-50 dark:border-primary-800 dark:bg-primary-900/20'
          : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'
      }`}
    >
      <div className="flex items-center justify-between">
        <div className="flex-1 min-w-0">
          <div className="flex items-center space-x-2">
            <h4
              className={`${compact ? 'text-xs' : 'text-sm'} font-medium text-gray-900 dark:text-white truncate`}
            >
              {rule.name}
            </h4>
            {isMatching && rule.enabled && (
              <span
                className={`inline-flex items-center font-medium rounded-full bg-primary-100 text-primary-800 dark:bg-primary-900 dark:text-primary-200 ${compact ? 'px-1.5 py-0.5 text-xs' : 'px-2 py-1 text-xs'}`}
              >
                <CheckCircle
                  className={`${compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} mr-1`}
                />
                {t('status_active')}
              </span>
            )}
            {!rule.enabled && (
              <span
                className={`inline-flex items-center font-medium rounded-full bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200 ${compact ? 'px-1.5 py-0.5 text-xs' : 'px-2 py-1 text-xs'}`}
              >
                {t('common_disabled')}
              </span>
            )}
          </div>
          {!compact && showPattern && (
            <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 truncate">
              {formatPattern(rule)}
            </p>
          )}
        </div>
        <div className="flex items-end space-x-1 ml-2 flex-col">
          <div
            className={`flex items-center ${compact ? 'space-x-0.5' : 'space-x-1'} ml-2`}
          >
            <button
              type="button"
              onClick={onToggle}
              className={`p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 ${
                rule.enabled
                  ? 'text-success-600'
                  : 'text-gray-500 dark:text-gray-400'
              }`}
              title={rule.enabled ? t('tooltip_disable') : t('tooltip_enable')}
              aria-label={
                rule.enabled ? t('tooltip_disable') : t('tooltip_enable')
              }
            >
              {rule.enabled ? (
                <Eye className={`${compact ? 'w-3 h-3' : 'w-4 h-4'}`} />
              ) : (
                <EyeOff className={`${compact ? 'w-3 h-3' : 'w-4 h-4'}`} />
              )}
            </button>

            <button
              type="button"
              onClick={onEdit}
              className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-primary-600"
              title={t('tooltip_edit')}
              aria-label={t('tooltip_edit')}
            >
              <Edit className={`${compact ? 'w-3 h-3' : 'w-4 h-4'}`} />
            </button>

            <button
              type="button"
              onClick={onDelete}
              className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-error-600"
              title={t('tooltip_delete')}
              aria-label={t('tooltip_delete')}
            >
              <Trash2 className={`${compact ? 'w-3 h-3' : 'w-4 h-4'}`} />
            </button>
          </div>
          {!compact && (
            <span className="text-xs text-gray-600 dark:text-gray-400">
              {rule.headers.length}{' '}
              {rule.headers.length !== 1
                ? t('common_headers')
                : t('rule_header_count_single')}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
