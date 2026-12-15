/**
 * Chrome declarativeNetRequest rules conversion service
 */

import { CHROME_LIMITS } from '@/config/constants';
import { performanceService } from '@/devtools/services/PerformanceService';
import { VariableResolver } from '@/lib/core/variable-resolver';
import { AnalyticsMonitor } from '@/lib/integrations/analytics-monitor';
import { PerformanceMonitor } from '@/lib/integrations/performance-monitor';
import type { HeaderRule, HeaderEntry } from '@/shared/types/rules';
import type { ExtensionSettings } from '@/shared/types/storage';
import type { VariableContext } from '@/shared/types/variables';
import { ChromeApiUtils } from '@/shared/utils/chrome-api';
import { loggers } from '@/shared/utils/debug';

import type { ChromeRule } from '../types/service-worker';

// Get logger for this module
const logger = loggers.shared;

// Chrome rules converter specific interfaces
interface UrlPattern {
  protocol?: string;
  domain: string;
  path?: string;
  port?: string;
  query?: string;
}

type UpdateDynamicRulesArgs = [
  isEnabled: boolean,
  rules: Record<string, HeaderRule>,
  activeProfile: string,
  baseContext: VariableContext,
  settings: ExtensionSettings,
];

export class ChromeRulesConverter {
  private static updateInFlight: Promise<void> | null = null;
  private static pendingUpdateArgs: UpdateDynamicRulesArgs | null = null;

  private static buildModifyHeaderInfo(header: {
    name: string;
    operation: string;
    value: string;
  }): chrome.declarativeNetRequest.ModifyHeaderInfo {
    const operation =
      header.operation as chrome.declarativeNetRequest.HeaderOperation;
    if (operation === 'remove') {
      return {
        header: header.name,
        operation,
      };
    }
    return {
      header: header.name,
      operation,
      value: header.value,
    };
  }

  /**
   * Convert RequestKit rules to Chrome declarativeNetRequest format
   */
  static async convertToDeclarativeNetRequestRules(
    headerRules: Record<string, HeaderRule>,
    activeProfile: string,
    baseContext: VariableContext,
    _settings: ExtensionSettings
  ): Promise<ChromeRule[]> {
    const chromeRules: ChromeRule[] = [];
    logger.info(
      `[Background] Converting ${Object.keys(headerRules).length} rules to Chrome format`
    );

    // Update analytics with current rule stats
    const analyticsMonitor = AnalyticsMonitor.getInstance();
    analyticsMonitor.updateRuleStats(Object.values(headerRules));

    for (const rule of Object.values(headerRules)) {
      if (!rule.enabled) {
        continue;
      }

      // Handle profile-based rule filtering
      if (activeProfile === 'unassigned') {
        if (rule.profileId) {
          continue;
        }
      } else {
        if (rule.profileId && rule.profileId !== activeProfile) {
          continue;
        }
        if (!rule.profileId) {
          continue;
        }
      }

      const perfTimer = PerformanceMonitor.startRuleExecution(rule.id);

      try {
        const requestHeaders = rule.headers.filter(
          header => header.target === 'request' || !header.target
        );
        const responseHeaders = rule.headers.filter(
          header => header.target === 'response'
        );

        const validRequestHeaders = await this.processHeaders(
          requestHeaders,
          rule.id,
          baseContext,
          'request'
        );

        const validResponseHeaders = await this.processHeaders(
          responseHeaders,
          rule.id,
          baseContext,
          'response'
        );

        if (
          validRequestHeaders.length === 0 &&
          validResponseHeaders.length === 0
        ) {
          logger.warn(`No valid headers found in rule ${rule.id}`);
          continue;
        }

        const resourceTypes =
          rule.resourceTypes && rule.resourceTypes.length > 0
            ? rule.resourceTypes
            : ['main_frame', 'sub_frame', 'xmlhttprequest', 'other'];

        const chromeRule: ChromeRule = {
          id: chromeRules.length + 1, // Chrome requires unique positive numeric IDs starting from 1
          priority: rule.priority || 1,
          condition: {
            urlFilter: this.buildUrlFilter(rule.pattern),
            resourceTypes:
              resourceTypes as chrome.declarativeNetRequest.ResourceType[],
          },
          action: {
            type: 'modifyHeaders',
          },
        };

        if (validRequestHeaders.length > 0) {
          chromeRule.action.requestHeaders = validRequestHeaders.map(header =>
            this.buildModifyHeaderInfo(header)
          );
        }

        if (validResponseHeaders.length > 0) {
          chromeRule.action.responseHeaders = validResponseHeaders.map(header =>
            this.buildModifyHeaderInfo(header)
          );
        }

        chromeRules.push(chromeRule);

        PerformanceMonitor.endRuleExecution(perfTimer);
        const executionTime = performance.now() - perfTimer.startTime;

        analyticsMonitor.trackRuleUsage(
          rule.id,
          rule.name,
          true,
          executionTime
        );

        performanceService.trackRuleExecution(
          rule.id,
          rule.name,
          executionTime,
          executionTime * 0.3,
          executionTime * 0.7,
          true
        );
      } catch (error) {
        logger.error(`Failed to convert rule ${rule.id}:`, error);

        PerformanceMonitor.endRuleExecution(perfTimer);

        analyticsMonitor.trackError({
          type: 'rule_error',
          message: `Failed to convert rule: ${error instanceof Error ? error.message : 'Unknown error'}`,
          ruleId: rule.id,
          severity: 'medium',
        });
        const executionTime = performance.now() - perfTimer.startTime;
        analyticsMonitor.trackRuleUsage(
          rule.id,
          rule.name,
          false,
          executionTime
        );

        performanceService.trackRuleExecution(
          rule.id,
          rule.name,
          executionTime,
          executionTime * 0.3,
          executionTime * 0.7,
          false,
          error instanceof Error ? error.message : 'Unknown error'
        );
      }
    }

    logger.info(`Converted ${chromeRules.length} rules to Chrome format`);
    return chromeRules;
  }

  /**
   * Process headers with variable resolution and validation
   */
  private static async processHeaders(
    headers: HeaderEntry[],
    ruleId: string,
    baseContext: VariableContext,
    target: 'request' | 'response'
  ): Promise<Array<{ name: string; operation: string; value: string }>> {
    const validHeaders = [];

    for (const header of headers) {
      const isValidName =
        header.name &&
        !header.name.startsWith('-') &&
        !header.name.startsWith('_') &&
        header.name.match(/^[a-zA-Z0-9-]+$/);

      if (!isValidName) {
        logger.warn(
          `Invalid ${target} header name "${header.name}" in rule ${ruleId}`
        );
        continue;
      }

      let resolvedValue = header.value;
      if (
        header.operation !== 'remove' &&
        header.value &&
        (header.value.includes('${') || header.value.includes('{{'))
      ) {
        try {
          const cacheKey = `${ruleId}_${target}_${header.name}_${header.value}`;
          resolvedValue = await this.resolveHeaderValue(
            header.value,
            baseContext,
            cacheKey
          );
        } catch (error) {
          logger.error(
            `[RequestKit] Variable pre-resolution failed for ${header.name}:`,
            error
          );
          resolvedValue = header.value;
        }
      }

      validHeaders.push({
        name: header.name,
        operation: header.operation,
        value: resolvedValue,
      });
    }

    return validHeaders;
  }

  /**
   * Resolve variables in a header value with caching
   */
  private static async resolveHeaderValue(
    value: string,
    context: VariableContext,
    _cacheKey?: string
  ): Promise<string> {
    const parseResult = VariableResolver.parseTemplate(value);

    if (!parseResult.variables.length && !parseResult.functions.length) {
      return value;
    }

    try {
      const result = await VariableResolver.resolve(value, context);

      if (result.success && result.value) {
        let finalValue = result.value;

        if (finalValue.includes('${') || finalValue.includes('{{')) {
          const recursiveResult = await VariableResolver.resolve(
            finalValue,
            context
          );

          if (recursiveResult.success && recursiveResult.value) {
            finalValue = recursiveResult.value;
          }
        }

        return finalValue;
      }

      logger.warn(`Variable resolution failed for "${value}":`, result.error);
      return value;
    } catch (error) {
      logger.error(`Variable resolution error for "${value}":`, error);
      return value;
    }
  }

  /**
   * Build URL filter for Chrome declarativeNetRequest
   */
  static buildUrlFilter(pattern: UrlPattern): string {
    let filter = '';

    // Protocol
    if (pattern.protocol && pattern.protocol !== '*') {
      filter += `${pattern.protocol}://`;
    } else {
      filter += '*://';
    }

    // Domain
    filter += pattern.domain;

    // Port (when explicitly specified and not wildcard)
    if (pattern.port && pattern.port !== '*') {
      filter += `:${pattern.port}`;
    }

    const hasQuery = Boolean(pattern.query && pattern.query !== '*');

    // Path - Chrome declarativeNetRequest requires wildcards for proper matching
    if (pattern.path && pattern.path !== '/*') {
      let path = pattern.path.startsWith('/')
        ? pattern.path
        : `/${pattern.path}`;

      if (!path.includes('*') && !hasQuery) {
        path += '*';
      }

      filter += path;
    } else {
      filter += '/*';
    }

    // Query (when explicitly specified and not wildcard)
    if (hasQuery && pattern.query) {
      const normalizedQuery = pattern.query.startsWith('?')
        ? pattern.query
        : `?${pattern.query}`;
      filter += normalizedQuery.includes('*')
        ? normalizedQuery
        : `${normalizedQuery}*`;
    }

    return filter;
  }

  /**
   * Get all current dynamic rule IDs
   */
  static async getAllDynamicRuleIds(): Promise<number[]> {
    const rules = await ChromeApiUtils.declarativeNetRequest.getDynamicRules();
    return rules.map(rule => rule.id);
  }

  /**
   * Update dynamic rules in Chrome (serialized via a single-flight coalesced queue)
   */
  static async updateDynamicRules(
    isEnabled: boolean,
    rules: Record<string, HeaderRule>,
    activeProfile: string,
    baseContext: VariableContext,
    settings: ExtensionSettings
  ): Promise<void> {
    this.pendingUpdateArgs = [
      isEnabled,
      rules,
      activeProfile,
      baseContext,
      settings,
    ];

    if (this.updateInFlight) {
      return this.updateInFlight;
    }

    const drainQueue = async () => {
      try {
        while (this.pendingUpdateArgs) {
          const args = this.pendingUpdateArgs;
          this.pendingUpdateArgs = null;
          await this.executeUpdateDynamicRules(...args);
        }
      } finally {
        this.updateInFlight = null;
      }

      const nextArgs = this.pendingUpdateArgs as UpdateDynamicRulesArgs | null;
      if (nextArgs) {
        this.pendingUpdateArgs = null;
        await this.updateDynamicRules(...nextArgs);
      }
    };

    this.updateInFlight = drainQueue();
    return this.updateInFlight;
  }

  /**
   * Execute a single dynamic rules update against Chrome declarativeNetRequest
   */
  private static async executeUpdateDynamicRules(
    isEnabled: boolean,
    rules: Record<string, HeaderRule>,
    activeProfile: string,
    baseContext: VariableContext,
    settings: ExtensionSettings
  ): Promise<void> {
    try {
      if (!isEnabled) {
        const existingRuleIds = await this.getAllDynamicRuleIds();
        if (existingRuleIds.length > 0) {
          await ChromeApiUtils.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: existingRuleIds,
          });
        }
        logger.info('All dynamic rules removed (extension disabled)');
        return;
      }

      const chromeRules = await this.convertToDeclarativeNetRequestRules(
        rules,
        activeProfile,
        baseContext,
        settings
      );

      // Respect Chrome's dynamic rule cap (5,000), allowing explicit higher-than-legacy
      // or smaller configured limits while lifting the old 100-rule default cap.
      const configuredMax = settings?.performance?.maxRules;
      const maxRules =
        typeof configuredMax === 'number' && configuredMax > 0
          ? Math.min(configuredMax, CHROME_LIMITS.MAX_DYNAMIC_RULES)
          : CHROME_LIMITS.MAX_DYNAMIC_RULES;

      if (chromeRules.length > maxRules) {
        logger.warn(
          `Too many rules (${chromeRules.length}), limiting to ${maxRules}`
        );
        chromeRules.splice(maxRules);
      }

      const existingRuleIds = await this.getAllDynamicRuleIds();

      await ChromeApiUtils.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: existingRuleIds,
        addRules: chromeRules as chrome.declarativeNetRequest.Rule[],
      });

      logger.info(`Updated ${chromeRules.length} dynamic rules`);

      if (
        settings?.notifications?.enabled &&
        settings.notifications.showRuleMatches &&
        chromeRules.length > 0
      ) {
        ChromeApiUtils.notifications.create(`rules-updated-${Date.now()}`, {
          type: 'basic',
          iconUrl: ChromeApiUtils.runtime.getURL('assets/icons/icon-48.png'),
          title: 'RequestKit Rules Updated',
          message: `${chromeRules.length} rules are now active`,
        });
      }
    } catch (error) {
      logger.error('Failed to update dynamic rules:', error);

      if (
        settings?.notifications?.enabled &&
        settings.notifications.showErrors
      ) {
        ChromeApiUtils.notifications.create(`error-${Date.now()}`, {
          type: 'basic',
          iconUrl: ChromeApiUtils.runtime.getURL('assets/icons/icon-48.png'),
          title: 'RequestKit Error',
          message: 'Failed to update dynamic rules. Check console for details.',
        });
      }
    }
  }
}
