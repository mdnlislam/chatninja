/** Zod schemas for the auth routes. CLAUDE.md: Zod for all input validation. */
import { z } from 'zod';

export const emailSchema = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase().trim());

export const signupSchema = z.object({
  email: emailSchema,
  accountName: z.string().trim().min(2).max(120),
  // Optional: an account may be magic-link only.
  password: z.string().min(12).max(200).optional(),
  name: z.string().trim().max(120).optional(),
});

export const magicLinkSchema = z.object({ email: emailSchema });

export const verifySchema = z.object({ token: z.string().min(20).max(200) });

export const passwordLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(200),
});

export const setPasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200).optional(),
  newPassword: z.string().min(12).max(200),
});

export const switchAccountSchema = z.object({ accountId: z.string().length(24) });
