import { useEffect, useId, useRef } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  size?: 'md' | 'lg';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}

/**
 * Accessible modal confirmation dialog built on native <dialog>.showModal().
 * Browser provides top-layer rendering, inert background, Esc dismissal, and focus return.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Konfirmasi',
  cancelLabel = 'Batal',
  tone = 'primary',
  size = 'md',
  busy = false,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;

    const handleClose = () => {
      el.returnValue = '';
      if (open) onCancel();
    };

    const handleCancel = (e: Event) => {
      if (busy) {
        e.preventDefault();
        return;
      }
      onCancel();
    };

    el.addEventListener('close', handleClose);
    el.addEventListener('cancel', handleCancel);
    return () => {
      el.removeEventListener('close', handleClose);
      el.removeEventListener('cancel', handleCancel);
    };
  }, [open, busy, onCancel]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={size === 'lg' ? 'dialog-wide' : undefined}
    >
      {open && (
        <div className="p-6">
          <h2 id={titleId} className="text-lg font-bold text-[var(--ink-primary)] tracking-tight">
            {title}
          </h2>
          <p className="mt-2 text-sm text-[var(--ink-secondary)]">{description}</p>
          {children && <div className="mt-4">{children}</div>}
          <div className="mt-6 flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="min-h-11 rounded-lg border border-[var(--border-strong)] bg-white px-4 py-2 text-sm font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className={`min-h-11 rounded-lg px-4 py-2 text-sm font-semibold text-white transition disabled:opacity-50 ${
                tone === 'danger'
                  ? 'bg-[var(--danger-600)] hover:bg-red-800'
                  : 'bg-[var(--brand-700)] hover:bg-[var(--brand-600)]'
              }`}
            >
              {busy ? 'Memproses...' : confirmLabel}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
