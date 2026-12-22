import { describe, expect, it } from 'vitest';

import { parseServerEnv } from './env';

const base: NodeJS.ProcessEnv = {
  APP_URL: 'http://localhost:3000',
  API_URL: 'http://localhost:3000',
  CDN_URL: 'http://localhost:3000',
  HOSTED_BOTS_URL: 'http://localhost:3000',
  NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  NEXT_PUBLIC_CDN_URL: 'http://localhost:3000',
  MONGODB_URI: 'mongodb://localhost',
  MONGODB_DB: 'cn',
  REDIS_URL: 'redis://localhost',
  QDRANT_URL: 'http://localhost:6333',
  MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
  IP_HASH_SALT_SECRET: 'x',
  EMAIL_FROM: 'a@b.co',
};

describe('storage env', () => {
  it('defaults to cloudinary and boots without credentials outside production', () => {
    expect(parseServerEnv(base).STORAGE_PROVIDER).toBe('cloudinary');
  });

  it('requires S3 credentials for r2 and s3', () => {
    expect(() => parseServerEnv({ ...base, STORAGE_PROVIDER: 'r2' })).toThrow(/S3_ENDPOINT/);
    expect(
      parseServerEnv({
        ...base,
        STORAGE_PROVIDER: 'r2',
        S3_ENDPOINT: 'https://x.r2.cloudflarestorage.com',
        S3_ACCESS_KEY_ID: 'a',
        S3_SECRET_ACCESS_KEY: 'b',
      }).STORAGE_PROVIDER,
    ).toBe('r2');
  });
});
