import { createServer, type AddressInfo, type Server } from 'node:net';

import { describe, expect, it } from 'vitest';

import { createClamAvScanner, parseClamAvReply } from './clamav';

function encodeLength(length: number): Buffer {
  const buf = Buffer.allocUnsafe(4);
  buf.writeUInt32BE(length, 0);
  return buf;
}

/**
 * A clamd stand-in: reads an INSTREAM session and replies with `reply`. Captures the
 * assembled payload so we can assert the client framed the bytes correctly.
 */
async function serve(
  reply: string,
): Promise<{ port: number; received: Promise<Buffer>; close: () => Promise<void> }> {
  let resolveReceived: (value: Buffer) => void = () => undefined;
  const received = new Promise<Buffer>((resolve) => {
    resolveReceived = resolve;
  });

  const server: Server = createServer((socket) => {
    const chunks: Buffer[] = [];
    socket.on('data', (data: Buffer) => {
      chunks.push(data);
      const buf = Buffer.concat(chunks);
      // A complete INSTREAM session ends with a zero-length frame; reply then, do not
      // wait for FIN — the real clamd answers before the client closes.
      if (!isInstreamComplete(buf)) return;
      const payload = decodeInstream(buf);
      resolveReceived(payload);
      socket.end(reply);
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;

  return {
    port: address.port,
    received,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function isInstreamComplete(buf: Buffer): boolean {
  if (buf.byteLength < 14) return false;
  let offset = 10;
  while (offset + 4 <= buf.byteLength) {
    const length = buf.readUInt32BE(offset);
    offset += 4;
    if (length === 0) return true;
    offset += length;
  }
  return false;
}

function decodeInstream(buf: Buffer): Buffer {
  const command = buf.subarray(0, 10).toString('utf8');
  if (command !== 'zINSTREAM\0')
    throw new Error(`expected zINSTREAM, got ${JSON.stringify(command)}`);
  const parts: Buffer[] = [];
  let offset = 10;
  while (offset + 4 <= buf.byteLength) {
    const length = buf.readUInt32BE(offset);
    offset += 4;
    if (length === 0) break;
    parts.push(buf.subarray(offset, offset + length));
    offset += length;
  }
  return Buffer.concat(parts);
}

describe('parseClamAvReply', () => {
  it('treats OK as clean', () => {
    expect(parseClamAvReply('stream: OK')).toEqual({ clean: true });
  });

  it('extracts the signature from a FOUND line', () => {
    expect(parseClamAvReply('stream: Eicar-Test-Signature FOUND')).toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
  });
});

describe('an answer that is not a verdict', () => {
  it.each(['', 'INSTREAM size limit exceeded. ERROR'])(
    'is never treated as clean: "%s"',
    (reply) => {
      expect(() => parseClamAvReply(reply)).toThrow(/did not scan/);
    },
  );

  it('accepts the zero byte clamd ends its reply with', () => {
    expect(parseClamAvReply('stream: OK\0')).toEqual({ clean: true });
  });
});

describe('createClamAvScanner', () => {
  it('sends the whole buffer and reports clean', async () => {
    const daemon = await serve('stream: OK\n');
    try {
      const scanner = createClamAvScanner({ host: '127.0.0.1', port: daemon.port });
      const payload = Buffer.from('hello-clam');
      await expect(scanner.scan(payload, 'a.txt')).resolves.toEqual({ clean: true });
      await expect(daemon.received).resolves.toEqual(payload);
    } finally {
      await daemon.close();
    }
  });

  it('reports the signature when the daemon rejects the file', async () => {
    const daemon = await serve('stream: Eicar-Test-Signature FOUND\n');
    try {
      const scanner = createClamAvScanner({ host: '127.0.0.1', port: daemon.port });
      await expect(scanner.scan(Buffer.from('X5O'), 'eicar.txt')).resolves.toEqual({
        clean: false,
        signature: 'Eicar-Test-Signature',
      });
    } finally {
      await daemon.close();
    }
  });
});

describe('clamAvInstream framing', () => {
  it('length-prefixes chunks and terminates with a zero frame', () => {
    // Sanity that the helper the fake daemon uses matches the client.
    const payload = Buffer.from('abcd');
    const framed = Buffer.concat([
      Buffer.from('zINSTREAM\0'),
      encodeLength(payload.byteLength),
      payload,
      encodeLength(0),
    ]);
    expect(decodeInstream(framed).toString('utf8')).toBe('abcd');
  });
});
