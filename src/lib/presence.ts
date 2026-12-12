/**
 * Presence — who in this couple is looking at the app right now.
 *
 * One request does both halves: it records this client's heartbeat and returns
 * the whole couple's snapshot, so the feature costs one POST every 30s while
 * the tab is visible. A hidden tab stops pinging entirely and resumes the
 * moment it comes back, which is also what makes the partner's "online" dot
 * meaningful — an app in the background is not "online".
 *
 * Online is decided by the server clock. Two phones with skewed clocks would
 * otherwise disagree about the same `last_seen_at`.
 */
import { useEffect, useState } from 'react';
import { apiPost } from '@/shared/utils/apiClient';

export interface PresenceMember {
  userId: string;
  name: string;
  avatar: string;
  gender: string;
  lastSeenAt: string | null;
  online: boolean;
  isSelf: boolean;
}

interface PresenceResponse {
  serverTime: string;
  members: PresenceMember[];
  degraded?: boolean;
}

/** Mirrors PRESENCE_HEARTBEAT_SECONDS in backend/src/routes/app/presence.js. */
const HEARTBEAT_MS = 30_000;

export const usePresence = (enabled = true): PresenceMember[] => {
  const [members, setMembers] = useState<PresenceMember[]>([]);

  useEffect(() => {
    if (!enabled) {
      setMembers([]);
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    const schedule = () => {
      if (cancelled || document.visibilityState === 'hidden') return;
      timer = window.setTimeout(() => {
        void ping();
      }, HEARTBEAT_MS);
    };

    const ping = async () => {
      try {
        const response = await apiPost<PresenceResponse>('/presence', {});
        if (!cancelled) setMembers(response.members || []);
      } catch {
        // 掉线就当没人在线。在线状态是加分项，不值得为它弹一个错误打断首页。
      }
      schedule();
    };

    const handleVisibility = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      if (document.visibilityState === 'hidden') return;
      void ping();
    };

    void ping();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [enabled]);

  return members;
};
