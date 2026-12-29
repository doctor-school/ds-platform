/** 023 EARS-20 — the author line of a review: what the profile holds, never the name. */
export const reviewAuthorLine = (
  specialty: string | null,
  city: string | null,
): string => [specialty, city].filter(Boolean).join(", ") || "врач";
