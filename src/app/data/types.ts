import type { Memory, AnniversaryEvent, YearStat } from '@/shared/types';

export interface ConnectResult {
  ok: boolean;
  pending?: boolean;
  message?: string;
}

export interface PendingBindingRequest {
  id: string;
  inviteCode: string;
  createdAt: string;
  expiresAt: string;
  requester: {
    id: string;
    name: string;
    email: string;
    invitationCode: string;
  };
}

export interface AppContextType {
  memories: Memory[];
  yearStats: YearStat[];
  /** True when the timeline holds only the newest slice because the page cap was reached. */
  memoriesTruncated: boolean;
  addMemory: (memory: Omit<Memory, 'id' | 'rotation'>) => Promise<void>;
  addMemoriesBatch: (memories: Array<Omit<Memory, 'id' | 'rotation'>>) => Promise<number>;
  updateMemory: (id: string, updates: Partial<Omit<Memory, 'id'>>) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
  events: AnniversaryEvent[];
  addEvent: (event: Omit<AnniversaryEvent, 'id'>) => Promise<void>;
  updateEvent: (id: string, updates: Partial<Omit<AnniversaryEvent, 'id'>>) => Promise<void>;
  deleteEvent: (id: string) => Promise<void>;
  togetherDate: string;
  updateTogetherDate: (date: string) => Promise<void>;
  fuzzyHealthMode: boolean;
  updateFuzzyHealthMode: (enabled: boolean) => Promise<void>;
  isConnected: boolean;
  inviteCode: string | null;
  boundInviteCode: string | null;
  connect: (code: string) => Promise<ConnectResult>;
  disconnect: () => Promise<void>;
  pendingBindingRequests: PendingBindingRequest[];
  refreshPendingBindingRequests: () => Promise<void>;
  respondBindingRequest: (requestId: string, action: 'accept' | 'reject') => Promise<ConnectResult>;
}

export interface AppStateResponse {
  memories: Memory[];
  yearStats?: YearStat[];
  events: AnniversaryEvent[];
  memoryPagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  settings: {
    togetherDate: string;
    isConnected: boolean;
    inviteCode: string | null;
    boundInviteCode: string | null;
    fuzzyHealthMode?: boolean;
  };
}

export interface MemoriesPageResponse {
  memories: Memory[];
  memoryPagination?: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export interface PendingBindingsResponse {
  requests: PendingBindingRequest[];
}
