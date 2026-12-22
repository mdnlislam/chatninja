import { describe, expect, it } from 'vitest';

import { leadFieldsSchema } from './fields';

describe('leadFieldsSchema', () => {
  /**
   * The regression. This was `z.record(z.enum(LEAD_FIELDS), …)`, and in Zod 4 a record keyed
   * by an enum requires EVERY member of that enum — so the widget's form, which sends an
   * email and at most a name and a message, was rejected with "expected string, received
   * undefined" for the three fields the visitor left blank. Every lead was lost.
   */
  it('accepts exactly what the widget sends', () => {
    for (const fields of [
      { email: 'ada@example.com' },
      { email: 'ada@example.com', name: 'Ada' },
      { email: 'ada@example.com', name: 'Ada', message: 'Order #4821 never arrived.' },
    ]) {
      expect(leadFieldsSchema.safeParse(fields).success).toBe(true);
    }
  });

  it('accepts every field at once', () => {
    const result = leadFieldsSchema.safeParse({
      name: 'Ada',
      email: 'ada@example.com',
      phone: '+1 555 0100',
      company: 'Northwind',
      message: 'Hello',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an empty submission', () => {
    expect(leadFieldsSchema.safeParse({}).success).toBe(false);
  });

  /** The field list is closed: an unauthenticated visitor cannot invent a column. */
  it('drops a field that is not in the vocabulary', () => {
    const result = leadFieldsSchema.safeParse({ email: 'a@b.com', isAdmin: 'yes' });
    expect(result.success).toBe(true);
    expect(result.success && 'isAdmin' in result.data).toBe(false);
  });

  it('rejects a blank value and one over the cap', () => {
    expect(leadFieldsSchema.safeParse({ email: '   ' }).success).toBe(false);
    expect(leadFieldsSchema.safeParse({ message: 'x'.repeat(2001) }).success).toBe(false);
  });
});
