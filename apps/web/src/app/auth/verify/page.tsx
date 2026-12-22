'use client';

import { useEffect, useState } from 'react';

import { apiFetch } from '@/lib/api/client';

/**
 * Landing page for the emailed sign-in link (`/auth/verify?token=…`, built in
 * `lib/auth/tokens.ts`). The token is exchanged by POST /api/v1/auth/verify.
 *
 * Signing in needs one click instead of firing on load: mail scanners and link previewers
 * open URLs, and an automatic exchange would spend the one-time token before the person
 * ever sees it.
 */
export default function VerifyPage() {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get('token'));
  }, []);

  async function signIn(): Promise<void> {
    if (!token) return;
    setBusy(true);
    setStatus('');
    try {
      await apiFetch('/api/v1/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      window.location.href = '/app';
    } catch {
      setStatus('That sign-in link is no longer valid. Request a new one.');
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-6 py-16">
      <header>
        <h1 className="text-xl font-medium tracking-tight">Sign in to Chat Ninja</h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--cn-fg-muted)' }}>
          {token === null
            ? 'This sign-in link is missing its token.'
            : 'Continue to finish signing in on this device.'}
        </p>
      </header>

      {token ? (
        <button
          type="button"
          onClick={() => void signIn()}
          disabled={busy}
          className="rounded-md px-4 py-2 text-sm font-medium"
          style={{ background: 'var(--cn-accent, #4f46e5)', color: '#fff' }}
        >
          {busy ? 'Signing in…' : 'Continue'}
        </button>
      ) : null}

      <p role="status" aria-live="polite" className="text-sm">
        {status}
      </p>

      <a href="/login" className="text-sm underline">
        Back to sign in
      </a>
    </main>
  );
}
