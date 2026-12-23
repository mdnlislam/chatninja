import { redirect } from 'next/navigation';

/** A bot opens on its inbox. */
export default async function BotIndexPage({ params }: { params: Promise<{ botId: string }> }) {
  const { botId } = await params;
  redirect(`/app/bots/${botId}/conversations`);
}
