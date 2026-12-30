import { createHash } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCloudinaryStore } from './cloudinary';
import { attachmentKey, safeFilename } from './keys';
import { contentMatches } from './sniff';
import { FileTooLargeError } from './types';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const EXE = Buffer.from('MZ\0\0This program cannot be run in DOS mode', 'latin1');

describe('contentMatches', () => {
  it('catches an .exe under every accepted extension', () => {
    for (const name of ['jpg', 'jpeg', 'png', 'webp', 'pdf', 'docx', 'txt', 'md', 'csv']) {
      expect({ name, accepted: contentMatches(name, EXE) }).toEqual({ name, accepted: false });
    }
  });

  it('accepts real content, and only under its own extension', () => {
    expect(contentMatches('png', PNG)).toBe(true);
    expect(contentMatches('jpg', PNG)).toBe(false);
    expect(contentMatches('jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(contentMatches('webp', Buffer.from('RIFF0000WEBPVP8 '))).toBe(true);
    expect(contentMatches('pdf', Buffer.from('%PDF-1.7'))).toBe(true);
    expect(contentMatches('csv', Buffer.from('নাম,দাম\nশার্ট,৫০০'))).toBe(true);
  });

  it('tells a .docx from any other ZIP, and refuses one with macros', () => {
    const zip = (names: string) => Buffer.from(`PK\x03\x04${names}`, 'latin1');
    expect(contentMatches('docx', zip('[Content_Types].xml word/document.xml'))).toBe(true);
    expect(contentMatches('docx', zip('virus.exe'))).toBe(false);
    expect(
      contentMatches('docx', zip('[Content_Types].xml word/document.xml word/vbaProject.bin')),
    ).toBe(false);
  });
});

describe('storage keys', () => {
  it('cannot be steered out of the account folder by a filename', () => {
    expect(attachmentKey('acc', 'att', '../../etc/passwd.png')).toBe('acc/att/passwd.png');
    expect(safeFilename('..')).toBe('_');
    expect(safeFilename('')).toBe('file');
    expect(safeFilename('ছবি ১.jpg')).toBe('_.jpg');
  });
});

describe('the Cloudinary store', () => {
  const store = createCloudinaryStore({
    cloudName: 'demo',
    apiKey: 'key1',
    apiSecret: 'secret1',
    folder: '/prod/',
  });
  afterEach(() => vi.unstubAllGlobals());

  it('signs exactly the fields the browser sends, and never sends the secret', () => {
    const { url, fields } = store.createUpload('acc/att/a.png');
    const { signature, api_key, ...signed } = fields;
    expect(url).toBe('https://api.cloudinary.com/v1_1/demo/raw/upload');
    expect(api_key).toBe('key1');
    expect(signed).toMatchObject({
      public_id: 'prod/acc/att/a.png',
      type: 'private',
      overwrite: 'false',
    });
    const text = Object.keys(signed)
      .sort()
      .map((name) => `${name}=${signed[name]!}`)
      .join('&');
    // Cloudinary's documented rule: SHA-1 of the sorted fields followed by the secret.
    expect(signature).toBe(createHash('sha1').update(`${text}secret1`).digest('hex'));
    expect(JSON.stringify(fields)).not.toContain('secret1');
  });

  it('gives links that expire', () => {
    const link = new URL(store.downloadUrl('acc/att/a.png', { ttlSeconds: 60, download: true }));
    expect(link.pathname).toBe('/v1_1/demo/raw/download');
    const seconds = Number(link.searchParams.get('expires_at')) - Date.now() / 1000;
    expect(seconds).toBeGreaterThan(50);
    expect(seconds).toBeLessThanOrEqual(60);
    expect(link.searchParams.get('type')).toBe('private');
    expect(link.searchParams.get('attachment')).toBe('true');
  });

  it('reads a file, stops at the size limit, and reports a missing one as null', async () => {
    const respond = (body: string, status = 200) =>
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status })));
    respond('hello');
    expect((await store.read('k', 5))?.toString()).toBe('hello');
    respond('hello!');
    await expect(store.read('k', 5)).rejects.toThrow(FileTooLargeError);
    respond('', 404);
    expect(await store.read('k', 5)).toBeNull();
    respond('', 500);
    await expect(store.read('k', 5)).rejects.toThrow(/500/);
  });
});
