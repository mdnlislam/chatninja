/**
 * Cloudinary. Every file, images included, is a `raw` `private` asset: stored byte for byte,
 * with no public address. The only way to read one is a signed link that expires.
 */
import { v2 as cloudinary } from 'cloudinary';

import { FileTooLargeError, type FileStore } from './types';

export interface CloudinaryOptions {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  /** Optional folder inside the account. */
  folder: string;
}

const ASSET = { resource_type: 'raw', type: 'private' } as const;
const READ_LINK_SECONDS = 300;

export function createCloudinaryStore(options: CloudinaryOptions): FileStore {
  const credentials = {
    cloud_name: options.cloudName,
    api_key: options.apiKey,
    api_secret: options.apiSecret,
    secure: true,
  };
  const folder = options.folder.replace(/^\/+|\/+$/g, '');
  const publicId = (key: string): string => (folder === '' ? key : `${folder}/${key}`);

  const downloadUrl: FileStore['downloadUrl'] = (key, { ttlSeconds, download }) =>
    cloudinary.utils.private_download_url(publicId(key), '', {
      ...credentials,
      ...ASSET,
      expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
      ...(download ? { attachment: true } : {}),
    });

  return {
    createUpload(key) {
      const signed = {
        // A second upload to the same key must not replace a file that was already checked.
        overwrite: 'false',
        public_id: publicId(key),
        timestamp: String(Math.floor(Date.now() / 1000)),
        type: ASSET.type,
      };
      return {
        url: `https://api.cloudinary.com/v1_1/${options.cloudName}/${ASSET.resource_type}/upload`,
        fields: {
          ...signed,
          api_key: options.apiKey,
          signature: cloudinary.utils.api_sign_request(signed, options.apiSecret),
        },
      };
    },

    async read(key, maxBytes) {
      const response = await fetch(
        downloadUrl(key, { ttlSeconds: READ_LINK_SECONDS, download: false }),
      );
      if (response.status === 404) return null;
      if (!response.ok || !response.body) {
        throw new Error(`Cloudinary answered HTTP ${String(response.status)} for a stored file`);
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new FileTooLargeError();
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    },

    downloadUrl,

    async remove(key) {
      const answer = (await cloudinary.uploader.destroy(publicId(key), {
        ...credentials,
        ...ASSET,
      })) as { result?: string };
      if (answer.result !== 'ok' && answer.result !== 'not found') {
        throw new Error(`Cloudinary could not delete a file: ${String(answer.result)}`);
      }
    },
  };
}
