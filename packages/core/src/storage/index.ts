/**
 * Files sent in chat: where they are kept, and whether they may be opened.
 */
import { deploymentEnv, env } from '@chatninja/shared';

import { createClamAvScanner, type VirusScanner } from './clamav';
import { createCloudinaryStore } from './cloudinary';
import { createLocalStore } from './local';
import type { FileStore } from './types';

export { createClamAvScanner, parseClamAvReply, type VirusScanner } from './clamav';
export { attachmentKey, safeFilename } from './keys';
export { localPermissionValid, saveLocalFile } from './local';
export { contentMatches } from './sniff';
export { FileTooLargeError, type FileStore } from './types';

/** The configured store, or null when this deployment has none and files are switched off. */
export function fileStore(): FileStore | null {
  const config = env();
  if (config.STORAGE_PROVIDER === 'local') return createLocalStore();
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = config;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) return null;
  return createCloudinaryStore({
    cloudName: CLOUDINARY_CLOUD_NAME,
    apiKey: CLOUDINARY_API_KEY,
    apiSecret: CLOUDINARY_API_SECRET,
    folder: config.CLOUDINARY_FOLDER,
  });
}

export function virusScanner(): VirusScanner | null {
  const { CLAMAV_HOST, CLAMAV_PORT } = env();
  return CLAMAV_HOST === '' ? null : createClamAvScanner({ host: CLAMAV_HOST, port: CLAMAV_PORT });
}

/** Documents can carry malware, so outside development they need the scanner (docs/16). */
export function documentsAllowed(): boolean {
  return env().CLAMAV_HOST !== '' || ['development', 'test'].includes(deploymentEnv(env()));
}
