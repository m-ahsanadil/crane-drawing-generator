import { z } from "zod";
import { craneParamsSchema } from "./domain/crane.ts";

/**
 * Request schemas shared by the HTTP routes (routes/designs.ts) and the browser
 * demo (web/src/demoApi.ts), so both accept and reject exactly the same input
 * with the same messages. No Node-only or Fastify imports here.
 */

/**
 * Hangul fillers and the braille blank are classed as letters/symbols but draw nothing.
 * Written as escapes on purpose: raw invisible characters in source cannot be reviewed.
 */
const BLANK_LOOKING = /[\u115F\u1160\u3164\uFFA0\u2800]/gu;
const hasVisibleCharacter = (s: string) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(s.replace(BLANK_LOOKING, ""));

export const nameSchema = z
  .string({ error: (iss) => (iss.input == null ? "Name is required" : "Name must be text") })
  .trim()
  .min(1, { error: "Name is required" })
  .max(100, { error: "Name must be at most 100 characters" })
  // Cc: control characters break SQLite length() and XML. Lone surrogates get silently replaced on storage.
  // Cf/Zl/Zp/noncharacters: invisible or direction-changing characters allow look-alike names
  // (a bidi override shows "exe.gnp" as "png.exe"). Trade-off: emoji joined with ZWJ are refused too.
  .refine((s) => s.isWellFormed() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Noncharacter_Code_Point}]/u.test(s), {
    error: "Name contains control, invisible or invalid Unicode characters",
  })
  // A name made only of combining marks, fillers or blanks looks empty, so it counts as missing.
  .refine(hasVisibleCharacter, { error: "Name is required" });

export const createBody = z.strictObject({ name: nameSchema, params: craneParamsSchema });
export const updateBody = z.strictObject({
  name: nameSchema,
  params: craneParamsSchema,
  version: z
    .int({ error: (iss) => (iss.input == null ? "Version is required" : "Version must be a whole number") })
    .min(1, { error: "Version must be at least 1" }),
});
export const previewBody = z.strictObject({ params: craneParamsSchema });

// Path and query values arrive as strings. 15 digits keeps ids inside Number.MAX_SAFE_INTEGER.
export const idParams = z.object({
  id: z.string().regex(/^[1-9][0-9]{0,14}$/, { error: "Design id must be a positive whole number" }).transform(Number),
});
