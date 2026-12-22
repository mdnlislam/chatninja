/**
 * Cloudinary backend for the FileStore adapter. Uploaded source files (pdf, docx, csv …)
 * are stored as `raw` assets with `type: authenticated`, so nothing is reachable without
 * a signed URL. The object key is the public id, so the key layout in keys.ts is shared
 * with the S3/R2 backends and switching provider never changes a stored `fileKey`.
 */
import { v2 as cloudinaryV2 } from 'cloudinary';

import type { FileStore } from './s3';

export interface CloudinaryOptions {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  /** Optional folder prefix inside the account. */
  folder?: string | undefined;
}

/** The slice of the Cloudinary SDK the store uses, so tests can inject a fake. */
export interface CloudinaryClient {
  uploadStream(options: Record<string, unknown>, body: Buffer): Promise<{ public_id: string }>;
  signedUrl(publicId: string): string;
  deleteByPrefix(prefix: string): Promise<void>;
}

const ASSET = { resource_type: 'raw', type: 'authenticated' } as const;

export function createCloudinaryClient(options: CloudinaryOptions): CloudinaryClient {
  const config = {
    cloud_name: options.cloudName,
    api_key: options.apiKey,
    api_secret: options.apiSecret,
    secure: true,
  };
  return {
    uploadStream(uploadOptions, body) {
      return new Promise((resolve, reject) => {
        const stream = cloudinaryV2.uploader.upload_stream(
          { ...config, ...uploadOptions },
          (error, result) => {
            if (error || !result) {
              reject(
                error instanceof Error
                  ? error
                  : new Error(error?.message ?? 'Cloudinary returned no result'),
              );
            } else resolve(result);
          },
        );
        stream.end(body);
      });
    },
    signedUrl(publicId) {
      return cloudinaryV2.url(publicId, { ...config, ...ASSET, sign_url: true });
    },
    async deleteByPrefix(prefix) {
      let cursor: string | undefined;
      do {
        const result = (await cloudinaryV2.api.delete_resources_by_prefix(prefix, {
          ...config,
          ...ASSET,
          ...(cursor === undefined ? {} : { next_cursor: cursor }),
        })) as { next_cursor?: string };
        cursor = result.next_cursor;
      } while (cursor !== undefined);
    },
  };
}

export function createCloudinaryFileStore(
  options: CloudinaryOptions,
  client: CloudinaryClient = createCloudinaryClient(options),
): FileStore {
  const folder = options.folder?.replace(/^\/+|\/+$/g, '') ?? '';
  const withFolder = (key: string): string => (folder === '' ? key : `${folder}/${key}`);

  return {
    async get(fileKey) {
      const response = await fetch(client.signedUrl(withFolder(fileKey)));
      if (!response.ok) {
        throw new Error(`Cloudinary object ${fileKey} returned HTTP ${response.status}`);
      }
      return Buffer.from(await response.arrayBuffer());
    },

    async put(fileKey, body) {
      await client.uploadStream(
        {
          ...ASSET,
          public_id: withFolder(fileKey),
          // Keys already carry the filename and extension; do not let Cloudinary rename.
          use_filename: false,
          unique_filename: false,
          overwrite: true,
        },
        body,
      );
    },

    async deletePrefix(prefix) {
      await client.deleteByPrefix(withFolder(prefix));
    },
  };
}
