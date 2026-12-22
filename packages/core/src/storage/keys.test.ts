import { describe, expect, it } from 'vitest';

import { fileObjectKey, safeFilename, sourcePrefix } from './keys';

describe('safeFilename', () => {
  it('drops path separators so a name cannot escape its prefix', () => {
    expect(safeFilename('../../etc/passwd')).toBe('passwd');
    expect(safeFilename('a/b\\c.txt')).toBe('c.txt');
  });

  it('keeps an ordinary document name', () => {
    expect(safeFilename('Refund policy.pdf')).toBe('Refund_policy.pdf');
  });
});

describe('fileObjectKey', () => {
  it('matches docs/05 § File parsing: {accountId}/{sourceId}/{filename}', () => {
    expect(fileObjectKey('acc1', 'src1', 'handbook.pdf')).toBe('acc1/src1/handbook.pdf');
    expect(sourcePrefix('acc1', 'src1')).toBe('acc1/src1/');
  });
});
