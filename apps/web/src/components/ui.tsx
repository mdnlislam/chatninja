'use client';

/**
 * The dashboard's primitives. docs/17-design-ui.md § Design system is authoritative for
 * every value: 4px grid, radius 6/8/12/16 with the concentric rule, type scale 12/13/14/16/
 * 20/24, weights 400 and 500 only, one indigo accent, enter 200 ms / exit 150 ms on
 * cubic-bezier(0.2, 0, 0, 1), scale 0.96 on press, no bounce.
 *
 * Every colour, radius and duration is a token from packages/shared/tokens.css. A literal
 * hex or a `rounded-md` anywhere in a screen is the thing this file exists to prevent — the
 * UI definition of done in docs/17 lists "no ad-hoc colors, radii, or durations".
 *
 * shadcn/ui is the stated component base. These are the handful of parts the dashboard
 * actually uses, written against the same tokens: pulling the generator in for a Button and
 * a Table would add a second source of truth for spacing and focus, which is the failure
 * docs/17 is guarding against.
 */
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { createContext, useCallback, useContext, useId, useMemo, useState } from 'react';

/* ── Buttons ──────────────────────────────────────────────────────────────────────── */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BUTTON_BASE =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-[var(--radius-control)] px-3 text-sm font-medium transition-[transform,background-color] duration-[var(--duration-press)] ease-[var(--ease-standard)] active:scale-[0.96] disabled:pointer-events-none disabled:opacity-60';

export function Button({
  variant = 'secondary',
  className = '',
  style,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const styles: Record<ButtonVariant, React.CSSProperties> = {
    primary: { background: 'var(--cn-accent)', color: 'var(--cn-accent-contrast)' },
    secondary: { borderWidth: 1, borderColor: 'var(--cn-border)', background: 'var(--cn-bg)' },
    ghost: { color: 'var(--cn-fg-muted)' },
    danger: { borderWidth: 1, borderColor: 'var(--cn-danger)', color: 'var(--cn-danger-text)' },
  };
  return (
    <button
      type="button"
      {...props}
      className={`${BUTTON_BASE} ${className}`}
      style={{ ...styles[variant], ...style }}
    />
  );
}

/* ── Fields ───────────────────────────────────────────────────────────────────────── */

const CONTROL =
  'min-h-9 w-full rounded-[var(--radius-control)] border px-3 py-2 text-sm outline-none';
const CONTROL_STYLE: React.CSSProperties = {
  borderColor: 'var(--cn-border)',
  background: 'var(--cn-bg)',
  color: 'var(--cn-fg)',
};

/**
 * A labelled control. The label is a real `<label for>`, and the hint is wired with
 * `aria-describedby` — docs/17 § Accessibility, and what the axe gate checks.
 */
export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (ids: { id: string; describedBy: string | undefined }) => ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      {children({ id, describedBy: hint === undefined ? undefined : hintId })}
      {hint !== undefined && (
        <p id={hintId} className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input {...props} className={`${CONTROL} ${props.className ?? ''}`} style={CONTROL_STYLE} />
  );
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`${CONTROL} resize-y ${props.className ?? ''}`}
      style={CONTROL_STYLE}
    />
  );
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select {...props} className={`${CONTROL} ${props.className ?? ''}`} style={CONTROL_STYLE} />
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 accent-[var(--cn-accent)]"
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        {hint !== undefined && (
          <p className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/* ── Surfaces ─────────────────────────────────────────────────────────────────────── */

/** Concentric radii (docs/17): a card's inner elements use the next radius down. */
export function Card({
  title,
  description,
  actions,
  children,
}: {
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      className="flex flex-col gap-4 rounded-[var(--radius-surface)] border p-5"
      style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg)' }}
    >
      {(title !== undefined || actions !== undefined) && (
        <header className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            {title !== undefined && <h2 className="text-sm font-medium">{title}</h2>}
            {description !== undefined && (
              <p className="text-xs" style={{ color: 'var(--cn-fg-muted)' }}>
                {description}
              </p>
            )}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

/** docs/09 § Empty states: "every list has an empty state with the next action". */
export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div
      className="flex flex-col items-center gap-3 rounded-[var(--radius-surface)] border border-dashed px-6 py-12 text-center"
      style={{ borderColor: 'var(--cn-border)' }}
    >
      <p className="text-sm font-medium text-balance">{title}</p>
      <p className="max-w-sm text-xs text-balance" style={{ color: 'var(--cn-fg-muted)' }}>
        {description}
      </p>
      {action}
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'accent';
}) {
  // A badge's colour is applied to TEXT, so it takes the -text variants (docs/17 § UI
  // definition of done: contrast is part of done, and axe gates it).
  const colors: Record<string, string> = {
    neutral: 'var(--cn-fg-muted)',
    success: 'var(--cn-success-text)',
    warning: 'var(--cn-warning-text)',
    danger: 'var(--cn-danger-text)',
    accent: 'var(--cn-accent)',
  };
  return (
    <span
      className="inline-flex items-center rounded-[var(--radius-control)] border px-1.5 py-0.5 text-2xs"
      style={{ borderColor: 'var(--cn-border)', color: colors[tone] }}
    >
      {children}
    </span>
  );
}

/**
 * A table that scrolls inside itself rather than pushing the page sideways, which is the
 * one layout failure a dense table reliably causes on a narrow screen.
 */
export function Table({ headers, children }: { headers: readonly string[]; children: ReactNode }) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full min-w-[32rem] border-collapse text-sm">
        <thead>
          <tr>
            {headers.map((header) => (
              <th
                key={header}
                scope="col"
                className="border-b px-3 py-2 text-left text-2xs font-medium"
                style={{ borderColor: 'var(--cn-border)', color: 'var(--cn-fg-muted)' }}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return (
    <tr className="align-top" style={{ borderBottom: '1px solid var(--cn-border)' }}>
      {children}
    </tr>
  );
}

export function Cell({ children, numeric = false }: { children: ReactNode; numeric?: boolean }) {
  return (
    <td className="px-3 py-2.5" {...(numeric ? { 'data-numeric': true } : {})}>
      {children}
    </td>
  );
}

/* ── Toasts ───────────────────────────────────────────────────────────────────────── */

interface Toast {
  id: number;
  message: string;
  tone: 'ok' | 'error';
}

const ToastContext = createContext<(message: string, tone?: 'ok' | 'error') => void>(
  () => undefined,
);

export function useToast(): (message: string, tone?: 'ok' | 'error') => void {
  return useContext(ToastContext);
}

/** docs/17 § Surfaces: toasts bottom-left, 4 s. */
export function ToastHost({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, tone }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4000);
  }, []);

  const value = useMemo(() => push, [push]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/*
        `role="status"` on the region, not on each toast: a live region must exist in the
        DOM before its content changes, or a screen reader announces nothing.
      */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 left-4 z-50 flex flex-col gap-2"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="rounded-[var(--radius-card)] border px-3 py-2 text-xs shadow-sm"
            style={{
              borderColor: toast.tone === 'error' ? 'var(--cn-danger)' : 'var(--cn-border)',
              background: 'var(--cn-bg)',
              color: toast.tone === 'error' ? 'var(--cn-danger-text)' : 'var(--cn-fg)',
            }}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ── Async state ──────────────────────────────────────────────────────────────────── */

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <p className="py-8 text-center text-xs" role="status" style={{ color: 'var(--cn-fg-muted)' }}>
      {label}…
    </p>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <p
      className="rounded-[var(--radius-card)] border px-3 py-2 text-xs"
      role="alert"
      style={{ borderColor: 'var(--cn-danger)', color: 'var(--cn-danger-text)' }}
    >
      {message}
    </p>
  );
}
