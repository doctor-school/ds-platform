import { z } from "zod";

// Zod 4.6 requires seconds by default. Keep minute precision explicit and
// preserve the submitted bytes for event-copy fingerprints and stored rules.
function instantInput(offset: boolean) {
  return z.iso
    .datetime({ offset })
    .or(z.iso.datetime({ offset, precision: -1 }))
    .meta({ format: "date-time" });
}

export const OffsetInstantInputSchema = instantInput(true);
export const UtcInstantInputSchema = instantInput(false);
