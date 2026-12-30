/**
 * The panel's transcript, and how the server's copy is folded into it.
 *
 * The panel draws a message the moment it is sent, before the server has numbered it. The
 * same message then comes back from the events
 * poll, so it is matched to what is already on screen instead of being drawn twice.
 */
import type { SentAttachment, TranscriptEvent } from './api';

export interface Turn {
  id: string;
  from: 'visitor' | 'ai' | 'agent';
  text: string;
  attachments: SentAttachment[];
  messageId: string | null;
  clientMsgId: string | null;
  /** The server's order. Null until the server's copy has been seen. */
  seq: number | null;
  /** The server never accepted it; the visitor is offered a retry. */
  failed: boolean;
}

/** A picture this browser just sent is already on screen; swapping its link would flicker. */
function freshestFiles(known: SentAttachment[], incoming: SentAttachment[]): SentAttachment[] {
  return incoming.map((file) => {
    const local = known.find((entry) => entry.id === file.id && entry.url?.startsWith('blob:'));
    return local ?? file;
  });
}

export function mergeEvents(turns: readonly Turn[], events: readonly TranscriptEvent[]): Turn[] {
  const next = [...turns];
  for (const event of events) {
    const index = next.findIndex(
      (turn) =>
        turn.messageId === event.id ||
        (event.clientMsgId !== null && turn.clientMsgId === event.clientMsgId),
    );
    const known = next[index];
    if (known) {
      next[index] = {
        ...known,
        attachments: freshestFiles(known.attachments, event.attachments),
        messageId: event.id,
        seq: event.seq,
        failed: false,
      };
      continue;
    }
    next.push({
      id: event.id,
      from: event.from === 'system' ? 'ai' : event.from,
      text: event.text,
      attachments: event.attachments,
      messageId: event.id,
      clientMsgId: event.clientMsgId,
      seq: event.seq,
      failed: false,
    });
  }
  // An unsent message has no place in the server's order yet, so it stays at the end.
  return next.sort((a, b) => (a.seq ?? Infinity) - (b.seq ?? Infinity) || 0);
}

const READ_KEY = '_cn_read';

/** The newest `seq` this browser has shown the visitor; drives the launcher's unread badge. */
export function readMark(target: Window, botId: string): number {
  try {
    return Number(target.localStorage.getItem(`${READ_KEY}:${botId}`)) || 0;
  } catch {
    return 0;
  }
}

export function saveReadMark(target: Window, botId: string, seq: number): void {
  try {
    target.localStorage.setItem(`${READ_KEY}:${botId}`, String(seq));
  } catch {
    // Storage disabled: the badge may reappear on the next page, which is harmless.
  }
}
