/**
 * Home — the bento screen.
 *
 * Seven tiles, one tap each, no scrolling required on a 390×844 phone. Every tile
 * is a read-only summary that opens the full feature; the home screen never
 * hosts a form. See DESIGN.md §5.1 for the grid and PLAN.md §2.1 for why the
 * memory wall moved one level down.
 */
import { useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { useAuth } from '@/features/auth/AuthContext';
import { useHomeData } from './useHomeData';
import { DaysCounter } from './widgets/DaysCounter';
import { PhotoWidget } from './widgets/PhotoWidget';
import { NextDate } from './widgets/NextDate';
import { MoodToday } from './widgets/MoodToday';
import { WishProgress } from './widgets/WishProgress';
import { ThumbkissWidget } from './widgets/ThumbkissWidget';
import { CapsuleWidget } from './widgets/CapsuleWidget';
import { PresenceChip } from './widgets/PresenceChip';
import { usePresence } from '@/lib/presence';
import { WishListModal } from '@/features/wishes/WishListModal';
import { DailyMoodModal } from '@/features/mood/DailyMoodModal';
import { ThumbkissModal } from '@/features/thumbkiss/ThumbkissModal';
import { CapsuleModal } from '@/features/capsule/CapsuleModal';

interface HomeProps {
  onOpenWall: () => void;
  onOpenAnniversary: () => void;
  onOpenProfile: () => void;
}

export const HomePage = ({ onOpenWall, onOpenAnniversary, onOpenProfile }: HomeProps) => {
  const { currentUser, partner } = useAuth();
  const data = useHomeData();
  const presence = usePresence(Boolean(currentUser?.id));
  const partnerPresence = presence.find((member) => !member.isSelf) ?? null;
  const [openModal, setOpenModal] = useState<'wishes' | 'mood' | 'thumbkiss' | 'capsule' | null>(
    null
  );

  return (
    <MotionConfig reducedMotion="user">
      {/* Home was the only page that rendered straight into Layout's `main`
          (src/app/Layout.tsx:23 — `overflow-hidden`) with no scroll container of its
          own, so the bento taller than the viewport was clipped instead of scrolling:
          the wheel did nothing and the bottom tiles were unreachable. Every other page
          owns an `overflow-y-auto` surface (Profile.tsx:240, Anniversary.tsx:269,
          Timeline.tsx:760, Auth.tsx:353). The modals stay outside this surface so they
          keep positioning against the viewport. */}
      <div className="v2-page hide-scrollbar flex h-full w-full flex-col overflow-y-auto">
        <div className="flex min-h-full shrink-0 flex-col gap-5 pb-28 pt-6">
          <header className="flex items-center justify-between px-[var(--page-gutter)]">
            <h1 className="text-[28px] font-semibold leading-tight tracking-tight">
              {greeting()}，{currentUser?.name || '你'}
            </h1>
            <PresenceChip member={partnerPresence} />
          </header>

          {data.error && (
            <p role="alert" className="v2-field-error px-[var(--page-gutter)]">
              {data.error}
            </p>
          )}

          <div className="v2-bento">
            <DaysCounter
              togetherDate={data.togetherDate}
              partnerName={partner?.name ?? null}
              onOpen={onOpenProfile}
            />
            <PhotoWidget memory={data.latestMemory} onOpenWall={onOpenWall} />
            <NextDate event={data.nextEvent} onOpen={onOpenAnniversary} />
            <MoodToday
              moods={data.todayMoods}
              currentUserId={currentUser?.id}
              onOpen={() => setOpenModal('mood')}
            />
            <WishProgress progress={data.wishProgress} onOpen={() => setOpenModal('wishes')} />
            <ThumbkissWidget
              session={data.pendingKiss}
              isConnected={data.isConnected}
              onOpen={() => setOpenModal('thumbkiss')}
            />
            <CapsuleWidget summary={data.capsuleSummary} onOpen={() => setOpenModal('capsule')} />
          </div>
        </div>
      </div>

      <WishListModal isOpen={openModal === 'wishes'} onClose={() => setOpenModal(null)} />
      <DailyMoodModal isOpen={openModal === 'mood'} onClose={() => setOpenModal(null)} />
      <ThumbkissModal isOpen={openModal === 'thumbkiss'} onClose={() => setOpenModal(null)} />
      <CapsuleModal isOpen={openModal === 'capsule'} onClose={() => setOpenModal(null)} />
    </MotionConfig>
  );
};

const greeting = () => {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
};
