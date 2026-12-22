import type { ReactNode } from 'react';

import { BotWorkspace } from '@/components/BotWorkspace';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export default async function BotLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ botId: string }>;
}) {
  const { botId } = await params;
  return <BotWorkspace botId={botId}>{children}</BotWorkspace>;
}
