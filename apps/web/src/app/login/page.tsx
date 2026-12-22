'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';

import { apiFetch } from '@/lib/api/client';

/**
 * Sign-in. Both routes docs/11 § Onboarding assumes: a magic link, and a password for
 * people who have set one.
 *
 * Accessibility is not decoration here — docs/17 § UI definition of done requires a
 * complete keyboard flow and axe AA, and tests/e2e/a11y.spec.ts gates it. Hence the real
 * <label> elements, the aria-live status region, and the visible focus ring from
 * globals.css.
 */
export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState<string>('');
  const [busy, setBusy] = useState(false);

  async function requestMagicLink(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setStatus('');
    try {
      await apiFetch('/api/v1/auth/magic-link', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      // Deliberately the same message whether or not the address has an account.
      setStatus('If that address has an account, a sign-in link is on its way.');
    } catch {
      setStatus('Could not send a sign-in link. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submitPassword(event: FormEvent): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setStatus('');
    try {
      await apiFetch('/api/v1/auth/password/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      window.location.href = '/app';
    } catch {
      setStatus('Incorrect email or password.');
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-6 py-16">
      <header>
        <h1 className="text-xl font-medium tracking-tight">Sign in to Chat Ninja</h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--cn-fg-muted)' }}>
          Live chat for your website.
        </p>
      </header>

      <form className="flex flex-col gap-4" onSubmit={(event) => void submitPassword(event)}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="email" className="text-xs font-medium">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="min-h-11 rounded-[var(--radius-control)] border px-3 text-sm"
            style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg)' }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="password" className="text-xs font-medium">
            Password
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="min-h-11 rounded-[var(--radius-control)] border px-3 text-sm"
            style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg)' }}
          />
        </div>

        <button
          type="submit"
          disabled={busy}
          className="min-h-11 rounded-[var(--radius-control)] text-sm font-medium disabled:opacity-60"
          style={{ background: 'var(--cn-accent)', color: 'var(--cn-accent-contrast)' }}
        >
          Sign in
        </button>

        <button
          type="button"
          onClick={(event) => void requestMagicLink(event)}
          disabled={busy || email === ''}
          className="min-h-11 rounded-[var(--radius-control)] border text-sm disabled:opacity-60"
          style={{ borderColor: 'var(--cn-border)' }}
        >
          Email me a sign-in link
        </button>
      </form>

      <p className="text-xs">
        New here?{' '}
        <Link href="/signup" className="underline underline-offset-2">
          Create an account
        </Link>
      </p>

      {/* Announced to assistive technology without stealing focus (docs/17 § Accessibility). */}
      <p
        role="status"
        aria-live="polite"
        className="text-xs"
        style={{ color: 'var(--cn-fg-muted)' }}
      >
        {status}
      </p>
    </main>
  );
}
