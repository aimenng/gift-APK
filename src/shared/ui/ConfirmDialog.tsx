import React, { useCallback, useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  confirmTone?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  description,
  confirmText = '确认',
  cancelText = '取消',
  confirmTone = 'primary',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loading) {
        onCancel();
      }
    },
    [loading, onCancel]
  );

  useEffect(() => {
    if (!isOpen) return;
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown, isOpen]);

  if (!isOpen) return null;

  const confirmButtonClass =
    confirmTone === 'danger' ? 'v2-btn-danger' : 'v2-btn-primary';

  return (
    <div className="fixed inset-0 z-[140] flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <button
        type="button"
        className="v2-modal-backdrop"
        onClick={loading ? undefined : onCancel}
        aria-label="关闭确认弹窗"
      />

      <div
        className="v2-page relative z-[51] w-full max-w-sm rounded-[var(--r-lg)] p-5 animate-scale-up"
        style={{ boxShadow: 'var(--shadow-float)' }}
      >
        <div className="flex items-start gap-3">
          <div
            className="mt-0.5 rounded-[var(--r-sm)] p-2.5"
            style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="v2-title">{title}</h3>
            {description && <p className="v2-caption mt-1">{description}</p>}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="v2-btn v2-btn-secondary"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`v2-btn ${confirmButtonClass}`}
          >
            {loading ? '处理中...' : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
};
