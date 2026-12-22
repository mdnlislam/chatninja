import { z } from 'zod';

/**
 * The contact form's vocabulary. docs/04 § leads: `fields` is "{name, email, phone, ...}".
 *
 * Fixed rather than open, because the lead form is filled in by an UNAUTHENTICATED visitor:
 * an open map would let anyone write arbitrary keys into a customer's account, and the
 * Leads table and its CSV export would render whatever arrived. A closed list also gives
 * the export stable columns.
 */
export const LEAD_FIELDS = ['name', 'email', 'phone', 'company', 'message'] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];

/**
 * The submitted-fields schema.
 *
 * Written as an explicit `.partial()` object rather than
 * `z.record(z.enum(LEAD_FIELDS), …)`, because in Zod 4 a record keyed by an enum requires
 * EVERY member of that enum. The widget's form sends an email and, optionally, a name and a
 * message — so the record form rejected every real submission with "expected string,
 * received undefined" for the three fields the visitor left blank. Every lead was lost.
 *
 * At least one field must be present: a lead with nothing in it is not a lead.
 */
export const leadFieldsSchema = z
  .object(
    Object.fromEntries(
      LEAD_FIELDS.map((field) => [field, z.string().trim().min(1).max(2000)]),
    ) as Record<LeadField, z.ZodString>,
  )
  .partial()
  .refine((fields) => Object.keys(fields).length > 0, 'Enter at least one detail');
