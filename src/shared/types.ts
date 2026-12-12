import type { DAILY_MOOD_VALUES } from '../../shared/contracts/mood.js';

export enum View {
  LANDING = 'LANDING',
  CONNECTION = 'CONNECTION',
  HOME = 'HOME',
  TIMELINE = 'TIMELINE',
  FOCUS = 'FOCUS',
  ANNIVERSARY = 'ANNIVERSARY',
  PROFILE = 'PROFILE',
  ACCOUNT_SECURITY = 'ACCOUNT_SECURITY',
  EDIT_PROFILE = 'EDIT_PROFILE',
  DIARY = 'DIARY',
  WISHES = 'WISHES',
  MOOD = 'MOOD',
  THUMBKISS = 'THUMBKISS',
}

export interface User {
  id: string;
  email: string;
  // NOTE: passwordHash is intentionally excluded from frontend types — it only exists on the backend model.
  invitationCode: string; // User's own unique invite code
  boundInvitationCode?: string; // Invite code from another account that user has bound
  emailVerified?: boolean;
  createdAt: string;
  name?: string;
  avatar?: string;
  gender?: 'male' | 'female';
  partnerId?: string | null;
}

export interface ContentAuthor {
  id: string;
  name?: string;
  email?: string;
  avatar?: string;
  gender?: 'male' | 'female';
}

export interface Memory {
  id: string;
  title: string;
  date: string;
  image: string;
  /** ~20px 宽的模糊占位图 data URL，原图加载完之前占住版位；旧数据为空串。 */
  imageBlur?: string;
  rotation: string;
  userId?: string;
  author?: ContentAuthor | null;
}

export interface YearStat {
  year: string;
  count: number;
  coverMemoryId: string;
}

export type EventType = string;

export interface AnniversaryEvent {
  id: string;
  title: string;
  subtitle: string;
  date: string; // YYYY-MM-DD
  type: EventType;
  image?: string;
  userId?: string;
  author?: ContentAuthor | null;
  createdAt?: string;
  updatedAt?: string;
}

// ─── Private Diary ───────────────────────────────────────────
export interface DiaryEntry {
  id: string;
  content: string;
  mood?: string | null;
  date: string; // YYYY-MM-DD
  isPrivate: boolean; // true = only author; false = shared with partner
  userId?: string;
  author?: ContentAuthor | null;
  createdAt?: string;
  updatedAt?: string;
}

// ─── Shared Wishes ───────────────────────────────────────────
export interface Wish {
  id: string;
  title: string;
  link?: string | null; // optional web link
  completed: boolean;
  userId?: string;
  author?: ContentAuthor | null;
  createdAt?: string;
  updatedAt?: string;
}

// ─── Daily Mood ──────────────────────────────────────────────
export interface DailyMood {
  id: string;
  /** 具体情绪；对方开启模糊模式且为负面情绪时会退化成 care_needed */
  mood: (typeof DAILY_MOOD_VALUES)[number] | 'care_needed';
  note?: string | null;
  date: string; // YYYY-MM-DD
  userId?: string;
  author?: ContentAuthor | null;
  /** 对方开启了「模糊健康模式」，具体细节已由服务端抹掉 */
  fuzzy?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

// ─── Thumbkiss ───────────────────────────────────────────────
export interface ThumbkissSession {
  id: string;
  initiatorId: string;
  receiverId: string;
  status: 'pending' | 'connected' | 'completed' | 'expired';
  initiatorPressedAt?: string | null;
  receiverPressedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  expiresAt: string;
}

// ─── Time Capsule ────────────────────────────────────────────
/**
 * A capsule is locked until `unlockAt`. While locked the server withholds
 * `content` and `image` entirely — they arrive as null, so a locked capsule
 * cannot be peeked at from the network tab either.
 */
export interface TimeCapsule {
  id: string;
  coupleId: string;
  authorId: string;
  authorName?: string | null;
  authorAvatar?: string | null;
  title: string;
  unlockAt: string; // YYYY-MM-DD, Asia/Shanghai
  daysRemaining: number;
  openedAt?: string | null;
  unlocked: boolean;
  /** null while locked. */
  content: string | null;
  /** null while locked, or when the capsule has no photo. */
  image: string | null;
  createdAt: string;
}
