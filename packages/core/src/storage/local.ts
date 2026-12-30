/**
 * Files on this machine's disk, so development and the tests need no storage account. The
 * browser side is /api/v1/chat/files, which plays the part of Cloudinary. Production refuses
 * to start with this provider (packages/shared/src/env.ts).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { env } from '@chatninja/shared';

import { FileTooLargeError, type FileStore } from './types';

const UPLOAD_SECONDS = 3600;
const pathOf = (key: string): string => join(tmpdir(), 'chatninja-files', key);
const errorCode = (error: unknown): unknown => (error as { code?: unknown }).code;

export type LocalAction = 'upload' | 'download';

function sign(action: LocalAction, key: string, expires: string): string {
  return createHmac('sha256', env().IP_HASH_SALT_SECRET)
    .update(`local-file:${action}:${expires}:${key}`)
    .digest('hex');
}

function permission(action: LocalAction, key: string, ttlSeconds: number) {
  const expires = String(Math.floor(Date.now() / 1000) + ttlSeconds);
  return { key, expires, signature: sign(action, key, expires) };
}

/** True only for a key this server signed, which is also what keeps `..` out of the path. */
export function localPermissionValid(
  action: LocalAction,
  given: { key: string; expires: string; signature: string },
): boolean {
  const expected = Buffer.from(sign(action, given.key, given.expires));
  const actual = Buffer.from(given.signature);
  return (
    actual.length === expected.length &&
    timingSafeEqual(actual, expected) &&
    Number(given.expires) * 1000 > Date.now()
  );
}

/** Keeps the first upload to a key, as the Cloudinary store does. */
export async function saveLocalFile(key: string, bytes: Uint8Array): Promise<void> {
  await mkdir(dirname(pathOf(key)), { recursive: true });
  await writeFile(pathOf(key), bytes, { flag: 'wx' }).catch((error: unknown) => {
    if (errorCode(error) !== 'EEXIST') throw error;
  });
}

export function createLocalStore(): FileStore {
  const url = `${env().API_URL}/api/v1/chat/files`;
  return {
    createUpload: (key) => ({ url, fields: permission('upload', key, UPLOAD_SECONDS) }),

    async read(key, maxBytes) {
      const bytes = await readFile(pathOf(key)).catch((error: unknown) => {
        if (errorCode(error) === 'ENOENT') return null;
        throw error;
      });
      if (bytes && bytes.byteLength > maxBytes) throw new FileTooLargeError();
      return bytes;
    },

    downloadUrl(key, { ttlSeconds, download }) {
      const query = new URLSearchParams(permission('download', key, ttlSeconds));
      if (download) query.set('download', '1');
      return `${url}?${query.toString()}`;
    },

    remove: (key) => rm(dirname(pathOf(key)), { recursive: true, force: true }),
  };
}
