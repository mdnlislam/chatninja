/**
 * The widget's HTTP client. It sends no credentials: the visitor's session on the CUSTOMER's
 * site is none of our business.
 */
const JSON_HEADERS = { 'content-type': 'application/json' };

async function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: JSON_HEADERS,
    credentials: 'omit',
    body: JSON.stringify(body),
  });
}

export type SendResult =
  { ok: true; messageId: string; seq: number } | { ok: false; code: string; message: string };

/** Sends one message. Throws when the network fails, so the caller can offer a retry. */
export async function sendMessage(options: {
  apiUrl: string;
  botId: string;
  sid: string;
  message: string;
  clientMsgId: string;
  pageUrl: string;
  channel: 'widget' | 'hosted';
}): Promise<SendResult> {
  const { apiUrl, ...body } = options;
  const response = await postJson(`${apiUrl}/api/v1/chat`, body);
  if (response.ok) {
    const stored = (await response.json()) as { messageId: string; seq: number };
    return { ok: true, ...stored };
  }
  const problem = (await response.json().catch(() => ({}))) as {
    code?: string;
    title?: string;
    detail?: string;
  };
  return {
    ok: false,
    code: problem.code ?? String(response.status),
    message: problem.detail ?? problem.title ?? 'Something went wrong.',
  };
}

export interface TranscriptEvent {
  id: string;
  seq: number;
  from: 'visitor' | 'ai' | 'agent' | 'system';
  text: string;
  clientMsgId: string | null;
}

export interface TranscriptDelta {
  contactCaptured: boolean;
  messages: TranscriptEvent[];
}

/** Everything after `since`, or null when the request failed; the next poll asks again. */
export async function fetchEvents(options: {
  apiUrl: string;
  botId: string;
  sid: string;
  since: number;
}): Promise<TranscriptDelta | null> {
  try {
    const response = await postJson(`${options.apiUrl}/api/v1/chat/events`, {
      botId: options.botId,
      sid: options.sid,
      since: options.since,
    });
    return response.ok ? ((await response.json()) as TranscriptDelta) : null;
  } catch {
    return null;
  }
}

export async function submitLead(options: {
  apiUrl: string;
  botId: string;
  sid: string;
  source: 'form' | 'handoff';
  fields: Record<string, string>;
}): Promise<boolean> {
  const response = await postJson(`${options.apiUrl}/api/v1/chat/lead`, {
    botId: options.botId,
    sid: options.sid,
    source: options.source,
    fields: options.fields,
  });
  return response.ok;
}
