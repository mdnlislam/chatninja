/**
 * The widget's HTTP client. docs/06 § Streaming contract, docs/08 § Features.
 *
 * `fetch` with a manual SSE parser rather than `EventSource`, for two reasons EventSource
 * cannot do: the request is a POST with a JSON body, and it must carry no credentials —
 * the visitor's session on the CUSTOMER's site is none of our business, and sending it
 * would make the CORS policy on the API a real one rather than the formality it is.
 */
export interface ChatEventFrame {
  event: string;
  data: Record<string, unknown>;
}

export interface Citation {
  chunkId: string;
  documentId: string;
  title: string | null;
  url: string | null;
  snippet: string;
  score: number;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

/**
 * Reads a string field out of a frame.
 *
 * The frame is `JSON.parse` output, so every value is `unknown` and a malformed or
 * hostile frame could hold an object where a string belongs — `String(value)` would then
 * render "[object Object]" into the transcript. Anything that is not already a string is
 * treated as absent.
 */
export function frameString(data: Record<string, unknown>, key: string, fallback = ''): string {
  const value = data[key];
  return typeof value === 'string' ? value : fallback;
}

async function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: JSON_HEADERS,
    credentials: 'omit',
    body: JSON.stringify(body),
  });
}

/**
 * Splits an SSE byte stream into frames.
 *
 * The buffer is kept across reads because a chunk boundary falls wherever TCP decides, not
 * where a frame ends: a 4 KB read routinely cuts a `data:` line in half, and parsing each
 * read independently would drop exactly the tokens that straddle a boundary.
 */
export async function* readSse(response: Response): AsyncGenerator<ChatEventFrame> {
  const body = response.body;
  if (!body) return;

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let split = buffer.indexOf('\n\n');
      while (split !== -1) {
        const raw = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        split = buffer.indexOf('\n\n');

        let event = 'message';
        const dataLines: string[] = [];
        for (const line of raw.split('\n')) {
          // A comment line is the heartbeat (docs/06 § Streaming contract); ignore it.
          if (line.startsWith(':')) continue;
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) continue;

        try {
          yield { event, data: JSON.parse(dataLines.join('\n')) as Record<string, unknown> };
        } catch {
          // A truncated frame is not worth tearing the stream down for.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export interface SendMessageOptions {
  apiUrl: string;
  botId: string;
  sid: string;
  message: string;
  clientMsgId: string;
  pageUrl?: string;
  turnstileToken?: string;
  channel: 'widget' | 'hosted';
  signal?: AbortSignal;
}

export async function* sendMessage(options: SendMessageOptions): AsyncGenerator<ChatEventFrame> {
  const response = await fetch(`${options.apiUrl}/api/v1/chat`, {
    method: 'POST',
    headers: JSON_HEADERS,
    credentials: 'omit',
    ...(options.signal ? { signal: options.signal } : {}),
    body: JSON.stringify({
      botId: options.botId,
      sid: options.sid,
      message: options.message,
      clientMsgId: options.clientMsgId,
      channel: options.channel,
      ...(options.pageUrl ? { pageUrl: options.pageUrl } : {}),
      ...(options.turnstileToken ? { turnstileToken: options.turnstileToken } : {}),
    }),
  });

  if (!response.ok) {
    const problem = (await response.json().catch(() => ({}))) as {
      code?: string;
      title?: string;
      detail?: string;
    };
    yield {
      event: 'error',
      data: {
        // Refused before it was stored, as opposed to an answer that failed midway.
        unsent: true,
        code: problem.code ?? String(response.status),
        message: problem.detail ?? problem.title ?? 'Something went wrong.',
      },
    };
    return;
  }

  yield* readSse(response);
}

export interface TranscriptEvent {
  id: string;
  seq: number;
  from: 'visitor' | 'ai' | 'agent' | 'system';
  text: string;
  clientMsgId: string | null;
  citations: Citation[];
  feedback: 'up' | 'down' | null;
}

export interface TranscriptDelta {
  /** A person, not the AI, is answering. */
  human: boolean;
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

export async function sendFeedback(options: {
  apiUrl: string;
  botId: string;
  messageId: string;
  feedback: 'up' | 'down' | null;
}): Promise<void> {
  await postJson(`${options.apiUrl}/api/v1/chat/feedback`, {
    botId: options.botId,
    messageId: options.messageId,
    feedback: options.feedback,
  });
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
