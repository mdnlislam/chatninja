/**
 * Files in the panel: the ones waiting in the composer, and the ones in the conversation.
 */
import { formatBytes, isImage } from '@chatninja/shared/attachments';
import type { QueuedUpload } from '@chatninja/shared/attachments/browser';
import type { JSX } from 'preact';

import type { SentAttachment } from './api';

export function UploadTray(props: {
  items: QueuedUpload[];
  onRetry: (key: string) => void;
  onRemove: (key: string) => void;
}): JSX.Element | null {
  if (props.items.length === 0) return null;
  return (
    <ul class="cn-tray" aria-label="Files to send">
      {props.items.map((item) => (
        <li class="cn-tray-item" key={item.key}>
          {item.previewUrl === null ? (
            <span class="cn-tray-thumb" aria-hidden="true">
              📄
            </span>
          ) : (
            <img class="cn-tray-thumb" src={item.previewUrl} alt="" />
          )}
          <div class="cn-tray-text">
            <span class="cn-file-name">{item.name}</span>
            {item.status === 'uploading' && (
              <progress value={item.progress} max={1} aria-label={`Uploading ${item.name}`} />
            )}
            {item.status === 'failed' && (
              <span class="cn-tray-error" role="alert">
                {item.error}
              </span>
            )}
          </div>
          {item.status === 'failed' && item.retryable && (
            <button type="button" class="cn-retry" onClick={() => props.onRetry(item.key)}>
              Retry
            </button>
          )}
          <button
            type="button"
            class="cn-icon-button"
            aria-label={`Remove ${item.name}`}
            onClick={() => props.onRemove(item.key)}
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SentFiles(props: { files: SentAttachment[] }): JSX.Element {
  return (
    <>
      {props.files.map((file) => {
        const link = { href: file.url ?? undefined, target: '_blank', rel: 'noopener noreferrer' };
        return isImage(file) && file.url !== null ? (
          <a class="cn-photo" key={file.id} {...link}>
            <img src={file.url} alt={file.name} loading="lazy" />
          </a>
        ) : (
          <a class="cn-file" key={file.id} {...link}>
            <span aria-hidden="true">📄</span>
            <span class="cn-file-name">{file.name}</span>
            <span class="cn-file-size">{formatBytes(file.size)}</span>
          </a>
        );
      })}
    </>
  );
}
