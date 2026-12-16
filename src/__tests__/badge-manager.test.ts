import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BadgeManager } from '@/background/services/badge-manager';
import type { HeaderRule } from '@/shared/types/rules';

function makeRule(overrides: Partial<HeaderRule> = {}): HeaderRule {
  return {
    id: 'rule_1',
    name: 'Test rule',
    enabled: true,
    pattern: { protocol: '*', domain: '*.example.com', path: '/*' },
    headers: [
      { name: 'X-Test', value: '1', operation: 'set', target: 'request' },
    ],
    priority: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('BadgeManager.updateBadgeForTab', () => {
  beforeEach(() => {
    vi.mocked(chrome.action.setBadgeText).mockClear();
  });

  it('counts rules with wildcard domains that match the tab url', async () => {
    await BadgeManager.updateBadgeForTab(
      1,
      'https://api.example.com/v1/users',
      true,
      { rule_1: makeRule() }
    );

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '1',
      tabId: 1,
    });
  });

  it('clears the badge when no rule matches the tab url', async () => {
    await BadgeManager.updateBadgeForTab(1, 'https://other-site.org/', true, {
      rule_1: makeRule(),
    });

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '',
      tabId: 1,
    });
  });

  it('ignores disabled rules', async () => {
    await BadgeManager.updateBadgeForTab(
      1,
      'https://api.example.com/v1/users',
      true,
      { rule_1: makeRule({ enabled: false }) }
    );

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '',
      tabId: 1,
    });
  });

  it('clears the per-tab badge when the extension is disabled so global OFF shows', async () => {
    await BadgeManager.updateBadgeForTab(
      1,
      'https://api.example.com/v1/users',
      false,
      { rule_1: makeRule() }
    );

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '',
      tabId: 1,
    });
  });

  it('clears the badge on non-http(s) URLs like chrome:// pages', async () => {
    await BadgeManager.updateBadgeForTab(1, 'chrome://extensions/', true, {
      rule_1: makeRule({ pattern: { protocol: '*', domain: '*', path: '/*' } }),
    });

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '',
      tabId: 1,
    });
  });

  it('filters matching rules by activeProfile', async () => {
    const rules = {
      rule_dev: makeRule({ id: 'rule_dev', profileId: 'dev-profile' }),
      rule_prod: makeRule({ id: 'rule_prod', profileId: 'prod-profile' }),
      rule_unassigned: makeRule({ id: 'rule_unassigned' }),
    };

    await BadgeManager.updateBadgeForTab(
      1,
      'https://api.example.com/v1/users',
      true,
      rules,
      'dev-profile'
    );

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '1',
      tabId: 1,
    });

    vi.mocked(chrome.action.setBadgeText).mockClear();

    await BadgeManager.updateBadgeForTab(
      1,
      'https://api.example.com/v1/users',
      true,
      rules,
      'unassigned'
    );

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '1',
      tabId: 1,
    });
  });
});

describe('BadgeManager.updateBadge', () => {
  beforeEach(() => {
    vi.mocked(chrome.action.setBadgeText).mockClear();
    vi.mocked(chrome.action.setBadgeBackgroundColor).mockClear();
  });

  it('sets OFF badge and clears per-tab overrides when disabled', async () => {
    vi.mocked(
      chrome.tabs.query as (
        queryInfo: chrome.tabs.QueryInfo
      ) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValueOnce([
      { id: 10, url: 'https://api.example.com/' } as chrome.tabs.Tab,
    ]);

    await BadgeManager.updateBadge(
      false,
      {
        rule_1: makeRule({ profileId: 'dev-profile' }),
      },
      'dev-profile'
    );

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: 'OFF' });
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({
      text: '',
      tabId: 10,
    });
  });

  it('counts only activeProfile enabled rules', async () => {
    await BadgeManager.updateBadge(
      true,
      {
        rule_dev: makeRule({ id: 'rule_dev', profileId: 'dev-profile' }),
        rule_prod: makeRule({ id: 'rule_prod', profileId: 'prod-profile' }),
      },
      'dev-profile'
    );

    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '1' });
  });
});
