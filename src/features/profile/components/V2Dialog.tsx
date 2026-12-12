import React, { useEffect } from 'react';

interface V2DialogProps {
  /** 对话框的无障碍名，对应 1.0 里 `role="dialog" aria-label={title}`。 */
  ariaLabel: string;
  onClose: () => void;
  /** 点遮罩是否关闭。1.0 的三个弹窗行为并不一致，迁移只换壳，不统一它们。 */
  closeOnBackdrop?: boolean;
  /** Esc 是否关闭（原来的共享 Modal 有，消息中心/反馈弹窗没有）。 */
  closeOnEscape?: boolean;
  /** 外层定位容器的层级类名。 */
  className?: string;
  /** 面板本身的附加类名。 */
  panelClassName?: string;
  children: React.ReactNode;
}

/**
 * v2 弹窗外壳：遮罩 + 底部抽屉（≥640px 居中）。
 *
 * 只负责壳：标题栏、页脚由调用方放进 `children`。关闭方式全部显式声明，
 * 免得迁移时顺手给某个弹窗加上它原来没有的关闭途径。
 */
export const V2Dialog: React.FC<V2DialogProps> = ({
  ariaLabel,
  onClose,
  closeOnBackdrop = false,
  closeOnEscape = false,
  className = 'z-[60]',
  panelClassName = '',
  children,
}) => {
  useEffect(() => {
    if (!closeOnEscape) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [closeOnEscape, onClose]);

  return (
    <div className={`fixed inset-0 ${className}`}>
      <div
        className="v2-modal-backdrop"
        onClick={closeOnBackdrop ? onClose : undefined}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        className={`v2-modal ${panelClassName}`}
      >
        <div className="v2-modal-handle" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
};
