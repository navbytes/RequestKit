/**
 * Chrome Storage API utilities
 */

/**
 * Chrome Storage API wrapper
 */

// Get logger for this module
import { STORAGE_KEYS } from '@/config/constants';
import { loggers } from '@/shared/utils/debug';

const logger = loggers.shared;

// chrome.storage can reject transiently in MV3 (most often "No SW" when the
// service worker is starting, stopping, or reloading). Every operation here is
// idempotent, so bounded retries are safe.
const RETRY_DELAYS_MS = [50, 200, 500];

const SYNC_MIGRATION_MARKER = '__requestkit_sync_migrated_v1';

const MIGRATED_STORAGE_KEYS: readonly string[] = [
  STORAGE_KEYS.RULES,
  STORAGE_KEYS.PROFILES,
  STORAGE_KEYS.ACTIVE_PROFILE,
  STORAGE_KEYS.SETTINGS,
  STORAGE_KEYS.VARIABLES,
  STORAGE_KEYS.STATS,
  STORAGE_KEYS.PROFILE_STATS,
  STORAGE_KEYS.TEMPLATES,
  'customTemplates',
  STORAGE_KEYS.VERSION,
  STORAGE_KEYS.LAST_BACKUP,
  'theme',
];

let migrationPromise: Promise<void> | null = null;

export async function withStorageRetry<T>(op: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await op();
    } catch (error) {
      if (attempt >= RETRY_DELAYS_MS.length) {
        throw error;
      }
      await new Promise(resolve =>
        setTimeout(resolve, RETRY_DELAYS_MS[attempt])
      );
    }
  }
}

async function runSyncToLocalMigration(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return;
  }

  const markerResult = (await withStorageRetry(() =>
    chrome.storage.local.get([SYNC_MIGRATION_MARKER])
  )) as Record<string, unknown>;

  if (markerResult?.[SYNC_MIGRATION_MARKER] === true) {
    return;
  }

  let syncData: Record<string, unknown> = {};
  if (chrome.storage.sync?.get) {
    try {
      syncData =
        ((await withStorageRetry(() =>
          chrome.storage.sync.get([...MIGRATED_STORAGE_KEYS])
        )) as Record<string, unknown>) || {};
    } catch (error) {
      logger.warn(
        'Failed to read legacy chrome.storage.sync during migration:',
        error
      );
      return;
    }
  }

  const presentSyncKeys = MIGRATED_STORAGE_KEYS.filter(
    key => syncData[key] !== undefined
  );

  const toWrite: Record<string, unknown> = {
    [SYNC_MIGRATION_MARKER]: true,
  };

  if (presentSyncKeys.length > 0) {
    const existingLocal =
      ((await withStorageRetry(() =>
        chrome.storage.local.get(presentSyncKeys)
      )) as Record<string, unknown>) || {};

    for (const key of presentSyncKeys) {
      if (existingLocal[key] === undefined) {
        toWrite[key] = syncData[key];
      }
    }
  }

  await withStorageRetry(() => chrome.storage.local.set(toWrite));

  if (presentSyncKeys.length > 0 && chrome.storage.sync?.remove) {
    try {
      await withStorageRetry(() => chrome.storage.sync.remove(presentSyncKeys));
    } catch (error) {
      logger.warn(
        'Migrated data to chrome.storage.local, but failed to clean up legacy sync keys:',
        error
      );
    }
  }
}

function ensureMigratedFromSync(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = runSyncToLocalMigration().catch(error => {
      migrationPromise = null;
      logger.warn('Storage migration from sync to local failed:', error);
    });
  }
  return migrationPromise;
}

export const StorageApi = {
  /**
   * Ensure one-time migration of legacy chrome.storage.sync data to chrome.storage.local
   */
  async migrateFromSyncToLocal(): Promise<void> {
    await ensureMigratedFromSync();
  },

  /**
   * Reset memoized migration promise (for unit tests)
   */
  resetMigrationStateForTests(): void {
    migrationPromise = null;
  },

  /**
   * Get data from primary extension storage (chrome.storage.local, with one-time sync migration)
   */
  async get(
    keys?: string | string[] | Record<string, unknown>
  ): Promise<unknown> {
    try {
      await ensureMigratedFromSync();
      return await withStorageRetry(() => chrome.storage.local.get(keys));
    } catch (error) {
      logger.error('Failed to get from storage:', error);
      throw error;
    }
  },

  /**
   * Set data in primary extension storage (chrome.storage.local)
   */
  async set(items: Record<string, unknown>): Promise<void> {
    try {
      await withStorageRetry(() => chrome.storage.local.set(items));
    } catch (error) {
      logger.error('Failed to set storage:', error);
      throw error;
    }
  },

  /**
   * Remove data from primary extension storage (chrome.storage.local)
   */
  async remove(keys: string | string[]): Promise<void> {
    try {
      await withStorageRetry(() => chrome.storage.local.remove(keys));
    } catch (error) {
      logger.error('Failed to remove from storage:', error);
      throw error;
    }
  },

  /**
   * Get data from local storage
   */
  async getLocal(
    keys?: string | string[] | Record<string, unknown>
  ): Promise<unknown> {
    try {
      return await withStorageRetry(() => chrome.storage.local.get(keys));
    } catch (error) {
      logger.error('Failed to get from local storage:', error);
      throw error;
    }
  },

  /**
   * Set data in local storage
   */
  async setLocal(items: Record<string, unknown>): Promise<void> {
    try {
      await withStorageRetry(() => chrome.storage.local.set(items));
    } catch (error) {
      logger.error('Failed to set local storage:', error);
      throw error;
    }
  },

  /**
   * Remove data from local storage
   */
  async removeLocal(keys: string | string[]): Promise<void> {
    try {
      await withStorageRetry(() => chrome.storage.local.remove(keys));
    } catch (error) {
      logger.error('Failed to remove from local storage:', error);
      throw error;
    }
  },

  /**
   * Add storage change listener
   */
  addListener(
    callback: (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => void
  ): void {
    chrome.storage.onChanged.addListener(callback);
  },

  /**
   * Remove storage change listener
   */
  removeListener(
    callback: (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => void
  ): void {
    chrome.storage.onChanged.removeListener(callback);
  },

  /**
   * Sync storage operations (explicitly targets chrome.storage.sync with retries)
   */
  sync: {
    /**
     * Get data from sync storage
     */
    async get(
      keys?: string | string[] | Record<string, unknown>
    ): Promise<unknown> {
      try {
        return await withStorageRetry(() => chrome.storage.sync.get(keys));
      } catch (error) {
        logger.error('Failed to get from sync storage:', error);
        throw error;
      }
    },

    /**
     * Set data in sync storage
     */
    async set(items: Record<string, unknown>): Promise<void> {
      try {
        await withStorageRetry(() => chrome.storage.sync.set(items));
      } catch (error) {
        logger.error('Failed to set sync storage:', error);
        throw error;
      }
    },

    /**
     * Remove data from sync storage
     */
    async remove(keys: string | string[]): Promise<void> {
      try {
        await withStorageRetry(() => chrome.storage.sync.remove(keys));
      } catch (error) {
        logger.error('Failed to remove from sync storage:', error);
        throw error;
      }
    },
  },

  /**
   * Local storage operations
   */
  local: {
    /**
     * Get data from local storage
     */
    async get(
      keys?: string | string[] | Record<string, unknown>
    ): Promise<unknown> {
      try {
        return await withStorageRetry(() => chrome.storage.local.get(keys));
      } catch (error) {
        logger.error('Failed to get from local storage:', error);
        throw error;
      }
    },

    /**
     * Set data in local storage
     */
    async set(items: Record<string, unknown>): Promise<void> {
      try {
        await withStorageRetry(() => chrome.storage.local.set(items));
      } catch (error) {
        logger.error('Failed to set local storage:', error);
        throw error;
      }
    },

    /**
     * Remove data from local storage
     */
    async remove(keys: string | string[]): Promise<void> {
      try {
        await withStorageRetry(() => chrome.storage.local.remove(keys));
      } catch (error) {
        logger.error('Failed to remove from local storage:', error);
        throw error;
      }
    },
  },

  /**
   * Storage change events
   */
  onChanged: {
    addListener(
      callback: (
        changes: Record<string, chrome.storage.StorageChange>,
        areaName: string
      ) => void
    ): void {
      chrome.storage.onChanged.addListener(callback);
    },

    removeListener(
      callback: (
        changes: Record<string, chrome.storage.StorageChange>,
        areaName: string
      ) => void
    ): void {
      chrome.storage.onChanged.removeListener(callback);
    },
  },
};
