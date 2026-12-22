/**
 * The reusable encrypted-field sub-schema.
 *
 * `select: false` on the parent path is the strongest single S1 control we have
 * (docs/16 § Secrets): the ciphertext is not loaded unless a caller explicitly asks
 * for it with `.select('+encryptedSecret')`, so an accidental
 * `Response.json(providerKey)` physically cannot leak — the bytes were never fetched.
 *
 * models.meta.test.ts asserts that every path using this sub-schema also carries
 * `select: false`, so the control cannot be dropped by a later edit.
 */
import { Schema } from 'mongoose';

export interface EncryptedValue {
  /** base64, 12 bytes */
  iv: string;
  /** base64 */
  ct: string;
  /** base64, 16 bytes */
  tag: string;
  /** Which account DEK wrapped this value; see the dataKeys collection. */
  dekId: string;
}

/** `_id: false` — this is a value object, not a document. */
export const encryptedValueSchema = new Schema<EncryptedValue>(
  {
    iv: { type: String, required: true },
    ct: { type: String, required: true },
    tag: { type: String, required: true },
    dekId: { type: String, required: true },
  },
  { _id: false, tenancy: false },
);

/** Spread into a schema definition to declare a non-selectable encrypted path. */
export function encryptedPath() {
  return { type: encryptedValueSchema, required: true, select: false } as const;
}

/**
 * As `encryptedPath`, for a secret the customer may simply not have set yet — a bot's
 * Slack webhook, an account's identity secret. `required: true` would make every other
 * write to the document fail validation until the optional secret exists.
 */
export function optionalEncryptedPath() {
  return { type: encryptedValueSchema, required: false, default: null, select: false } as const;
}
