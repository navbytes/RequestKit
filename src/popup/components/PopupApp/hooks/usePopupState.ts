import { useState } from 'preact/hooks';

import type { Profile } from '@/shared/types/profiles';
import type { HeaderRule } from '@/shared/types/rules';
import type { ExtensionSettings } from '@/shared/types/storage';

export interface PopupState {
  enabled: boolean;
  rules: HeaderRule[];
  profiles: Profile[];
  activeRulesCount: number;
  loading: boolean;
  error: string | null;
  settings: ExtensionSettings | null;
  activeProfile: string;
}

export function usePopupState() {
  const [state, setState] = useState<PopupState>({
    enabled: true,
    rules: [],
    profiles: [],
    activeRulesCount: 0,
    loading: true,
    error: null,
    settings: null,
    activeProfile: 'dev-profile',
  });

  return {
    state,
    setState,
  };
}
