import { describe, expect, it } from 'vitest';

import { readSse } from './api';

function responseOf(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream);
}

async function drain(response: Response): Promise<{ event: string; data: unknown }[]> {
  const frames: { event: string; data: unknown }[] = [];
  for await (const frame of readSse(response)) frames.push(frame);
  return frames;
}

describe('readSse', () => {
  it('parses whole frames', async () => {
    const frames = await drain(
      responseOf([
        'event: token\ndata: {"text":"Hi"}\n\n',
        'event: done\ndata: {"messageId":"m1"}\n\n',
      ]),
    );
    expect(frames.map((frame) => frame.event)).toEqual(['token', 'done']);
    expect(frames[0]?.data).toEqual({ text: 'Hi' });
  });

  /**
   * The bug this parser is written around: a network read boundary falls wherever TCP
   * decides, routinely mid-line. Parsing each read independently drops exactly the tokens
   * that straddle a boundary, which looks like an answer with random words missing.
   */
  it('reassembles a frame split across reads', async () => {
    const frames = await drain(
      responseOf(['event: tok', 'en\ndata: {"te', 'xt":"Hello"}', '\n\n']),
    );
    expect(frames).toEqual([{ event: 'token', data: { text: 'Hello' } }]);
  });

  it('ignores the heartbeat comment', async () => {
    const frames = await drain(
      responseOf([': keep-alive\n\n', 'event: token\ndata: {"text":"a"}\n\n']),
    );
    expect(frames).toHaveLength(1);
  });

  it('skips a frame whose data is not JSON rather than ending the stream', async () => {
    const frames = await drain(
      responseOf(['event: token\ndata: not json\n\n', 'event: token\ndata: {"text":"b"}\n\n']),
    );
    expect(frames).toEqual([{ event: 'token', data: { text: 'b' } }]);
  });

  it('yields nothing for an empty body', async () => {
    expect(await drain(new Response(null))).toEqual([]);
  });
});
