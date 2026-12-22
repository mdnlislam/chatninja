import { EmptyState } from '@/components/ui';

export default function ConversationsPage() {
  return (
    <EmptyState
      title="Pick a conversation"
      description="Choose one from the list to read it and reply. New messages appear on their own."
    />
  );
}
