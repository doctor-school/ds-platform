import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// 024 EARS-13, EARS-15, EARS-18, EARS-25 (#4011) — every learning route types
// its success response in the generated contract, so the website, the mobile
// app (EARS-25) and the admin read the same shape from `@ds/api-client`.

interface Operation {
  responses?: Record<
    string,
    { content?: Record<string, { schema?: unknown }> }
  >;
}

const snapshot = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "..",
      "..",
      "packages",
      "api-client",
      "openapi.snapshot.json",
    ),
    "utf8",
  ),
) as { paths: Record<string, Record<string, Operation>> };

const LEARNING = /^\/v1\/(me\/|admin\/)?learning\//;

const operations = Object.entries(snapshot.paths)
  .filter(([path]) => LEARNING.test(path))
  .flatMap(([path, ops]) =>
    Object.entries(ops).map(([method, op]) => ({ path, method, op })),
  );

describe("024 learning contract", () => {
  it("EARS-25: the learning routes are in the generated contract", () => {
    // 024's 29 + the 023 school read (#4017) + the rule-change preview and
    // GET/PUT presets/{id} (#4012) + the 023 interest PUT/DELETE and the admin
    // school read (#4019) + the 023 structure editor's seven writes (#4018)
    // + the question-media upload (#4272) + the series part source (#4517)
    // + the video upload start / complete / resend (#4574)
    // + the lesson rating, the step feedback and the staff's feedback list
    // + the card illustration's PUT and DELETE (#4013)
    // + an event of a lesson: add, reorder, remove (#4839)
    // + its participation, the preview of a change and the mark by hand (#4880)
    // + the test-out: its read, start and submit, the staff's PUT and DELETE (#4014)
    // + the graduate reviews: the public list, the own ones and the send, the
    // staff queue, publish and reject (#4021)
    // + the mentoring request and the staff's list of them (#4022).
    expect(operations.length).toBe(72);
    expect(
      operations.some(
        ({ path, method }) =>
          method === "put" &&
          path === "/v1/admin/learning/questions/{id}/media",
      ),
    ).toBe(true);
  });

  it("024 EARS-33: the attempt's questions are typed per format and carry no correct answer", () => {
    const attempt = JSON.stringify(
      (snapshot as { components?: { schemas?: Record<string, unknown> } })
        .components?.schemas?.["LearningAttemptDto"] ?? {},
    );
    for (const format of ["statement", "order", "match", "image-choice"])
      expect(attempt).toContain(`"${format}"`);
    expect(attempt).not.toContain('"correct"');
    expect(attempt).not.toContain('"statementTrue"');
  });

  it("EARS-25: every learning route types its success response body", () => {
    const untyped = operations
      .filter(({ op }) => {
        const success = Object.entries(op.responses ?? {}).find(([code]) =>
          /^2\d\d$/.test(code),
        );
        return !success?.[1].content?.["application/json"]?.schema;
      })
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`);
    expect(untyped).toEqual([]);
  });
});
