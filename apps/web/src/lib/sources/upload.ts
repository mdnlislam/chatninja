/**
 * Scanner used by the upload route. Mirrors the worker's installStorage choice so a file
 * rejected at the door is the same scanner that would have rejected it at parse time.
 */
import { createAllowAllScanner, createClamAvScanner, type VirusScanner } from '@chatninja/core';
import { deploymentEnv, env } from '@chatninja/shared';

let installed: VirusScanner | undefined;

export function setUploadScanner(scanner: VirusScanner | undefined): void {
  installed = scanner;
}

export function resolveUploadScanner(): VirusScanner {
  if (installed) return installed;

  const { CLAMAV_HOST, CLAMAV_PORT } = env();
  if (CLAMAV_HOST !== '') {
    installed = createClamAvScanner({ host: CLAMAV_HOST, port: CLAMAV_PORT });
    return installed;
  }
  if (deploymentEnv(env()) === 'production') {
    throw new Error('CLAMAV_HOST is required in production (docs/05 § File parsing).');
  }
  installed = createAllowAllScanner();
  return installed;
}
