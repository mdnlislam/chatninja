'use client';

/**
 * A modal dialog.
 *
 * `<dialog showModal>` rather than a hand-built overlay: the browser gives focus trapping,
 * the inert backdrop, Escape-to-close and the correct accessibility semantics for free, and
 * every one of those is something a hand-rolled modal gets subtly wrong. docs/17 § UI
 * definition of done requires the keyboard flow to be complete, and this is how.
 */
import { useEffect, useRef, type ReactNode } from 'react';

export function Dialog({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();

    // Escape fires `cancel`, which would close the element without telling React.
    const onCancel = (event: Event): void => {
      event.preventDefault();
      onClose();
    };
    dialog.addEventListener('cancel', onCancel);
    return () => dialog.removeEventListener('cancel', onCancel);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="cn-dialog-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-[var(--radius-panel)] border p-0 backdrop:bg-black/40"
      style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg)', color: 'var(--cn-fg)' }}
    >
      <div className="flex flex-col gap-5 p-6">
        <header className="flex flex-col gap-1">
          <h2 id="cn-dialog-title" className="text-base font-medium tracking-tight">
            {title}
          </h2>
          {description !== undefined && (
            <p className="text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
              {description}
            </p>
          )}
        </header>
        {children}
      </div>
    </dialog>
  );
}
