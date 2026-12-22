/**
 * Picks the FileStore backend from STORAGE_PROVIDER. This is the only place that knows
 * which backends exist; callers depend on the FileStore interface alone.
 */
import { env } from '@chatninja/shared';

import { createCloudinaryFileStore } from './cloudinary';
import { createS3FileStore, type FileStore } from './s3';

export function createFileStore(): FileStore {
  const config = env();
  switch (config.STORAGE_PROVIDER) {
    case 'cloudinary': {
      const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = config;
      if (
        CLOUDINARY_CLOUD_NAME === '' ||
        CLOUDINARY_API_KEY === '' ||
        CLOUDINARY_API_SECRET === ''
      ) {
        throw new Error(
          'STORAGE_PROVIDER=cloudinary needs CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.',
        );
      }
      return createCloudinaryFileStore({
        cloudName: CLOUDINARY_CLOUD_NAME,
        apiKey: CLOUDINARY_API_KEY,
        apiSecret: CLOUDINARY_API_SECRET,
        folder: config.CLOUDINARY_FOLDER,
      });
    }
    // R2 speaks the S3 API; only the endpoint and region differ, and both are env.
    case 'r2':
    case 's3':
      return createS3FileStore();
  }
}
