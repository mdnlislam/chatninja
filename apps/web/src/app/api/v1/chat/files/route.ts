/**
 * GET · POST /api/v1/chat/files — stands in for Cloudinary when STORAGE_PROVIDER=local, so
 * development and the tests exercise the same browser upload. Answers 404 with any other
 * provider, and production refuses to start with `local`.
 *
 * Every request must carry a signature this server issued for that exact file and action.
 */
import { fileStore, localPermissionValid, saveLocalFile } from '@chatninja/core';
import {
  env,
  fileTypeOf,
  ForbiddenError,
  isImage,
  MAX_ATTACHMENT_BYTES,
  NotFoundError,
  ValidationError,
} from '@chatninja/shared';

import { corsPreflight } from '@/lib/api/handler';
import { problemResponse } from '@/lib/api/problem';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORS = { 'access-control-allow-origin': '*' };

export const OPTIONS = corsPreflight();

function assertAllowed(
  action: 'upload' | 'download',
  read: (name: string) => FormDataEntryValue | null,
): string {
  if (env().STORAGE_PROVIDER !== 'local') throw new NotFoundError();
  const text = (name: string): string => {
    const value = read(name);
    return typeof value === 'string' ? value : '';
  };
  const key = text('key');
  const given = { key, expires: text('expires'), signature: text('signature') };
  if (!localPermissionValid(action, given)) throw new ForbiddenError('This link has expired');
  return key;
}

async function answer(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    const response = problemResponse(error, '/api/v1/chat/files');
    response.headers.set('access-control-allow-origin', '*');
    return response;
  }
}

export function POST(request: Request): Promise<Response> {
  return answer(async () => {
    if (env().STORAGE_PROVIDER !== 'local') throw new NotFoundError();
    const form = await request.formData().catch(() => {
      throw new ValidationError('Expected a form');
    });
    const key = assertAllowed('upload', (name) => form.get(name));
    const file = form.get('file');
    if (!(file instanceof File) || file.size > MAX_ATTACHMENT_BYTES) {
      throw new ValidationError('Expected one file within the size limit');
    }
    await saveLocalFile(key, new Uint8Array(await file.arrayBuffer()));
    return new Response(null, { status: 204, headers: CORS });
  });
}

export function GET(request: Request): Promise<Response> {
  return answer(async () => {
    const query = new URL(request.url).searchParams;
    const key = assertAllowed('download', (name) => query.get(name));
    const bytes = await fileStore()?.read(key, MAX_ATTACHMENT_BYTES);
    if (!bytes) throw new NotFoundError();
    const mime = fileTypeOf(key)?.mime ?? 'application/octet-stream';
    const inline = isImage({ mime }) && !query.has('download');
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...CORS,
        'content-type': mime,
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${key.split('/').pop() ?? 'file'}"`,
        'cache-control': 'private, no-store',
      },
    });
  });
}
