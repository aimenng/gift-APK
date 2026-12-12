import React, { useEffect, useMemo, useState } from 'react';
import { motion, MotionConfig } from 'framer-motion';
import { ArrowLeft, Camera, Check, Loader2, Save, User as UserIcon } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { IMAGES } from '@/shared/constants';
import { useToast } from '@/shared/ui/Toast';
import { buildAvatarDataUrl, validateAvatarSourceFile } from '@/shared/utils/avatarUpload';
import { enter } from '@/design/motion';

interface EditProfilePageProps {
  onBack: () => void;
}

type Gender = 'male' | 'female';

const PRESET_AVATARS = [
  IMAGES.AVATAR_MALE,
  IMAGES.AVATAR_FEMALE,
  'https://images.unsplash.com/photo-1599566150163-29194dcaad36?w=200&h=200&fit=crop',
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=200&h=200&fit=crop',
  'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=200&h=200&fit=crop',
  'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=200&h=200&fit=crop',
];

export const EditProfilePage: React.FC<EditProfilePageProps> = ({ onBack }) => {
  const { currentUser, updateProfile } = useAuth();
  const { showToast } = useToast();

  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('');
  const [gender, setGender] = useState<Gender>('male');
  const [initialName, setInitialName] = useState('');
  const [initialAvatar, setInitialAvatar] = useState('');
  const [initialGender, setInitialGender] = useState<Gender>('male');
  const [isSaving, setIsSaving] = useState(false);
  const [isProcessingAvatar, setIsProcessingAvatar] = useState(false);

  useEffect(() => {
    if (!currentUser) return;
    const nextName = (currentUser.name || currentUser.email.split('@')[0] || '').trim();
    const nextAvatar = currentUser.avatar || '';
    const nextGender: Gender = currentUser.gender === 'female' ? 'female' : 'male';
    setName(nextName);
    setAvatar(nextAvatar);
    setGender(nextGender);
    setInitialName(nextName);
    setInitialAvatar(nextAvatar);
    setInitialGender(nextGender);
  }, [currentUser]);

  const fallbackAvatar = gender === 'female' ? IMAGES.AVATAR_FEMALE : IMAGES.AVATAR_MALE;
  const avatarPreview = avatar || fallbackAvatar;

  const hasChanges = useMemo(() => {
    const safeName = name.trim();
    return safeName !== initialName || avatar !== initialAvatar || gender !== initialGender;
  }, [name, avatar, gender, initialName, initialAvatar, initialGender]);

  const handleSave = async () => {
    if (!currentUser || isSaving || isProcessingAvatar) return;
    const safeName = (name.trim() || currentUser.email.split('@')[0] || '').slice(0, 64);

    const updates: {
      name?: string;
      avatar?: string;
      gender?: Gender;
    } = {};

    if (safeName !== initialName) updates.name = safeName;
    if (avatar !== initialAvatar) updates.avatar = avatar;
    if (gender !== initialGender) updates.gender = gender;

    if (Object.keys(updates).length === 0) {
      showToast('资料未修改', 'love');
      onBack();
      return;
    }

    setIsSaving(true);
    try {
      await updateProfile(updates);
      showToast('资料已保存', 'success');
      onBack();
    } catch (error: any) {
      showToast(error?.message || '保存失败，请稍后重试', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    const validateError = validateAvatarSourceFile(file);
    if (validateError) {
      showToast(validateError, 'error');
      return;
    }

    setIsProcessingAvatar(true);
    try {
      const compressedAvatar = await buildAvatarDataUrl(file);
      setAvatar(compressedAvatar);
      showToast('头像已处理，点击保存即可生效', 'success');
    } catch (error: any) {
      showToast(error?.message || '头像处理失败，请换一张图片再试', 'error');
    } finally {
      setIsProcessingAvatar(false);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        variants={enter}
        initial="hidden"
        animate="visible"
        className="v2-page flex h-full min-h-full w-full flex-col pt-safe-top"
      >
        <header className="v2-page-header">
          <button onClick={onBack} className="v2-icon-btn">
            <ArrowLeft className="size-5" strokeWidth={1.75} />
          </button>
          <h1 className="v2-title flex-1 text-center">编辑资料</h1>
          <span className="w-10" aria-hidden="true" />
        </header>

        <div className="v2-page-body hide-scrollbar flex-1 overflow-y-auto">
          <div className="mb-8 flex flex-col items-center">
            <div className="relative mb-6">
              <div
                className="v2-avatar size-32"
                style={{
                  backgroundImage: `url('${avatarPreview}')`,
                  boxShadow: '0 0 0 2px var(--paper-2), var(--shadow-card)',
                }}
              />
              {isProcessingAvatar && (
                <div className="absolute inset-0 flex items-center justify-center rounded-[var(--r-full)] bg-black/35 text-white">
                  <Loader2 className="size-6 animate-spin" />
                </div>
              )}
              <label
                className="absolute bottom-0 right-0 flex size-10 cursor-pointer items-center justify-center rounded-[var(--r-full)] text-white"
                style={{ background: 'var(--sage-500)', boxShadow: 'var(--shadow-card)' }}
              >
                <Camera className="size-5" strokeWidth={1.75} />
                <input type="file" accept="image/*" className="hidden" onChange={handleFileChange} />
              </label>
            </div>

            <p className="v2-caption mb-2">自定义上传会自动压缩，保存后将同步到云端</p>

            <div className="relative w-full">
              <div className="hide-scrollbar flex w-full gap-3 overflow-x-auto px-2 py-2">
                {PRESET_AVATARS.map((src, index) => (
                  <button
                    key={index}
                    onClick={() => setAvatar(src)}
                    className="v2-avatar size-12 flex-shrink-0"
                    style={{
                      backgroundImage: `url('${src}')`,
                      boxShadow:
                        avatar === src
                          ? '0 0 0 2px var(--paper), 0 0 0 4px var(--sage-500)'
                          : undefined,
                    }}
                  />
                ))}
              </div>
              <div className="pointer-events-none absolute bottom-0 right-0 top-0 w-10 bg-gradient-to-l from-[var(--paper)] to-transparent" />
            </div>
          </div>

          <div className="flex flex-col gap-6 px-2">
            <div className="flex flex-col gap-2">
              <label className="v2-caption">昵称</label>
              <div className="relative">
                <UserIcon
                  className="absolute left-3 top-3.5 size-5 text-[var(--ink-3)]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="你的昵称"
                  maxLength={64}
                  className="v2-input !pl-10"
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <label className="v2-caption">性别（影响默认头像）</label>
              <div className="v2-segmented">
                <button
                  onClick={() => setGender('male')}
                  className={`v2-segmented-item flex items-center justify-center gap-2 ${
                    gender === 'male' ? 'is-active' : ''
                  }`}
                >
                  <span>男生</span>
                  {gender === 'male' && <Check className="size-4" strokeWidth={1.75} />}
                </button>
                <button
                  onClick={() => setGender('female')}
                  className={`v2-segmented-item flex items-center justify-center gap-2 ${
                    gender === 'female' ? 'is-active' : ''
                  }`}
                >
                  <span>女生</span>
                  {gender === 'female' && <Check className="size-4" strokeWidth={1.75} />}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="px-[var(--page-gutter)] pb-8 pt-4">
          <button
            onClick={handleSave}
            disabled={isSaving || isProcessingAvatar || !hasChanges}
            className="v2-btn v2-btn-primary w-full"
          >
            {isSaving ? (
              '保存中...'
            ) : isProcessingAvatar ? (
              '头像处理中...'
            ) : (
              <>
                <Save className="size-5" strokeWidth={1.75} />
                保存资料
              </>
            )}
          </button>
        </div>
      </motion.div>
    </MotionConfig>
  );
};
