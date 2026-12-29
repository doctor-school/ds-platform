import type { EventSpecialtyLink } from "@ds/schemas";
import { moveProjectOrderItem } from "@/lib/project-order";

/**
 * The «Специальности» rows of the event form (ADR-0016 design §2.17, #2612),
 * kept pure so the field holds no rule of its own: the editor's order, each
 * specialty once, and exactly one primary as long as there is a row.
 */
export type EventSpecialtyRows = readonly EventSpecialtyLink[];

/** The rows with the specialty last, or `null` when it is already there. */
export function addEventSpecialty(
  rows: EventSpecialtyRows,
  specialty: { id: string; name: string },
): EventSpecialtyRows | null {
  if (rows.some((row) => row.specialtyId === specialty.id)) return null;
  return [
    ...rows,
    {
      specialtyId: specialty.id,
      name: specialty.name,
      isPrimary: rows.length === 0,
    },
  ];
}

/** Without the row; the first one left takes over a removed primary mark. */
export function removeEventSpecialty(
  rows: EventSpecialtyRows,
  specialtyId: string,
): EventSpecialtyRows {
  const left = rows.filter((row) => row.specialtyId !== specialtyId);
  const first = left[0];
  if (!first || left.some((row) => row.isPrimary)) return left;
  return makeEventSpecialtyPrimary(left, first.specialtyId);
}

export function makeEventSpecialtyPrimary(
  rows: EventSpecialtyRows,
  specialtyId: string,
): EventSpecialtyRows {
  return rows.map((row) => ({
    ...row,
    isPrimary: row.specialtyId === specialtyId,
  }));
}

/** A move changes the order only; the primary mark goes with its row. */
export const moveEventSpecialty = moveProjectOrderItem<EventSpecialtyLink>;
