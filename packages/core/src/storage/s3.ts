/**
 * MinIO / S3 access for uploaded source files. docs/05 § File parsing.
 *
 * The worker reads bytes at parse time; the upload route writes them; purge deletes the
 * prefix when a source goes. One client, three verbs, no other package talks to S3.
 */
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { env } from '@chatninja/shared';

export interface FileStore {
  get(fileKey: string): Promise<Buffer>;
  put(fileKey: string, body: Buffer, contentType: string): Promise<void>;
  deletePrefix(prefix: string): Promise<void>;
}

let client: S3Client | undefined;

export function s3(): S3Client {
  if (!client) {
    const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_FORCE_PATH_STYLE } =
      env();
    client = new S3Client({
      region: S3_REGION,
      endpoint: S3_ENDPOINT,
      credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
      forcePathStyle: S3_FORCE_PATH_STYLE,
    });
  }
  return client;
}

/** Test hook: drop the memoized client after env changes. */
export function resetS3(): void {
  client = undefined;
}

export function createS3FileStore(bucket: string = env().S3_BUCKET_FILES): FileStore {
  return {
    async get(fileKey) {
      const response = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: fileKey }));
      const bytes = await response.Body?.transformToByteArray();
      if (!bytes) {
        throw new Error(`S3 object ${fileKey} has no body`);
      }
      return Buffer.from(bytes);
    },

    async put(fileKey, body, contentType) {
      await s3().send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: fileKey,
          Body: body,
          ContentType: contentType,
        }),
      );
    },

    async deletePrefix(prefix) {
      let token: string | undefined;
      do {
        const listed = await s3().send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ...(token === undefined ? {} : { ContinuationToken: token }),
          }),
        );
        const objects = (listed.Contents ?? [])
          .map((object) => object.Key)
          .filter((key): key is string => typeof key === 'string' && key.length > 0)
          .map((Key) => ({ Key }));
        if (objects.length > 0) {
          await s3().send(
            new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects } }),
          );
        }
        token = listed.IsTruncated === true ? listed.NextContinuationToken : undefined;
      } while (token !== undefined);
    },
  };
}
