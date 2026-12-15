/**
 * Extension badge management service
 */

import { matchURLPattern } from '@/lib/core/pattern-matcher';
import type { HeaderRule } from '@/shared/types/rules';
import { ChromeApiUtils } from '@/shared/utils/chrome-api';
import { loggers } from '@/shared/utils/debug';

// Get logger for this module
const logger = loggers.shared;

export class BadgeManager {
  /**
   * Check whether a URL is an http(s) page that header rules can apply to
   */
  static isHttpUrl(url?: string): boolean {
    if (!url) return false;
    try {
      const protocol = new URL(url).protocol;
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }

  /**
   * Check whether a rule belongs to the active profile (if specified)
   */
  static matchesActiveProfile(
    rule: HeaderRule,
    activeProfile?: string
  ): boolean {
    if (!activeProfile) return true;
    if (activeProfile === 'unassigned') {
      return !rule.profileId;
    }
    return rule.profileId === activeProfile;
  }

  /**
   * Update extension badge based on current state
   */
  static async updateBadge(
    isEnabled: boolean,
    rules: Record<string, HeaderRule>,
    activeProfile?: string
  ): Promise<void> {
    try {
      const activeRulesCount = Object.values(rules).filter(
        rule => rule.enabled && this.matchesActiveProfile(rule, activeProfile)
      ).length;

      if (!isEnabled) {
        await ChromeApiUtils.action.setBadgeText({ text: 'OFF' });
        await ChromeApiUtils.action.setBadgeBackgroundColor({
          color: '#ef4444',
        });

        // Clear any per-tab badge overrides so the global 'OFF' badge is visible on every tab
        try {
          const tabs = await ChromeApiUtils.tabs.query({});
          await Promise.all(
            tabs
              .filter(tab => typeof tab.id === 'number')
              .map(tab =>
                ChromeApiUtils.action
                  .setBadgeText({ text: '', tabId: tab.id as number })
                  .catch(() => {
                    // Ignore tabs that closed concurrently
                  })
              )
          );
        } catch {
          // Ignore tab query errors
        }
      } else if (activeRulesCount > 0) {
        await ChromeApiUtils.action.setBadgeText({
          text: activeRulesCount.toString(),
        });
        await ChromeApiUtils.action.setBadgeBackgroundColor({
          color: '#22c55e',
        });
      } else {
        await ChromeApiUtils.action.setBadgeText({ text: '' });
      }
    } catch (error) {
      logger.error('Failed to update badge:', error);
    }
  }

  /**
   * Update badge for specific tab
   */
  static async updateBadgeForTab(
    tabId: number,
    url: string,
    isEnabled: boolean,
    rules: Record<string, HeaderRule>,
    activeProfile?: string
  ): Promise<void> {
    try {
      if (!isEnabled) {
        // Clear per-tab override so global 'OFF' badge shows through
        await ChromeApiUtils.action.setBadgeText({ text: '', tabId });
        return;
      }

      if (!this.isHttpUrl(url)) {
        await ChromeApiUtils.action.setBadgeText({ text: '', tabId });
        return;
      }

      // Count matching rules for this URL using the same pattern matcher
      // and profile scope the rule engine uses.
      const matchingRules = Object.values(rules).filter(rule => {
        if (!rule.enabled) return false;
        if (!this.matchesActiveProfile(rule, activeProfile)) return false;
        try {
          return matchURLPattern(url, rule.pattern).matches;
        } catch {
          return false;
        }
      });

      if (matchingRules.length > 0) {
        await ChromeApiUtils.action.setBadgeText({
          text: matchingRules.length.toString(),
          tabId,
        });
        await ChromeApiUtils.action.setBadgeBackgroundColor({
          color: '#3b82f6',
          tabId,
        });
      } else {
        await ChromeApiUtils.action.setBadgeText({ text: '', tabId });
      }
    } catch (error) {
      logger.error('Failed to update badge for tab:', error);
    }
  }
}
