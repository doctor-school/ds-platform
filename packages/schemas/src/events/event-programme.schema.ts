import { z } from "zod";

// ADR-0016 design §2.18 (#4610) — the read contract of an event's programme.
// Every list is in the order of its `position`.

/** A moderator or a speaker: a public expert. */
export const ProgrammePersonSchema = z.object({
  expertId: z.uuid(),
  slug: z.string(),
  name: z.string(),
});
export type ProgrammePerson = z.infer<typeof ProgrammePersonSchema>;

export const ProgrammeTalkSchema = z.object({
  id: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  topic: z.string(),
  speakers: z.array(ProgrammePersonSchema),
});
export type ProgrammeTalkView = z.infer<typeof ProgrammeTalkSchema>;

export const ProgrammeSectionSchema = z.object({
  id: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime().nullable(),
  title: z.string(),
  hall: z.string().nullable(),
  moderators: z.array(ProgrammePersonSchema),
  talks: z.array(ProgrammeTalkSchema),
});
export type ProgrammeSectionView = z.infer<typeof ProgrammeSectionSchema>;

export const ProgrammeDaySchema = z.object({
  id: z.uuid(),
  /** The calendar day at the place of the event. */
  date: z.iso.date(),
  title: z.string().nullable(),
  sections: z.array(ProgrammeSectionSchema),
});
export type ProgrammeDayView = z.infer<typeof ProgrammeDaySchema>;

export const ProgrammeFileSchema = z.object({
  id: z.uuid(),
  title: z.string().nullable(),
  /** A short-lived signed URL. */
  url: z.string(),
});
export type ProgrammeFileView = z.infer<typeof ProgrammeFileSchema>;

export const EventProgrammeSchema = z.object({
  eventId: z.uuid(),
  days: z.array(ProgrammeDaySchema),
  files: z.array(ProgrammeFileSchema),
});
export type EventProgramme = z.infer<typeof EventProgrammeSchema>;
