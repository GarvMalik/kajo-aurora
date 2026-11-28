import { createContext, useContext } from 'react';
import type { Place } from '../engine/types.ts';
import type { OutlookState } from './hooks/useOutlook.ts';

export interface AppCtx extends OutlookState {
  place: Place;
  now: Date;
  openLocation: () => void;
  refreshData: () => Promise<void>;
}

export const AppContext = createContext<AppCtx | null>(null);

export function useApp(): AppCtx {
  const c = useContext(AppContext);
  if (!c) throw new Error('useApp must be used inside <AppContext.Provider>');
  return c;
}
