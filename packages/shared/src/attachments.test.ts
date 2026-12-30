import { describe, expect, it } from 'vitest';

import {
  allowedExtensions,
  attachmentSummary,
  fileTypeOf,
  formatBytes,
  refusalReason,
} from './attachments';

const policy = { extensions: allowedExtensions({ documents: false }), maxBytes: 1000, maxFiles: 5 };

describe('refusalReason', () => {
  it('accepts an allowed file, whatever the case of its extension', () => {
    expect(refusalReason('IMG_1.JPG', 10, policy)).toBeNull();
  });

  it.each(['run.exe', 'page.html', 'logo.svg', 'a.zip', 'noextension', 'x.constructor'])(
    'refuses %s',
    (name) => {
      expect(refusalReason(name, 10, policy)).toMatch(/cannot be sent/);
      expect(fileTypeOf(name)).toBeNull();
    },
  );

  it('offers documents only when they are allowed', () => {
    expect(refusalReason('a.pdf', 10, policy)).toMatch(/Allowed: JPG, PNG, WEBP/);
    const all = { ...policy, extensions: allowedExtensions({ documents: true }) };
    expect(refusalReason('a.pdf', 10, all)).toBeNull();
  });

  it('refuses empty and oversized files', () => {
    expect(refusalReason('a.png', 0, policy)).toMatch(/empty/);
    expect(refusalReason('a.png', 1001, policy)).toMatch(/too large/);
  });
});

describe('text for files', () => {
  it('summarises a message that has no words', () => {
    const photo = { name: 'a.png', mime: 'image/png' };
    const pdf = { name: 'bill.pdf', mime: 'application/pdf' };
    expect(attachmentSummary([])).toBe('');
    expect(attachmentSummary([photo])).toBe('Sent a photo');
    expect(attachmentSummary([photo, photo])).toBe('Sent 2 photos');
    expect(attachmentSummary([pdf])).toBe('Sent a file: bill.pdf');
    expect(attachmentSummary([photo, pdf])).toBe('Sent 2 files: a.png, bill.pdf');
  });

  it('formats sizes', () => {
    expect([500, 2048, 10 * 1024 * 1024, 1.5 * 1024 * 1024].map(formatBytes)).toEqual([
      '500 B',
      '2 KB',
      '10 MB',
      '1.5 MB',
    ]);
  });
});
