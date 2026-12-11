import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Calendar as CalendarIcon,
  Edit2,
  Heart,
  Image as ImageIcon,
  Layers3,
  LayoutGrid,
  Loader,
  MoreVertical,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { MotionConfig, motion } from 'framer-motion';
import { useApp, calculateDaysTogether, calculateNextOccurrence } from '@/app/AppDataContext';
import { useAuth } from '@/features/auth/AuthContext';
import { Modal } from '@/shared/ui/Modal';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { PublisherBadge } from '@/shared/ui/PublisherBadge';
import { validateFiles, compressImage, fileToBase64, createBlurPlaceholder, getPhotoMetadata } from '@/shared/utils/imageUpload';
import { getDateValidationError, getMinDate, getMaxDate } from '@/shared/utils/dateValidation';
import { useToast } from '@/shared/ui/Toast';
import { Memory, YearStat } from '@/shared/types';

import {
  TIMELINE_SORT_STORAGE_KEY,
  TIMELINE_VIEW_STORAGE_KEY,
  buildYearStatsFallback,
  formatDisplayDate,
  formatDisplayMonthDay,
  parseTimelineDate,
  runWithConcurrency,
  stripExtension,
  toDateInputValue,
} from '@/features/timeline/timelineUtils';
import type { TimelineSortOrder, TimelineViewMode } from '@/features/timeline/timelineUtils';
import { OnThisDay } from '@/features/timeline/OnThisDay';
import { DURATION, EASE, enter, stagger } from '@/design/motion';

/**
 * 回忆墙的图：先撑住版位，再淡入原图。
 *
 * 之前直接 <img className="w-full h-auto">，图片加载完之前高度是 0，
 * 瀑布流会随着图片一张张到达反复重排。占位图只有 ~20px 宽、内联在 data URL 里，
 * 浏览器拿到它的宽高比几乎不要时间，于是版位先由占位图定下来，原图淡入即可。
 * 老数据没有占位图（imageBlur 为空）时退回原行为，不引入回归。
 */
const MemoryPhoto: React.FC<{
  src: string;
  blur?: string;
  alt: string;
  className?: string;
  wrapperClassName?: string;
}> = ({ src, blur, alt, className = '', wrapperClassName = '' }) => {
  const [loaded, setLoaded] = useState(false);
  const mainRef = useRef<HTMLImageElement | null>(null);

  /*
    换图时重置，并在同一个 effect 里立刻回读 complete。原来是「ref 回调里置 true +
    useEffect 里置 false」两条路径：ref 回调在 commit 阶段先跑，useEffect 后跑，
    图已经在缓存里（complete 为 true）时 effect 会把 true 覆盖回 false，而 onLoad
    早已错过，于是主图永远停在 opacity-0，只剩底下的模糊占位。
  */
  useEffect(() => {
    setLoaded(false);
    if (mainRef.current?.complete) setLoaded(true);
  }, [src]);

  if (!blur) {
    return <img src={src} alt={alt} loading="lazy" className={`w-full h-auto ${className}`} />;
  }

  return (
    <span className={`relative block overflow-hidden ${wrapperClassName}`}>
      {/*
        占位层在流内撑出容器的宽高比，主图绝对定位铺满同一个盒子。主图加载完后
        占位层淡出——否则 object-contain 留出的边里会露出一块跟主图对不上的模糊
        （占位层是整图铺满再被裁掉下半截），而不是和「无 blur」路径一致的纸色底。
      */}
      <img
        src={blur}
        alt=""
        aria-hidden="true"
        className={`block w-full h-auto scale-110 blur-md transition-opacity duration-500 ${
          loaded ? 'opacity-0' : 'opacity-100'
        }`}
      />
      {/*
        object-contain 而不是 object-cover：story 卡片给容器限了高，cover 会把竖图
        上下裁掉。容器与主图共用 --story-photo-max-h（见 src/index.css 的
        .story-photo-box），所以主图永远铺满容器，不会比容器矮。
      */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        ref={mainRef}
        onLoad={() => setLoaded(true)}
        className={`absolute inset-0 h-full w-full object-contain transition-opacity duration-500 ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${className}`}
      />
    </span>
  );
};

export const TimelinePage: React.FC = () => {
  const {
    memories,
    yearStats,
    memoriesTruncated,
    events,
    addMemory,
    addMemoriesBatch,
    updateMemory,
    deleteMemory,
    togetherDate,
  } = useApp();
  const { currentUser, partner } = useAuth();
  const { showToast } = useToast();

  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [editingMemory, setEditingMemory] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [detectedDateTime, setDetectedDateTime] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [imageBlur, setImageBlur] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isSavingMemory, setIsSavingMemory] = useState(false);
  const [isBatchUploading, setIsBatchUploading] = useState(false);
  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [pendingDeleteMemoryId, setPendingDeleteMemoryId] = useState<string | null>(null);
  const [deletingMemoryId, setDeletingMemoryId] = useState<string | null>(null);
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchPreviewUrls, setBatchPreviewUrls] = useState<string[]>([]);
  const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 });
  const [uploadError, setUploadError] = useState('');
  const [dateError, setDateError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<TimelineViewMode>(() => {
    try {
      const mode = localStorage.getItem(TIMELINE_VIEW_STORAGE_KEY);
      if (mode === 'story' || mode === 'masonry') return mode;
    } catch (error) {
      console.error('Failed to read timeline view mode:', error);
    }
    return 'masonry';
  });
  const [sortOrder, setSortOrder] = useState<TimelineSortOrder>(() => {
    try {
      const mode = localStorage.getItem(TIMELINE_SORT_STORAGE_KEY);
      if (mode === 'asc' || mode === 'desc') return mode;
    } catch (error) {
      console.error('Failed to read timeline sort order:', error);
    }
    return 'desc';
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const batchInputRef = useRef<HTMLInputElement>(null);
  const submitLockRef = useRef(false);
  const batchSubmitLockRef = useRef(false);
  const uploadTaskRef = useRef(0);
  const recentSubmitRef = useRef<{ signature: string; at: number }>({ signature: '', at: 0 });
  const menuRef = useRef<HTMLDivElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const storyYearRefs = useRef<Record<string, HTMLElement | null>>({});
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [activeStoryYear, setActiveStoryYear] = useState<string | null>(null);
  const [collapsedStoryYears, setCollapsedStoryYears] = useState<Record<string, boolean>>({});
  const daysTogether = calculateDaysTogether(togetherDate);

  const resolvePublisher = (item: { userId?: string; author?: any }) => {
    const isPartner = Boolean(partner?.id && item.userId && item.userId === partner.id);
    const isOwn = !item.userId || item.userId === currentUser?.id;
    const fallbackUser = isPartner ? partner : currentUser;
    const fallbackName = fallbackUser?.name || fallbackUser?.email?.split('@')[0] || (isPartner ? '\u5bf9\u65b9' : '\u6211');
    return {
      isOwn,
      tag: isPartner ? 'Ta' : '\u6211',
      name: item.author?.name || fallbackName,
      avatar: item.author?.avatar || fallbackUser?.avatar || '',
      gender: item.author?.gender || fallbackUser?.gender || 'male',
    };
  };

  const canEditMemory = (memory: Memory) => resolvePublisher(memory).isOwn;

  useEffect(() => {
    return () => {
      batchPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [batchPreviewUrls]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isMenuOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(TIMELINE_VIEW_STORAGE_KEY, viewMode);
    } catch (error) {
      console.error('Failed to persist timeline view mode:', error);
    }
  }, [viewMode]);

  useEffect(() => {
    try {
      localStorage.setItem(TIMELINE_SORT_STORAGE_KEY, sortOrder);
    } catch (error) {
      console.error('Failed to persist timeline sort order:', error);
    }
  }, [sortOrder]);

  const sortedMemories = useMemo(
    () =>
      [...memories].sort((a, b) => {
        const aDate = parseTimelineDate(a.date);
        const bDate = parseTimelineDate(b.date);
        if (!aDate && !bDate) {
          return sortOrder === 'desc'
            ? String(b.id).localeCompare(String(a.id))
            : String(a.id).localeCompare(String(b.id));
        }
        if (!aDate) return 1;
        if (!bDate) return -1;

        const diff =
          sortOrder === 'desc'
            ? bDate - aDate
            : aDate - bDate;
        if (diff !== 0) return diff;
        return sortOrder === 'desc'
          ? String(b.id).localeCompare(String(a.id))
          : String(a.id).localeCompare(String(b.id));
      }),
    [memories, sortOrder]
  );
  const storyYearGroups = useMemo(
    () => {
      const groups: Array<{
        year: string;
        yearShort: string;
        items: Array<{ memory: Memory; index: number; monthDay: string }>;
      }> = [];

      for (let index = 0; index < sortedMemories.length; index += 1) {
        const memory = sortedMemories[index];
        const year = toDateInputValue(memory.date)?.slice(0, 4) || '----';
        const monthDay = formatDisplayMonthDay(memory.date);
        const lastGroup = groups[groups.length - 1];

        if (!lastGroup || lastGroup.year !== year) {
          groups.push({
            year,
            yearShort: year !== '----' ? year.slice(2) : '--',
            items: [{ memory, index, monthDay }],
          });
          continue;
        }

        lastGroup.items.push({ memory, index, monthDay });
      }

      return groups;
    },
    [sortedMemories]
  );
  const storyYearOrder = useMemo(
    () => storyYearGroups.map((group) => group.year),
    [storyYearGroups]
  );

  const effectiveYearStats = useMemo(
    () => (yearStats.length > 0 ? yearStats : buildYearStatsFallback(memories)),
    [yearStats, memories]
  );

  const memoryImageById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const memory of memories) {
      map[memory.id] = memory.image;
    }
    return map;
  }, [memories]);

  const yearMemoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const stat of effectiveYearStats) {
      counts[stat.year] = stat.count;
    }
    return counts;
  }, [effectiveYearStats]);

  const yearCoverImages = useMemo(() => {
    const covers: Record<string, string> = {};
    for (const stat of effectiveYearStats) {
      const coverImage = memoryImageById[stat.coverMemoryId];
      if (coverImage) {
        covers[stat.year] = coverImage;
      }
    }
    return covers;
  }, [effectiveYearStats, memoryImageById]);

  useEffect(() => {
    if (viewMode !== 'story') return;
    if (!storyYearOrder.length) {
      setActiveStoryYear(null);
      return;
    }
    setActiveStoryYear((prev) => (prev && storyYearOrder.includes(prev) ? prev : storyYearOrder[0]));
  }, [viewMode, storyYearOrder]);

  useEffect(() => {
    if (!storyYearOrder.length) {
      setCollapsedStoryYears({});
      return;
    }
    setCollapsedStoryYears((prev) => {
      const next: Record<string, boolean> = {};
      for (const year of storyYearOrder) {
        next[year] = Boolean(prev[year]);
      }
      return next;
    });
  }, [storyYearOrder]);

  useEffect(() => {
    if (viewMode !== 'story') return;
    const scroller = timelineScrollRef.current;
    if (!scroller || !storyYearOrder.length) return;

    const updateActiveYear = () => {
      const rootTop = scroller.getBoundingClientRect().top + 96;
      let candidate = storyYearOrder[0];
      for (const year of storyYearOrder) {
        const node = storyYearRefs.current[year];
        if (!node) continue;
        if (node.getBoundingClientRect().top <= rootTop) {
          candidate = year;
        } else {
          break;
        }
      }
      setActiveStoryYear((prev) => (prev === candidate ? prev : candidate));
    };

    updateActiveYear();
    scroller.addEventListener('scroll', updateActiveYear, { passive: true });
    window.addEventListener('resize', updateActiveYear);
    return () => {
      scroller.removeEventListener('scroll', updateActiveYear);
      window.removeEventListener('resize', updateActiveYear);
    };
  }, [viewMode, storyYearOrder]);

  const scrollToStoryYear = (year: string) => {
    const scroller = timelineScrollRef.current;
    const target = storyYearRefs.current[year];
    if (!scroller || !target) return;
    const rootRect = scroller.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const top = targetRect.top - rootRect.top + scroller.scrollTop - 72;
    scroller.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    setActiveStoryYear(year);
  };

  const toggleStoryYearCollapsed = (year: string) => {
    setCollapsedStoryYears((prev) => ({
      ...prev,
      [year]: !prev[year],
    }));
  };
  const milestoneEvents = useMemo(
    () =>
      [...events]
        .sort((a, b) => {
          const nextA = calculateNextOccurrence(a.date);
          const nextB = calculateNextOccurrence(b.date);
          if (nextA !== nextB) return nextA - nextB;
          return String(a.date || '').localeCompare(String(b.date || ''));
        })
        .slice(0, 6),
    [events]
  );

  const resetForm = () => {
    uploadTaskRef.current += 1;
    submitLockRef.current = false;
    recentSubmitRef.current = { signature: '', at: 0 };
    setTitle('');
    setDate('');
    setDetectedDateTime(null);
    setImageUrl('');
    setImageBlur('');
    setUploadError('');
    setDateError(null);
    setEditingMemory(null);
  };

  const resetBatchSelection = () => {
    batchSubmitLockRef.current = false;
    setBatchFiles([]);
    setBatchPreviewUrls([]);
    setBatchProgress({ current: 0, total: 0 });
  };

  const handleDateChange = (value: string) => {
    setDate(value);
    setDetectedDateTime(null);
    setDateError(getDateValidationError(value));
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const uploadTaskId = uploadTaskRef.current + 1;
    uploadTaskRef.current = uploadTaskId;

    setUploadError('');
    setImageUrl('');
    setImageBlur('');
    setDetectedDateTime(null);
    setIsUploading(true);

    try {
      const validation = validateFiles([file], 1, 5);
      if (!validation.valid) {
        setUploadError(validation.errors.join(', '));
        return;
      }

      const metadata = await getPhotoMetadata(file);
      const compressed = await compressImage(file, 2.2, 1440);
      const base64 = await fileToBase64(compressed);
      const blur = await createBlurPlaceholder(base64);
      if (uploadTaskRef.current !== uploadTaskId) return;

      setImageUrl(base64);
      setImageBlur(blur);
      if (!date) {
        const nextDate = toDateInputValue(metadata.date);
        setDate(nextDate);
        setDateError(getDateValidationError(nextDate));
      }
      setDetectedDateTime(metadata.dateTime);
      if (!title) setTitle(stripExtension(file.name) || '\u65b0\u7684\u56de\u5fc6');
    } catch (error) {
      if (uploadTaskRef.current !== uploadTaskId) return;
      console.error('Image upload failed:', error);
      setUploadError('\u56fe\u7247\u5904\u7406\u5931\u8d25\uff0c\u8bf7\u91cd\u8bd5');
    } finally {
      if (uploadTaskRef.current === uploadTaskId) {
        setIsUploading(false);
      }
      if (e.target) e.target.value = '';
    }
  };

  const handleBatchSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploadError('');

    try {
      const validation = validateFiles(files, 30, 8);
      if (!validation.valid) {
        showToast(validation.errors.join(', '), 'error');
        return;
      }

      const previewUrls = files.map((file) => URL.createObjectURL(file));
      setBatchFiles(files);
      setBatchPreviewUrls(previewUrls);
      setBatchProgress({ current: 0, total: files.length });
      setIsBatchModalOpen(true);
    } finally {
      if (e.target) e.target.value = '';
    }
  };

  const handleBatchUpload = async () => {
    if (batchSubmitLockRef.current || isBatchUploading) return;
    if (batchFiles.length === 0) {
      showToast('\u8bf7\u5148\u9009\u62e9\u9700\u8981\u4e0a\u4f20\u7684\u56fe\u7247', 'error');
      return;
    }

    batchSubmitLockRef.current = true;
    setIsBatchUploading(true);
    setBatchProgress({ current: 0, total: batchFiles.length });

    try {
      const preparedResults = await runWithConcurrency(batchFiles, 3, async (file, index) => {
        try {
          const [metadata, compressed] = await Promise.all([getPhotoMetadata(file), compressImage(file, 1.3, 1280)]);
          const base64 = await fileToBase64(compressed);
          const blur = await createBlurPlaceholder(base64);
          return {
            ok: true as const,
            payload: {
              title: stripExtension(file.name) || `\u56de\u5fc6 ${index + 1}`,
              date: toDateInputValue(metadata.date) || new Date().toISOString().slice(0, 10),
              image: base64,
              imageBlur: blur,
            },
          };
        } catch (error: any) {
          return {
            ok: false as const,
            fileName: file.name,
            message: error?.message || '\u5904\u7406\u5931\u8d25',
          };
        } finally {
          setBatchProgress((prev) => ({ ...prev, current: prev.current + 1 }));
        }
      });

      const prepared = preparedResults
        .filter((item): item is { ok: true; payload: { title: string; date: string; image: string; imageBlur: string } } => item.ok)
        .map((item) => item.payload);
      const failedPrepared = preparedResults.filter((item) => !item.ok);

      if (prepared.length === 0) {
        showToast('\u6ca1\u6709\u53ef\u4e0a\u4f20\u7684\u56fe\u7247\uff0c\u8bf7\u66f4\u6362\u56fe\u7247\u540e\u91cd\u8bd5', 'error');
        return;
      }

      if (failedPrepared.length > 0) {
        showToast(`\u6709 ${failedPrepared.length} \u5f20\u56fe\u7247\u5904\u7406\u5931\u8d25\uff0c\u5df2\u81ea\u52a8\u8df3\u8fc7`, 'error');
      }

      const inserted = await addMemoriesBatch(prepared);
      showToast(`\u6279\u91cf\u4e0a\u4f20\u5b8c\u6210\uff1a\u6210\u529f ${inserted} \u5f20`, 'success');
      setIsBatchModalOpen(false);
      resetBatchSelection();
    } catch (error: any) {
      console.error('Batch upload failed:', error);
      showToast(error?.message || '\u6279\u91cf\u4e0a\u4f20\u5931\u8d25\uff0c\u8bf7\u91cd\u8bd5', 'error');
    } finally {
      batchSubmitLockRef.current = false;
      setIsBatchUploading(false);
      setBatchProgress((prev) => (prev.total > 0 ? { current: prev.current, total: prev.total } : { current: 0, total: 0 }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || isSavingMemory) return;
    submitLockRef.current = true;
    setIsSavingMemory(true);
    setDateError(null);

    try {
      const normalizedDate = toDateInputValue(date);
      const nextDateError = getDateValidationError(normalizedDate);
      if (nextDateError) {
        setDateError(nextDateError);
        return;
      }

      if (!title || !normalizedDate || !imageUrl) {
        showToast('\u8bf7\u5148\u8865\u5168\u6807\u9898\u3001\u65e5\u671f\u548c\u56fe\u7247', 'error');
        return;
      }

      const normalizedTitle = title.trim();
      const submitSignature = `${editingMemory || 'new'}|${normalizedTitle}|${normalizedDate}|${imageUrl.length}|${imageUrl.slice(0, 128)}`;
      const nowMs = Date.now();
      if (
        recentSubmitRef.current.signature === submitSignature &&
        nowMs - recentSubmitRef.current.at < 6000
      ) {
        return;
      }
      recentSubmitRef.current = { signature: submitSignature, at: nowMs };

      if (editingMemory) {
        await updateMemory(editingMemory, { title: normalizedTitle, date: normalizedDate, image: imageUrl, imageBlur });
        showToast('\u5df2\u66f4\u65b0\u56de\u5fc6', 'success');
      } else {
        await addMemory({ title: normalizedTitle, date: normalizedDate, image: imageUrl, imageBlur });
        showToast('\u5df2\u6dfb\u52a0\u56de\u5fc6', 'success');
      }

      setIsUploadOpen(false);
      resetForm();
    } catch (error: any) {
      recentSubmitRef.current = { signature: '', at: 0 };
      console.error('save memory failed:', error);
      showToast(error?.message || '\u4fdd\u5b58\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5', 'error');
    } finally {
      submitLockRef.current = false;
      setIsSavingMemory(false);
    }
  };
  const startEdit = (memoryId: string) => {
    const memory = memories.find((m) => m.id === memoryId);
    if (!memory) return;

    setTitle(memory.title);
    setDate(toDateInputValue(memory.date));
    setDetectedDateTime(memory.date.includes('T') ? memory.date : null);
    setImageUrl(memory.image);
    setEditingMemory(memoryId);
    setIsUploadOpen(true);
  };

  const handleDelete = (memoryId: string) => {
    setPendingDeleteMemoryId(memoryId);
  };

  const confirmDeleteMemory = async () => {
    if (!pendingDeleteMemoryId) return;
    const memoryId = pendingDeleteMemoryId;
    setDeletingMemoryId(memoryId);
    try {
      await deleteMemory(memoryId);
      showToast('\u5df2\u5220\u9664\u56de\u5fc6', 'success');
    } catch (error: any) {
      console.error('delete memory failed:', error);
      showToast(error?.message || '\u5220\u9664\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5', 'error');
    } finally {
      setDeletingMemoryId(null);
      setPendingDeleteMemoryId(null);
    }
  };
  const toggleViewMode = () => {
    setViewMode((prev) => (prev === 'masonry' ? 'story' : 'masonry'));
  };

  const toggleSortOrder = () => {
    setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="v2-page flex h-full w-full flex-col">
        <header className="v2-page-header shrink-0" style={{ zIndex: 40 }}>
          <div className="v2-chip">
            <Heart className="size-3 fill-current text-[var(--rose)]" strokeWidth={1.75} />
            <span>
              在一起 <span className="v2-num">{daysTogether}</span> 天
            </span>
          </div>

          <h1 className="v2-title">时光相册</h1>

          <div className="flex items-center gap-2">
            <div ref={menuRef} className="relative">
              <button
                onClick={() => setIsMenuOpen((v) => !v)}
                className="v2-icon-btn"
                title="更多选项"
              >
                <MoreVertical className="size-5" strokeWidth={1.75} />
              </button>

              {isMenuOpen && (
                <div className="v2-list absolute right-0 top-12 z-50 w-48">
                  <button
                    onClick={() => { toggleSortOrder(); setIsMenuOpen(false); }}
                    className="v2-row v2-row-interactive"
                  >
                    <ArrowUpDown className="size-4 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} />
                    <span className="v2-row-label">
                      排序：{sortOrder === 'desc' ? '新到旧' : '旧到新'}
                    </span>
                  </button>
                  <button
                    onClick={() => { toggleViewMode(); setIsMenuOpen(false); }}
                    className="v2-row v2-row-interactive"
                  >
                    {viewMode === 'masonry' ? (
                      <CalendarIcon className="size-4 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} />
                    ) : (
                      <LayoutGrid className="size-4 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} />
                    )}
                    <span className="v2-row-label">
                      视图：{viewMode === 'masonry' ? '切换时间线' : '切换瀑布流'}
                    </span>
                  </button>
                  <button
                    onClick={() => { batchInputRef.current?.click(); setIsMenuOpen(false); }}
                    disabled={isBatchUploading}
                    className="v2-row v2-row-interactive disabled:opacity-60"
                  >
                    {isBatchUploading ? (
                      <Loader className="size-4 shrink-0 animate-spin text-[var(--sage-500)]" strokeWidth={1.75} />
                    ) : (
                      <Layers3 className="size-4 shrink-0 text-[var(--sage-500)]" strokeWidth={1.75} />
                    )}
                    <span className="v2-row-label">{isBatchUploading ? '上传中...' : '批量上传'}</span>
                  </button>
                </div>
              )}
            </div>
            <input ref={batchInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handleBatchSelect} />
            <button
              onClick={() => {
                resetForm();
                setIsUploadOpen(true);
              }}
              className="v2-icon-btn"
              title="添加回忆"
            >
              <Plus className="size-5" strokeWidth={1.75} />
            </button>
          </div>
        </header>

        {/* 这两条提示栏必须留在 header 的层叠之下：header 是 z-40 的层叠上下文，
            它的下拉菜单（z-50）只在 header 内部生效；这两条以前也写 z-40 且 DOM 顺序
            在后，于是整块盖住 header 连同菜单上半截。它们只是普通流内容，不与滚动区
            重叠，不需要任何 z-index。 */}
        {isBatchUploading && batchProgress.total > 0 && (
          <div className="relative shrink-0 border-b border-[var(--hairline)] bg-[var(--paper-2)] px-[var(--page-gutter)] py-2">
            <div className="mb-1 flex items-center justify-between text-[13px] text-[var(--ink-2)]">
              <span className="font-semibold">处理中...</span>
              <span className="font-semibold tabular-nums text-[var(--sage-700)]">
                {batchProgress.current}/{batchProgress.total}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--sage-100)]">
              <div
                className="h-full rounded-full bg-[var(--sage-500)] transition-all duration-300 ease-out"
                style={{ width: `${Math.round((batchProgress.current / batchProgress.total) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {memoriesTruncated && (
          <div className="relative shrink-0 border-b border-[var(--hairline)] bg-[var(--paper-2)] px-[var(--page-gutter)] py-2">
            <p className="v2-caption">
              回忆太多，这里只加载了最近
              <span className="font-semibold tabular-nums text-[var(--ink)]"> {memories.length} </span>
              条。更早的记录仍然保存在云端，没有被删除。
            </p>
          </div>
        )}

        <div
          ref={timelineScrollRef}
          className="timeline-scroll-surface hide-scrollbar flex-1 overflow-y-auto px-[var(--page-gutter)] pb-28 pt-4"
        >
          {viewMode === 'story' && storyYearOrder.length > 1 && (
            <div className="story-year-quicknav">
              {storyYearOrder.map((year) => {
                const isActive = activeStoryYear === year;
                const isCollapsed = Boolean(collapsedStoryYears[year]);
                return (
                  <button
                    key={year}
                    type="button"
                    onClick={() => (isActive ? toggleStoryYearCollapsed(year) : scrollToStoryYear(year))}
                    className={`v2-chip shrink-0 ${isActive ? 'is-active' : ''} ${isCollapsed ? 'opacity-70' : ''}`}
                    aria-label={`跳转到 ${year} 年`}
                  >
                    <span className="v2-num">{year}</span>
                    <span className="tabular-nums opacity-70">{yearMemoryCounts[year] || 0}</span>
                  </button>
                );
              })}
            </div>
          )}

          {viewMode === 'masonry' && milestoneEvents.length > 0 && (
            <motion.section
              variants={enter}
              initial="hidden"
              animate="visible"
              className="v2-card mb-5 p-4"
            >
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-[var(--sage-500)]" strokeWidth={1.75} />
                <h3 className="v2-subtitle">纪念日节点</h3>
              </div>
              <div className="mt-3 flex flex-col gap-3">
                {milestoneEvents.map((event) => (
                  <div key={event.id} className="flex items-start gap-3">
                    <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-[var(--sage-500)]" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-[15px] font-semibold leading-snug text-[var(--ink)]">
                          {event.title}
                        </p>
                        {(() => {
                          const publisher = resolvePublisher(event as any);
                          return (
                            <PublisherBadge
                              tag={publisher.tag}
                              name={publisher.name}
                              avatar={publisher.avatar}
                              gender={publisher.gender}
                              isOwn={publisher.isOwn}
                            />
                          );
                        })()}
                      </div>
                      <p className="v2-caption mt-0.5">
                        <span className="v2-num">{event.date}</span> · {event.type}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </motion.section>
          )}

          <OnThisDay refreshKey={memories.length} onOpenImage={setSelectedImage} />

          {sortedMemories.length === 0 ? (
            <div className="v2-empty mt-10">
              <span className="flex size-16 items-center justify-center rounded-full bg-[var(--sage-50)] text-[var(--sage-500)]">
                <Heart className="size-7" strokeWidth={1.75} aria-hidden />
              </span>
              <h3 className="v2-empty-title">还没有回忆</h3>
              <p className="v2-empty-body">点击右上角按钮，添加第一张照片回忆</p>
              <button
                onClick={() => {
                  resetForm();
                  setIsUploadOpen(true);
                }}
                className="v2-btn v2-btn-secondary mt-3"
              >
                <Plus className="size-4" strokeWidth={1.75} />
                添加第一张
              </button>
            </div>
          ) : viewMode === 'masonry' ? (
            <motion.div
              key="masonry"
              variants={enter}
              initial="hidden"
              animate="visible"
              className="memory-masonry"
            >
              {sortedMemories.map((memory, index) => (
                <motion.article
                  key={memory.id}
                  variants={stagger(Math.min(index, 8))}
                  initial="hidden"
                  animate="visible"
                  className="memory-masonry-item"
                >
                  <div
                    className={`v2-card group p-3 ${memory.rotation || ''} hover:rotate-0 hover:-translate-y-1`}
                  >
                    <button
                      className="block w-full overflow-hidden rounded-[var(--r-sm)]"
                      onClick={() => setSelectedImage(memory.image)}
                    >
                      <MemoryPhoto
                        src={memory.image}
                        blur={memory.imageBlur}
                        alt={memory.title}
                        className="bg-[var(--paper-3)] transition-transform duration-500 group-hover:scale-[1.02]"
                      />
                    </button>

                    <div className="mt-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[15px] font-semibold leading-snug text-[var(--ink)]">{memory.title}</p>
                        {(() => {
                          const publisher = resolvePublisher(memory);
                          return (
                            <PublisherBadge
                              tag={publisher.tag}
                              name={publisher.name}
                              avatar={publisher.avatar}
                              gender={publisher.gender}
                              isOwn={publisher.isOwn}
                            />
                          );
                        })()}
                      </div>
                      <p className="mt-1 text-[15px] text-[var(--ink-2)]">
                        <span className="v2-num">{formatDisplayDate(memory.date)}</span>
                      </p>
                    </div>

                    {canEditMemory(memory) && (
                      <div className="mt-3 flex justify-end gap-2">
                        <button onClick={() => startEdit(memory.id)} className="v2-icon-btn">
                          <Edit2 className="size-4" strokeWidth={1.75} />
                        </button>
                        <button
                          onClick={() => handleDelete(memory.id)}
                          disabled={Boolean(deletingMemoryId)}
                          className="v2-icon-btn"
                          style={{ color: 'var(--danger)' }}
                        >
                          <Trash2 className="size-4" strokeWidth={1.75} />
                        </button>
                      </div>
                    )}
                  </div>
                </motion.article>
              ))}
            </motion.div>
          ) : (
            <div key="story" className="story-timeline">
              <div className="story-year-rail" aria-hidden />
              {storyYearGroups.map((group, groupIndex) => {
                const isActive = activeStoryYear === group.year;
                const isCollapsed = Boolean(collapsedStoryYears[group.year]);
                const memoryCount = yearMemoryCounts[group.year] || group.items.length;

                return (
                  <motion.section
                    key={group.year}
                    ref={(node) => { storyYearRefs.current[group.year] = node; }}
                    variants={stagger(Math.min(groupIndex, 5))}
                    initial="hidden"
                    animate="visible"
                    className={`story-year-group ${isActive ? 'is-active' : ''} ${isCollapsed ? 'is-collapsed' : ''}`}
                  >
                    <div className="story-year-group-col">
                      <button
                        type="button"
                        onClick={() => toggleStoryYearCollapsed(group.year)}
                        className="story-year-anchor-button story-year-anchor story-year-anchor-sticky"
                        aria-expanded={!isCollapsed}
                        aria-controls={`story-year-panel-${group.year}`}
                        aria-label={`展开或收起 ${group.year} 年`}
                      >
                        <div
                          className={`relative flex size-12 flex-col items-center justify-center rounded-full border border-[var(--hairline)] bg-[var(--paper-2)] text-[16px] text-[var(--ink)] shadow-[var(--shadow-card)] ${
                            isActive ? 'ring-2 ring-[var(--sage-500)]' : ''
                          } ${isCollapsed ? 'opacity-80' : ''}`}
                        >
                          {yearCoverImages[group.year] && (
                            <div
                              className="pointer-events-none absolute inset-0 overflow-hidden rounded-full bg-cover bg-center opacity-15"
                              style={{ backgroundImage: `url('${yearCoverImages[group.year]}')` }}
                            />
                          )}
                          <span className="v2-num relative leading-none">{group.yearShort}</span>
                          <span className="v2-micro relative mt-0.5 leading-none">{group.year}</span>
                          <span className="absolute -bottom-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--sage-500)] px-1 text-[11px] font-semibold leading-none text-white">
                            {memoryCount}
                          </span>
                          <span
                            className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-[var(--sage-500)] text-[11px] leading-none text-white"
                            aria-hidden
                          >
                            {isCollapsed ? '+' : '-'}
                          </span>
                        </div>
                      </button>
                    </div>

                    <div
                      id={`story-year-panel-${group.year}`}
                      className={`story-year-group-content ${isCollapsed ? 'is-collapsed' : ''}`}
                    >
                      {isCollapsed ? (
                        <button
                          type="button"
                          onClick={() => toggleStoryYearCollapsed(group.year)}
                          className="v2-card w-full px-4 py-3"
                        >
                          <span className="v2-caption block">{memoryCount} 条回忆</span>
                        </button>
                      ) : (
                        group.items.map((entry) => (
                          <motion.article
                            key={entry.memory.id}
                            variants={stagger(Math.min(entry.index, 8))}
                            initial="hidden"
                            animate="visible"
                            className="story-memory-row"
                          >
                            <div className="story-memory-marker">
                              <span
                                className={`size-2.5 rounded-full border-2 ${
                                  isActive
                                    ? 'border-[var(--sage-500)] bg-[var(--sage-100)]'
                                    : 'border-[var(--hairline)] bg-[var(--paper)]'
                                }`}
                              />
                            </div>

                            <div
                              className={`v2-card group relative z-[1] p-3 ${entry.memory.rotation || ''} hover:rotate-0`}
                            >
                              <button
                                className="block w-full overflow-hidden rounded-[var(--r-sm)] bg-[var(--paper-3)] p-1.5"
                                onClick={() => setSelectedImage(entry.memory.image)}
                              >
                                <MemoryPhoto
                                  src={entry.memory.image}
                                  blur={entry.memory.imageBlur}
                                  alt={entry.memory.title}
                                  wrapperClassName="story-photo-box"
                                  className="story-photo transition-transform duration-500 group-hover:scale-[1.015]"
                                />
                              </button>

                              <div className="story-card-body">
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-[15px] font-semibold leading-snug text-[var(--ink)]">
                                    {entry.memory.title}
                                  </p>
                                  {(() => {
                                    const publisher = resolvePublisher(entry.memory);
                                    return (
                                      <PublisherBadge
                                        tag={publisher.tag}
                                        name={publisher.name}
                                        avatar={publisher.avatar}
                                        gender={publisher.gender}
                                        isOwn={publisher.isOwn}
                                      />
                                    );
                                  })()}
                                </div>
                                <p className="mt-1 text-[18px] text-[var(--ink-2)]">
                                  <span className="v2-num">{entry.monthDay}</span>
                                </p>
                                <p className="v2-micro mt-1">
                                  <span className="v2-num">{formatDisplayDate(entry.memory.date)}</span>
                                </p>
                              </div>

                              {canEditMemory(entry.memory) && (
                                <div className="mt-3 flex justify-end gap-2">
                                  <button onClick={() => startEdit(entry.memory.id)} className="v2-icon-btn">
                                    <Edit2 className="size-4" strokeWidth={1.75} />
                                  </button>
                                  <button
                                    onClick={() => handleDelete(entry.memory.id)}
                                    disabled={Boolean(deletingMemoryId)}
                                    className="v2-icon-btn"
                                    style={{ color: 'var(--danger)' }}
                                  >
                                    <Trash2 className="size-4" strokeWidth={1.75} />
                                  </button>
                                </div>
                              )}
                            </div>
                          </motion.article>
                        ))
                      )}
                    </div>
                  </motion.section>
                );
              })}
            </div>
          )}
        </div>

        <Modal
          isOpen={isUploadOpen}
          onClose={() => {
            setIsUploadOpen(false);
            resetForm();
          }}
          title={editingMemory ? '编辑回忆' : '添加回忆'}
        >
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div>
              <label className="v2-caption mb-1 block">照片</label>
              {imageUrl ? (
                <div className="relative overflow-hidden rounded-[var(--r-sm)] bg-[var(--paper-3)]">
                  <img src={imageUrl} alt="preview" className="h-56 w-full bg-[var(--paper-3)] object-contain" />
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="v2-icon-btn absolute right-2 top-2"
                    style={{ color: 'var(--danger)' }}
                  >
                    <X className="size-4" strokeWidth={1.75} />
                  </button>
                </div>
              ) : (
                <div>
                  <input ref={fileInputRef} type="file" accept="image/*" onChange={handleFileSelect} className="hidden" />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isUploading}
                    className="v2-card flex h-32 w-full flex-col items-center justify-center gap-2 text-[var(--ink-2)] disabled:opacity-50"
                  >
                    {isUploading ? (
                      <>
                        <Loader className="size-8 animate-spin" />
                        <span className="v2-caption">处理中...</span>
                      </>
                    ) : (
                      <>
                        <ImageIcon className="size-8" />
                        <span className="v2-caption">点击选择照片</span>
                      </>
                    )}
                  </button>
                </div>
              )}
              {uploadError && <p className="v2-field-error">{uploadError}</p>}
            </div>

            <div>
              <label className="v2-caption mb-1 block">标题</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：第一次看电影"
                className="v2-input"
              />
            </div>

            <div>
              <label className="v2-caption mb-1 block">日期</label>
              <div className="relative">
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  min={getMinDate()}
                  max={getMaxDate()}
                  className="v2-input"
                  style={{
                    paddingLeft: 40,
                    ...(dateError ? { boxShadow: '0 0 0 2px var(--danger)' } : null),
                  }}
                />
                <CalendarIcon
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--ink-3)]"
                  strokeWidth={1.75}
                />
              </div>
              {detectedDateTime && parseTimelineDate(detectedDateTime) > 0 && (
                <p className="v2-micro mt-1">
                  已自动识别拍摄时间：{new Date(parseTimelineDate(detectedDateTime)).toLocaleString('zh-CN')}
                </p>
              )}
              {dateError && (
                <p className="v2-field-error flex items-center gap-1">
                  <AlertCircle className="size-3" />
                  {dateError}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={!imageUrl || isUploading || isSavingMemory}
              className="v2-btn v2-btn-primary mt-2 w-full"
            >
              {isSavingMemory ? '保存中...' : editingMemory ? '保存修改' : '保存回忆'}
            </button>
          </form>
        </Modal>

        <Modal
          isOpen={isBatchModalOpen}
          onClose={() => {
            if (isBatchUploading) return;
            setIsBatchModalOpen(false);
            resetBatchSelection();
          }}
          title="批量上传回忆"
        >
          <div className="flex flex-col gap-4">
            {batchPreviewUrls.length > 0 && (
              <div className="hide-scrollbar grid max-h-72 grid-cols-3 gap-2 overflow-y-auto pr-1">
                {batchPreviewUrls.map((url, index) => (
                  <div
                    key={`${url}-${index}`}
                    className="overflow-hidden rounded-[var(--r-sm)] border border-[var(--hairline)] bg-[var(--paper-3)]"
                  >
                    <img
                      src={url}
                      alt={`batch-${index + 1}`}
                      className="h-24 w-full object-cover"
                      loading="lazy"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-[var(--r-sm)] bg-[var(--sage-50)] p-3">
              <p className="v2-subtitle">
                已选择 {batchFiles.length} 张图片
              </p>
              <p className="v2-caption mt-1">
                保存后会自动压缩、识别拍摄日期并批量生成回忆
              </p>
            </div>

            {isBatchUploading && batchProgress.total > 0 && (
              <div className="rounded-[var(--r-sm)] border border-[var(--hairline)] p-3">
                <div className="mb-1 flex items-center justify-between text-[13px] text-[var(--ink-2)]">
                  <span className="font-semibold">正在上传...</span>
                  <span className="font-semibold tabular-nums text-[var(--sage-700)]">
                    {Math.min(batchProgress.current, batchProgress.total)}/{batchProgress.total}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--sage-100)]">
                  <div
                    className="h-full rounded-full bg-[var(--sage-500)] transition-all duration-300"
                    style={{
                      width: `${batchProgress.total > 0 ? Math.round((Math.min(batchProgress.current, batchProgress.total) / batchProgress.total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsBatchModalOpen(false);
                  resetBatchSelection();
                }}
                disabled={isBatchUploading}
                className="v2-btn v2-btn-secondary flex-1"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleBatchUpload}
                disabled={isBatchUploading || batchFiles.length === 0}
                className="v2-btn v2-btn-primary flex-1"
              >
                {isBatchUploading
                  ? '上传中...'
                  : `保存 ${batchFiles.length} 张回忆`}
              </button>
            </div>
          </div>
        </Modal>

        {selectedImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: DURATION.enter, ease: EASE.out }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/95 p-4 backdrop-blur-sm"
            onClick={() => setSelectedImage(null)}
          >
            <button className="absolute right-6 top-6 rounded-full p-3 text-white/40 transition-colors hover:bg-white/10 hover:text-white">
              <X className="size-7" strokeWidth={1.75} />
            </button>
            <div className="max-h-full max-w-full overflow-hidden rounded-[var(--r-sm)] bg-[var(--paper)] p-3 shadow-2xl">
              <img
                src={selectedImage}
                alt="Full view"
                className="max-h-[80vh] max-w-full object-contain"
                onClick={(e) => e.stopPropagation()}
              />
            </div>
          </motion.div>
        )}

        <ConfirmDialog
          isOpen={Boolean(pendingDeleteMemoryId)}
          title="确定要删除这条回忆吗？"
          description="删除后将无法恢复，请确认是否继续。"
          confirmText="确认删除"
          cancelText="先保留"
          confirmTone="danger"
          loading={Boolean(deletingMemoryId)}
          onCancel={() => setPendingDeleteMemoryId(null)}
          onConfirm={confirmDeleteMemory}
        />
      </div>
    </MotionConfig>
  );
};



