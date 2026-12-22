'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { Loading } from '@/components/ui';

/** The workspace opens on Sources: an empty bot's next action is always "add content". */
export default function BotIndexPage() {
  const params = useParams<{ botId: string }>();
  const router = useRouter();

  useEffect(() => {
    router.replace(`/app/bots/${params.botId}/sources`);
  }, [params.botId, router]);

  return <Loading label="Opening" />;
}
