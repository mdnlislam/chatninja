const MAX_FILENAME = 120;

/** Strips path separators and unusual characters, so a filename cannot escape its prefix. */
export function safeFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const clean = (part: string): string => part.replace(/[^A-Za-z0-9_-]+/g, '_');
  const stem = clean(dot === -1 ? base : base.slice(0, dot)).slice(0, MAX_FILENAME);
  const extension = dot === -1 ? '' : clean(base.slice(dot + 1)).slice(0, 10);
  return `${stem || 'file'}${extension === '' ? '' : `.${extension}`}`;
}

/** The attachment id makes the key unguessable and unique; the name is for downloads. */
export function attachmentKey(accountId: string, attachmentId: string, filename: string): string {
  return `${accountId}/${attachmentId}/${safeFilename(filename)}`;
}
