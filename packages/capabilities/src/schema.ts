import { z } from "zod";

import { PLACE_IDS, unknownTokens } from "./places";

const text = z.string().trim().min(1);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

/** A file of the repository: no line number, nothing outside of it. */
const repoPath = z
  .string()
  .regex(/^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\s:\\]+$/);

const sourceSchema = z.strictObject({
  rules: z.array(text),
  code: z.array(repoPath),
  issue: z.number().int().positive().optional(),
  live_check: text.optional(),
});

export const capabilitySchema = z
  .strictObject({
    id: slug,
    topic: slug,
    place: z.array(z.enum(PLACE_IDS)).min(1),
    question: text,
    state: z.enum(["works", "limit", "missing"]),
    answer: text,
    steps: z.array(text).min(1).optional(),
    warning: text.optional(),
    words: z.array(text).min(4).max(10),
    related: z.array(slug),
    help: z.url({ protocol: /^https$/ }).optional(),
    source: sourceSchema,
  })
  .superRefine((record, ctx) => {
    if (record.state === "missing") return;
    const refuse = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: ["source", path], message });
    if (!record.source.code.length)
      refuse("code", `«${record.state}» needs a source file`);
    if (!record.source.live_check)
      refuse("live_check", `«${record.state}» needs a live check`);
    if (record.source.issue)
      refuse("issue", `«${record.state}» cannot carry an Issue`);
  });

export type CapabilityRecord = z.infer<typeof capabilitySchema>;

const sectionsSchema = z
  .array(
    z.strictObject({
      id: slug,
      title: text,
      topics: z.array(z.strictObject({ id: slug, title: text })).min(1),
    }),
  )
  .min(1);

export type CapabilitySection = z.infer<typeof sectionsSchema>[number];

/** The mail address, the Academy and the brand «Doctor.School» may be spelled. */
const DOCTOR_SITE_SPELLED_RE =
  /(?<![\w.@-])(?:(?:new|www)\.)?doctor\.school(?![\w-])|[Сс]айт[а-яё]*\s+врача(?![а-яё])/;

function shownTexts(record: CapabilityRecord): string[] {
  return [
    record.question,
    record.answer,
    ...(record.steps ?? []),
    record.warning ?? "",
    ...record.words,
    record.source.live_check ?? "",
  ];
}

/**
 * Every problem of the content, one line each (051 EARS-10); empty = accepted.
 * Whether a cited file exists is not asked here: over all records that would let
 * two pull requests, each green alone, break `main` (`tools/lint/lib/capability-map.ts`).
 */
export function checkCapabilities(
  files: Record<string, readonly unknown[]>,
  sections: unknown,
): string[] {
  const parsedSections = sectionsSchema.safeParse(sections);
  if (!parsedSections.success)
    return parsedSections.error.issues.map(
      (issue) => `topics.json: ${issue.path.join(".")} ${issue.message}`,
    );
  const topics = parsedSections.data.flatMap((s) => s.topics.map((t) => t.id));
  const problems: string[] = [];
  if (new Set(topics).size !== topics.length)
    problems.push("topics.json repeats a topic");
  for (const topic of topics)
    if (!(topic in files)) problems.push(`${topic}.json does not exist`);

  const records: CapabilityRecord[] = [];
  for (const [file, rows] of Object.entries(files)) {
    if (!topics.includes(file))
      problems.push(`${file}.json: no such topic in topics.json`);
    rows.forEach((row, index) => {
      const parsed = capabilitySchema.safeParse(row);
      const id = (row as { id?: unknown } | null)?.id;
      const name = typeof id === "string" ? id : `${file}.json #${index}`;
      if (!parsed.success) {
        for (const issue of parsed.error.issues)
          problems.push(`${name}: ${issue.path.join(".")} ${issue.message}`);
        return;
      }
      records.push(parsed.data);
      if (parsed.data.topic !== file)
        problems.push(
          `${name}: topic «${parsed.data.topic}» in the file ${file}.json`,
        );
    });
  }

  const ids = new Set<string>();
  for (const { id } of records) {
    if (ids.has(id)) problems.push(`${id}: repeats an id`);
    ids.add(id);
  }
  for (const record of records) {
    for (const related of record.related)
      if (related === record.id || !ids.has(related))
        problems.push(
          `${record.id}: related «${related}» is not another record`,
        );
    for (const shown of shownTexts(record)) {
      for (const token of unknownTokens(shown))
        problems.push(`${record.id}: unknown token ${token}`);
      const spelled = DOCTOR_SITE_SPELLED_RE.exec(shown);
      if (spelled)
        problems.push(
          `${record.id}: «${spelled[0]}» is spelled out; use {doctorSite} or {doctorSite.host}`,
        );
    }
  }
  return problems;
}

/** The accepted records in the declared order of topics (051 EARS-2). */
export function readCapabilities(
  files: Record<string, readonly unknown[]>,
  sections: readonly CapabilitySection[],
): CapabilityRecord[] {
  return sections.flatMap((section) =>
    section.topics.flatMap((topic) =>
      (files[topic.id] ?? []).map((row) => capabilitySchema.parse(row)),
    ),
  );
}
