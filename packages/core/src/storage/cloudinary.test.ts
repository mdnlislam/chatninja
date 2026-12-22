import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCloudinaryFileStore, type CloudinaryClient } from './cloudinary';

const options = { cloudName: 'demo', apiKey: 'k', apiSecret: 's' };

function fakeClient(): CloudinaryClient & {
  uploads: Array<{ options: Record<string, unknown>; body: Buffer }>;
  deleted: string[];
} {
  const uploads: Array<{ options: Record<string, unknown>; body: Buffer }> = [];
  const deleted: string[] = [];
  return {
    uploads,
    deleted,
    uploadStream: (opts, body) => {
      uploads.push({ options: opts, body });
      return Promise.resolve({ public_id: String(opts.public_id) });
    },
    signedUrl: (id) => `https://res.cloudinary.test/signed/${id}`,
    deleteByPrefix: (prefix) => {
      deleted.push(prefix);
      return Promise.resolve();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('createCloudinaryFileStore', () => {
  it('uploads as a private raw asset keyed by the shared object key', async () => {
    const client = fakeClient();
    await createCloudinaryFileStore(options, client).put(
      'acc/src/a.pdf',
      Buffer.from('x'),
      'application/pdf',
    );
    expect(client.uploads[0]?.options).toMatchObject({
      public_id: 'acc/src/a.pdf',
      resource_type: 'raw',
      type: 'authenticated',
      overwrite: true,
    });
  });

  it('prefixes the optional folder on put and deletePrefix', async () => {
    const client = fakeClient();
    const store = createCloudinaryFileStore({ ...options, folder: '/prod/' }, client);
    await store.put('acc/src/a.txt', Buffer.from('x'), 'text/plain');
    await store.deletePrefix('acc/src/');
    expect(client.uploads[0]?.options.public_id).toBe('prod/acc/src/a.txt');
    expect(client.deleted).toEqual(['prod/acc/src/']);
  });

  it('downloads through a signed URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('hello'));
    vi.stubGlobal('fetch', fetchMock);
    const bytes = await createCloudinaryFileStore(options, fakeClient()).get('acc/src/a.txt');
    expect(bytes.toString()).toBe('hello');
    expect(fetchMock).toHaveBeenCalledWith('https://res.cloudinary.test/signed/acc/src/a.txt');
  });

  it('fails loudly on a non-2xx download', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('no', { status: 404 })));
    await expect(createCloudinaryFileStore(options, fakeClient()).get('missing')).rejects.toThrow(
      /404/,
    );
  });
});
