import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendMessage } from './api';

const send = () =>
  sendMessage({
    apiUrl: 'https://api.test',
    botId: 'b1',
    sid: 's1',
    message: 'hello',
    attachmentIds: [],
    clientMsgId: 'c1',
    pageUrl: 'https://shop.test/',
    channel: 'widget',
  });

const respond = (status: number, body: string) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));

afterEach(() => vi.unstubAllGlobals());

describe('sendMessage', () => {
  it('returns the id and seq the server stored', async () => {
    respond(200, JSON.stringify({ messageId: 'm1', seq: 4 }));
    expect(await send()).toEqual({ ok: true, messageId: 'm1', seq: 4 });
  });

  it('reports a refusal with its code, so a rate limit can be told apart', async () => {
    respond(429, JSON.stringify({ code: 'rate_limited', detail: 'Slow down' }));
    expect(await send()).toEqual({ ok: false, code: 'rate_limited', message: 'Slow down' });
  });

  it('survives an error page that is not JSON', async () => {
    respond(502, '<html>');
    expect(await send()).toMatchObject({ ok: false, code: '502' });
  });

  it('throws when the network fails, so the caller offers a retry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(send()).rejects.toThrow('offline');
  });
});
