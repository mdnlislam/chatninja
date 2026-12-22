'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { Loading } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api/client';
import type { BotSummary } from '@/lib/bots/types';

/** The short address for the inbox: opens the newest bot's conversations. */
export default function ChatPage() {
  const router = useRouter();

  useEffect(() => {
    apiFetch<{ bots: BotSummary[] }>('/api/v1/bots').then(
      ({ bots }) => {
        const bot = bots[0];
        router.replace(bot ? `/app/bots/${bot.id}/conversations` : '/app');
      },
      (error: unknown) =>
        router.replace(error instanceof ApiError && error.status === 401 ? '/login' : '/app'),
    );
  }, [router]);

  return <Loading label="Opening your inbox" />;
}
