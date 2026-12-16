import { useEffect, useState } from 'preact/hooks';

import { loggers } from '@/shared/utils/debug';
import { ThemeManager } from '@/shared/utils/theme';

// Get logger for this module
const logger = loggers.shared;

export function useThemeManager() {
  const [currentTheme, setCurrentTheme] = useState<'light' | 'dark'>(() =>
    ThemeManager.getInstance().isDarkMode() ? 'dark' : 'light'
  );

  useEffect(() => {
    let cancelled = false;

    const initializeTheme = async () => {
      const themeManager = ThemeManager.getInstance();
      await themeManager.waitForInit();
      if (cancelled) return;

      const resolvedTheme = themeManager.isDarkMode() ? 'dark' : 'light';
      setCurrentTheme(resolvedTheme);
      logger.info(
        '[PopupApp] Initialized theme from ThemeManager:',
        resolvedTheme
      );
    };

    void initializeTheme();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggleTheme = async () => {
    try {
      const newTheme = currentTheme === 'light' ? 'dark' : 'light';
      const themeManager = ThemeManager.getInstance();
      await themeManager.setTheme(newTheme);
      setCurrentTheme(newTheme);
      logger.info(`[PopupApp] Theme switched to: ${newTheme}`);
    } catch (error) {
      logger.error('[PopupApp] Failed to toggle theme:', error);
    }
  };

  return {
    currentTheme,
    handleToggleTheme,
  };
}
