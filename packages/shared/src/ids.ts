/**
 * External id codec. CLAUDE.md: "IDs are Mongo ObjectIds internally, exposed with
 * prefixes (`bot_`, `conv_`, `msg_`, `lead_`) via a codec in `packages/shared`."
 *
 * An ObjectId is exactly 12 bytes, so `<prefix>_<base64url(12 bytes)>` is a
 * lossless, dependency-free encoding — no database lookup to decode.
 *
 * The prefix is not a secret and this is not encryption. Resistance to id
 * enumeration comes from the tenancy filter answering 404 for another account's
 * id (docs/16 § Abuse controls), which the S2 suite asserts on every route.
 */
export const ID_PREFIXES = {
  account: 'acc',
  user: 'usr',
  membership: 'mem',
  bot: 'bot',
  source: 'src',
  document: 'doc',
  conversation: 'conv',
  message: 'msg',
  lead: 'lead',
  providerKey: 'key',
  tool: 'tool',
  channel: 'chn',
  session: 'sess',
  dataKey: 'dek',
} as const;

export type IdKind = keyof typeof ID_PREFIXES;
export type Prefix = (typeof ID_PREFIXES)[IdKind];

const OBJECT_ID_BYTES = 12;
const HEX_24 = /^[0-9a-f]{24}$/i;

export class IdCodecError extends Error {}

function toBase64Url(bytes: Buffer): string {
  return bytes.toString('base64url');
}

/** Accepts a 24-char hex ObjectId string or anything with a `toHexString()`. */
function hexOf(id: unknown): string {
  if (typeof id === 'string') {
    if (!HEX_24.test(id)) throw new IdCodecError(`Not a 24-character hex ObjectId: ${id}`);
    return id.toLowerCase();
  }
  if (id && typeof (id as { toHexString?: () => string }).toHexString === 'function') {
    return (id as { toHexString: () => string }).toHexString().toLowerCase();
  }
  throw new IdCodecError('Expected an ObjectId or a 24-character hex string');
}

export function encodeId(kind: IdKind, id: unknown): string {
  return `${ID_PREFIXES[kind]}_${toBase64Url(Buffer.from(hexOf(id), 'hex'))}`;
}

/** Returns the internal 24-char hex string. Throws if the prefix does not match `kind`. */
export function decodeId(kind: IdKind, external: string): string {
  const expected = `${ID_PREFIXES[kind]}_`;
  if (!external.startsWith(expected)) {
    throw new IdCodecError(`Expected an id beginning with "${expected}", received "${external}"`);
  }
  const bytes = Buffer.from(external.slice(expected.length), 'base64url');
  if (bytes.length !== OBJECT_ID_BYTES) {
    throw new IdCodecError(`Malformed id: expected ${OBJECT_ID_BYTES} bytes, got ${bytes.length}`);
  }
  return bytes.toString('hex');
}

/** True when `external` is a well-formed id of `kind`. Never throws. */
export function isId(kind: IdKind, external: string): boolean {
  try {
    decodeId(kind, external);
    return true;
  } catch {
    return false;
  }
}
