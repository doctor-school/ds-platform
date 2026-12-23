import type { z } from "zod";
import type { RawQueryRecord } from "@ds/schemas";
import { TaxonomyError } from "./taxonomy.errors.js";

/** The `limit` of a paged section (050 EARS-19), or 400 `VALIDATION_FAILED`. */
export function parseExtent(
  schema: z.ZodType<{ limit: number }>,
  rawQuery: RawQueryRecord,
): number {
  const parsed = schema.safeParse(rawQuery);
  if (parsed.success) return parsed.data.limit;
  throw new TaxonomyError(
    "VALIDATION_FAILED",
    "invalid section query",
    parsed.error.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
    })),
  );
}
