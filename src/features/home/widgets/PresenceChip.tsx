import type { PresenceMember } from '@/lib/presence';

/**
 * 伴侣头像 + 在线状态。
 *
 * 离线也显示头像，只是不画呼吸光圈——「一直在跳但其实不在线」比不显示更糟。
 */
export const PresenceChip = ({ member }: { member: PresenceMember | null }) => {
  if (!member) return null;

  return (
    <span className="flex items-center gap-2" aria-label={`${member.name} ${member.online ? '在线' : '离线'}`}>
      <span className="relative inline-flex h-7 w-7 flex-none items-center justify-center overflow-hidden rounded-full bg-[var(--paper-3)]">
        {member.avatar ? (
          <img src={member.avatar} alt="" className="h-full w-full object-cover" />
        ) : (
          <span className="v2-micro font-semibold">{(member.name || '?').slice(0, 1)}</span>
        )}
      </span>
      <span className="v2-caption">{member.name}</span>
      <span className={`v2-presence-dot ${member.online ? 'is-online' : ''}`} />
    </span>
  );
};
