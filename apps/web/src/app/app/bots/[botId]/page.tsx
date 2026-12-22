'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { useBot } from '@/components/BotWorkspace';
import { Loading } from '@/components/ui';

/** Opens on the inbox, or on Sources when the AI is on and needs content to answer from. */
export default function BotIndexPage() {
  const { bot } = useBot();
  const router = useRouter();

  useEffect(() => {
    router.replace(`/app/bots/${bot.id}/${bot.aiEnabled ? 'sources' : 'conversations'}`);
  }, [bot.id, bot.aiEnabled, router]);

  return <Loading label="Opening" />;
}
