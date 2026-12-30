'use client';

/**
 * Files in the inbox: the ones waiting in the reply box, and the ones in the conversation.
 */
import { formatBytes, isImage, type AttachmentInfo } from '@chatninja/shared/attachments';
import type { QueuedUpload } from '@chatninja/shared/attachments/browser';

import { Button } from '@/components/ui';

export function UploadTray({
  items,
  onRetry,
  onRemove,
}: {
  items: QueuedUpload[];
  onRetry: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul aria-label="Files to send" className="flex max-h-48 flex-col gap-2 overflow-y-auto">
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-2">
          {item.previewUrl === null ? (
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-control)]"
              style={{ background: 'var(--cn-bg-subtle)' }}
            >
              📄
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a blob: URL of a local file
            <img
              src={item.previewUrl}
              alt=""
              className="size-10 shrink-0 rounded-[var(--radius-control)] object-cover"
            />
          )}
          <div className="flex min-w-0 flex-1 flex-col gap-1 text-2xs">
            <span className="truncate">{item.name}</span>
            {item.status === 'uploading' && (
              <progress
                value={item.progress}
                max={1}
                aria-label={`Uploading ${item.name}`}
                className="h-1 w-full accent-[var(--cn-accent)]"
              />
            )}
            {item.status === 'failed' && (
              <span role="alert" style={{ color: 'var(--cn-danger-text)' }}>
                {item.error}
              </span>
            )}
          </div>
          {item.status === 'failed' && item.retryable && (
            <Button onClick={() => onRetry(item.key)}>Retry</Button>
          )}
          <Button
            variant="ghost"
            aria-label={`Remove ${item.name}`}
            onClick={() => onRemove(item.key)}
          >
            ✕
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** `hrefFor` gives the address of a stored file, or its local picture while it is being sent. */
export function SentFiles<T extends AttachmentInfo>({
  files,
  hrefFor,
}: {
  files: readonly T[];
  hrefFor: (file: T, download: boolean) => string | undefined;
}) {
  return files.map((file) => (
    <div key={file.id} className="flex max-w-[85%] flex-col gap-1">
      {isImage(file) && hrefFor(file, false) !== undefined && (
        <a href={hrefFor(file, false)} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- private, behind a redirect
              that needs the session, so the image optimizer cannot fetch it */}
          <img
            src={hrefFor(file, false)}
            alt={file.name}
            loading="lazy"
            className="max-h-72 min-h-10 rounded-[var(--radius-card)] border"
            style={{ borderColor: 'var(--cn-border)' }}
          />
        </a>
      )}
      <a
        href={hrefFor(file, true)}
        className="flex min-h-9 items-center gap-2 text-xs underline-offset-2 hover:underline"
      >
        <span className="min-w-0 truncate">{file.name}</span>
        <span className="shrink-0" style={{ color: 'var(--cn-fg-muted)' }} data-numeric>
          {formatBytes(file.size)}
        </span>
        <span className="shrink-0 underline">Download</span>
      </a>
    </div>
  ));
}
