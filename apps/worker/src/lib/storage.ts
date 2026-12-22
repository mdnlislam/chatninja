/**
 * Installs the configured file store (Cloudinary, R2 or S3) and the ClamAV scanner into the parse-stage seams.
 *
 * The seams themselves live next to the parse processor so unit tests can inject fakes
 * without booting S3. This module is what worker start-up (and the I1–I7 harness) call.
 */
import { createAllowAllScanner, createClamAvScanner, createFileStore } from '@chatninja/core';
import { deploymentEnv, env } from '@chatninja/shared';

import { setFileStore, setVirusScanner } from '../processors/parse/storage';

export function installStorage(): void {
  setFileStore(createFileStore());

  const { CLAMAV_HOST, CLAMAV_PORT } = env();
  if (CLAMAV_HOST !== '') {
    setVirusScanner(createClamAvScanner({ host: CLAMAV_HOST, port: CLAMAV_PORT }));
    return;
  }

  if (deploymentEnv(env()) === 'production') {
    throw new Error(
      'CLAMAV_HOST is required in production (docs/05 § File parsing). Refusing to parse unscanned files.',
    );
  }

  setVirusScanner(createAllowAllScanner());
}
