import React, { createContext, useContext } from 'react';
import type { AppContextType } from './data/types';
import { useCloudAppState } from './data/useCloudAppState';
import { useMemoryActions } from './data/useMemoryActions';
import { useEventActions } from './data/useEventActions';
import { useRelationshipActions } from './data/useRelationshipActions';

// Compatibility facade: existing screens keep their public useApp API.
export { calculateRelativeDays, calculateNextOccurrence, calculateDaysTogether, dedupeRecentDuplicateEvents } from './data/models';
const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const state = useCloudAppState();
  const memoryActions = useMemoryActions(state);
  const eventActions = useEventActions(state);
  const relationshipActions = useRelationshipActions(state);
  const { connectionState } = state;
  return <AppContext.Provider value={{
    memories: state.memories, yearStats: state.yearStats, memoriesTruncated: state.memoriesTruncated,
    events: state.events, pendingBindingRequests: state.pendingBindingRequests,
    refreshPendingBindingRequests: state.refreshPendingBindingRequests,
    togetherDate: connectionState.togetherDate, fuzzyHealthMode: connectionState.fuzzyHealthMode,
    isConnected: connectionState.isConnected, inviteCode: connectionState.inviteCode,
    boundInviteCode: connectionState.boundInviteCode,
    ...memoryActions, ...eventActions, ...relationshipActions,
  }}>{children}</AppContext.Provider>;
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within an AppProvider');
  return context;
};
