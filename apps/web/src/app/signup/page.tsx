'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';

import { Button, ErrorNote, Field, TextInput } from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction } from '@/lib/api/useApi';

/**
 * Creates an account, signs straight in (the signup route sets the session cookie) and makes
 * the first bot, so a new owner lands in a working inbox.
 */
export default function SignupPage() {
  const { busy, error, run } = useAction();
  const [accountName, setAccountName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const created = await run(() =>
      apiFetch('/api/v1/auth/signup', {
        method: 'POST',
        body: JSON.stringify({ accountName, email, password }),
      }),
    );
    if (!created) return;
    // If this fails the account still exists, and /chat falls back to the "New bot" screen.
    await run(() =>
      apiFetch('/api/v1/bots', {
        method: 'POST',
        body: JSON.stringify({ name: accountName, slug: 'chat' }),
      }),
    );
    window.location.href = '/chat';
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-6 py-16">
      <h1 className="text-xl font-medium tracking-tight">Create your account</h1>

      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)}>
        <Field label="Business name">
          {({ id }) => (
            <TextInput
              id={id}
              required
              minLength={2}
              maxLength={120}
              autoComplete="organization"
              value={accountName}
              onChange={(event) => setAccountName(event.target.value)}
            />
          )}
        </Field>
        <Field label="Email" hint="Unanswered messages are emailed here.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          )}
        </Field>
        <Field label="Password" hint="At least 12 characters.">
          {({ id, describedBy }) => (
            <TextInput
              id={id}
              aria-describedby={describedBy}
              type="password"
              required
              minLength={12}
              maxLength={200}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          )}
        </Field>
        {error !== null && <ErrorNote message={error} />}
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
        </Button>
      </form>

      <p className="text-xs">
        Already have an account?{' '}
        <Link href="/login" className="underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </main>
  );
}
