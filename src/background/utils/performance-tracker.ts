/**
 * Performance tracking utilities
 */

import { AnalyticsMonitor } from '@/lib/integrations/analytics-monitor';
import type { HeaderRule } from '@/shared/types/rules';
import { loggers } from '@/shared/utils/debug';

// Get logger for this module
const logger = loggers.shared;

export class BackgroundPerformanceTracker {
  /**
   * Set up request monitoring for performance tracking.
   * Chrome declarativeNetRequest executes rules natively; real rule stats
   * are updated when rules are compiled or analyzed.
   */
  static setupRequestMonitoring(): void {
    logger.info('[RequestKit] Performance tracking ready');
  }

  /**
   * Synchronize active rule counts with analytics without fabricating executions.
   */
  static updateActiveRuleStats(activeRules: HeaderRule[]): void {
    if (activeRules.length === 0) return;
    const analyticsMonitor = AnalyticsMonitor.getInstance();
    analyticsMonitor.updateRuleStats(activeRules);
  }
}
