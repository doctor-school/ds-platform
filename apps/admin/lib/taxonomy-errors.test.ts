import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import {
  materialRefusedFields,
  narrowRefusal,
  curatedProjects,
  organisationRoleHolders,
  outputKindHolders,
  publishBlockers,
  refusedFields,
  taxonomyErrorKey,
} from "./taxonomy-errors";

/**
 * Drift guard for the 012 EARS-6 relationship surface (#1288).
 *
 * The panel keys every refusal off the stable `errorCode` and renders
 * `t(resolvedKey)`. Two ways that silently rots, both invisible to typecheck:
 * the mapping returns a key nobody ever added to `ru.json` (next-intl renders the
 * key text at the operator), or a reader keys off `code` instead of `errorCode`
 * (RFC 7807 + §5.3 — the wire field is `errorCode`) and every refusal collapses
 * into the generic fallback. This asserts against the SHIPPED catalogue, so a
 * renamed key fails here rather than on the stand.
 */
const messages = JSON.parse(
  readFileSync(
    fileURLToPath(new URL("../messages/ru.json", import.meta.url)),
    "utf8",
  ),
) as Record<string, unknown>;

function lookup(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );
}

/** Every code the event↔project panel can actually meet, and its own sentence. */
const RELATIONSHIP_CODES = [
  "RELATIONSHIP_CONFLICT",
  "INVALID_TRANSITION",
  "LIFECYCLE_IMPACT_STALE",
  "LIFECYCLE_IMPACT_REQUIRED",
  "RESOURCE_NOT_FOUND",
  "PRECONDITION_FAILED",
  "PRECONDITION_REQUIRED",
  "IDEMPOTENCY_KEY_REUSED",
  "IDEMPOTENCY_REQUEST_IN_PROGRESS",
] as const;

describe("taxonomyErrorKey — 012 EARS-6 relationship codes (#1288)", () => {
  it("EARS-22: a raced curator restore reports the occupied seat, not a duplicate pair", () => {
    const key = taxonomyErrorKey(
      { errorCode: "RELATIONSHIP_CONFLICT" },
      "projectExperts.errors.transitionFailed",
      { action: "restore-curator" },
    );

    expect(key).toBe("projectExperts.fields.reverseSeatTakenHint");
    expect(typeof lookup(key)).toBe("string");
  });

  it("EARS-22: a raced primary restore reports the occupied flag, not a duplicate pair", () => {
    const key = taxonomyErrorKey(
      { errorCode: "RELATIONSHIP_CONFLICT" },
      "projectPartners.errors.transitionFailed",
      { action: "restore-primary" },
    );

    expect(key).toBe("projectPartners.errors.primaryTaken");
    expect(key).not.toBe("projectPartners.errors.duplicatePair");
    expect(typeof lookup(key)).toBe("string");
  });

  it("EARS-22: an unknown curator-restore failure remains the generic transition error", () => {
    expect(
      taxonomyErrorKey(
        { errorCode: "UNMAPPED_FAILURE" },
        "projectExperts.errors.transitionFailed",
        { action: "restore-curator" },
      ),
    ).toBe("projectExperts.errors.transitionFailed");
  });

  it("EARS-22: a missing primary-restore error code remains the generic transition error", () => {
    expect(
      taxonomyErrorKey(undefined, "projectPartners.errors.transitionFailed", {
        action: "restore-primary",
      }),
    ).toBe("projectPartners.errors.transitionFailed");
  });

  it("EARS-22: event-direction duplicate uses the existing actionable RU sentence", () => {
    const key = taxonomyErrorKey(
      { errorCode: "RELATIONSHIP_CONFLICT" },
      "eventDirections.errors.linkFailed",
    );

    expect(key).toBe("eventDirections.errors.duplicatePair");
    expect(typeof lookup(key)).toBe("string");
  });

  it("EARS-22: event-direction impact refusals use the existing reload guidance", () => {
    expect(
      taxonomyErrorKey(
        { errorCode: "LIFECYCLE_IMPACT_STALE" },
        "eventDirections.errors.transitionFailed",
      ),
    ).toBe("eventDirections.errors.impactStale");
    expect(
      taxonomyErrorKey(
        { errorCode: "LIFECYCLE_IMPACT_REQUIRED" },
        "eventDirections.errors.transitionFailed",
      ),
    ).toBe("eventDirections.errors.impactRequired");
  });

  it.each([
    ["INVALID_TRANSITION", "invalidTransition"],
    ["RESOURCE_NOT_FOUND", "notFound"],
  ])(
    "012 EARS-13: an event-direction link another tab has moved says so (%s)",
    (errorCode, suffix) => {
      const key = taxonomyErrorKey(
        { errorCode },
        "eventDirections.errors.transitionFailed",
      );
      expect(key).toBe(`eventDirections.errors.${suffix}`);
      expect(lookup(key)).toEqual(expect.any(String));
    },
  );

  it("EARS-6: every relationship refusal maps to its own existing RU sentence", () => {
    const fallback = "eventProjects.errors.transitionFailed";
    const resolved = new Set<string>();

    for (const errorCode of RELATIONSHIP_CODES) {
      const key = taxonomyErrorKey({ errorCode }, fallback);
      expect(key, `${errorCode} fell back to the generic sentence`).not.toBe(
        fallback,
      );
      expect(typeof lookup(key), `${key} is missing from ru.json`).toBe(
        "string",
      );
      resolved.add(key);
    }

    // Distinct sentences, not one message wearing nine names: «уже есть такая
    // связь» and «данные изменились, проверьте список заново» ask the operator
    // for different next actions.
    //
    // ONE deliberate pair shares a sentence, the shared §5.3 mapping's own
    // ruling: `PRECONDITION_REQUIRED` (no `If-Match` was sent) and
    // `PRECONDITION_FAILED` (the one sent is unusable) are the same fact to an
    // operator — this page is holding a row version the server no longer has —
    // and the only useful next action for both is «обновите страницу».
    expect(resolved.size).toBe(RELATIONSHIP_CODES.length - 1);
    expect(
      taxonomyErrorKey({ errorCode: "PRECONDITION_REQUIRED" }, fallback),
    ).toBe(taxonomyErrorKey({ errorCode: "PRECONDITION_FAILED" }, fallback));
  });

  it("EARS-6: reads `errorCode`, never `code` — a `code` body is the fallback", () => {
    // The guard for the exact mistake that costs a full cycle: the admin problem
    // body has no `code` field at all, so a reader keyed on it sees undefined.
    expect(
      taxonomyErrorKey(
        { code: "RELATIONSHIP_CONFLICT" },
        "eventProjects.errors.linkFailed",
      ),
    ).toBe("eventProjects.errors.linkFailed");
    expect(
      taxonomyErrorKey(
        { errorCode: "RELATIONSHIP_CONFLICT" },
        "eventProjects.errors.linkFailed",
      ),
    ).toBe("eventProjects.errors.duplicatePair");
  });

  it("EARS-6: the impact codes stay scoped to the relationship namespace", () => {
    // An entity CRUD surface has no §3.1 gate, so it must never be pointed at an
    // `impactStale` key its namespace does not own — that would render the raw
    // key text at the operator.
    expect(
      taxonomyErrorKey(
        { errorCode: "LIFECYCLE_IMPACT_STALE" },
        "materials.errors.updateFailed",
      ),
    ).toBe("materials.errors.updateFailed");
  });

  it("EARS-6: every dialog copy key the panel renders exists in ru.json", () => {
    for (const transition of ["retire", "restore"] as const) {
      for (const suffix of ["Title", "Body"] as const) {
        expect(
          typeof lookup(`eventProjects.confirm.${transition}${suffix}`),
        ).toBe("string");
      }
      expect(typeof lookup(`eventProjects.action.${transition}`)).toBe(
        "string",
      );
      expect(typeof lookup(`eventProjects.toast.${transition}d`)).toBe(
        "string",
      );
    }
    for (const status of ["published", "retired", "active"] as const) {
      expect(typeof lookup(`eventProjects.rowStatuses.${status}`)).toBe(
        "string",
      );
    }
    for (const mode of ["event", "project"] as const) {
      expect(typeof lookup(`eventProjects.description.${mode}`)).toBe("string");
      expect(typeof lookup(`eventProjects.empty.${mode}`)).toBe("string");
      expect(typeof lookup(`eventProjects.activeTitle.${mode}`)).toBe("string");
    }
  });
});

describe("taxonomyErrorKey — 012 EARS-25/28 event kinds (#2509)", () => {
  it("012 EARS-25: a refused narrowing maps to its own sentence, which exists in ru.json", () => {
    const key = taxonomyErrorKey(
      { errorCode: "RELATIONSHIP_CONFLICT" },
      "eventKinds.errors.updateFailed",
    );
    expect(key).toBe("eventKinds.errors.narrowRefused");
    expect(typeof lookup(key)).toBe("string");
  });

  it("012 EARS-28: the lifecycle-impact codes map onto the eventKinds namespace", () => {
    for (const [code, suffix] of [
      ["INVALID_TRANSITION", "invalidTransition"],
      ["LIFECYCLE_IMPACT_STALE", "impactStale"],
      ["LIFECYCLE_IMPACT_REQUIRED", "impactRequired"],
      ["RESOURCE_NOT_FOUND", "notFound"],
      ["PRECONDITION_FAILED", "stale"],
      ["SLUG_CONFLICT", "slugConflict"],
    ] as const) {
      const key = taxonomyErrorKey(
        { errorCode: code },
        "eventKinds.errors.transitionFailed",
      );
      expect(key).toBe(`eventKinds.errors.${suffix}`);
      expect(typeof lookup(key)).toBe("string");
    }
  });
});

describe("narrowRefusal — 012 EARS-25 bounded narrowing refusal (#2509)", () => {
  const refusal = (total: number, ids: string[]) => ({
    errorCode: "RELATIONSHIP_CONFLICT",
    fieldErrors: [
      { path: "allowedFormats", message: "summary" },
      { path: "allowedFormats.eventCount", message: String(total) },
      ...ids.map((id) => ({
        path: `allowedFormats.events.${id}`,
        message: `Событие ${id}`,
      })),
    ],
  });

  it("012 EARS-25: reads the total count and the capped named events off the field errors", () => {
    expect(narrowRefusal(refusal(222, ["a", "b", "c", "d", "e"]))).toEqual({
      total: 222,
      events: ["a", "b", "c", "d", "e"].map((id) => ({
        id,
        title: `Событие ${id}`,
      })),
      more: 217,
    });
  });

  it("012 EARS-25: no more-count when every blocking event is named", () => {
    expect(narrowRefusal(refusal(2, ["a", "b"]))).toMatchObject({
      total: 2,
      more: 0,
    });
  });

  it("012 EARS-25: any other refusal is not a narrowing refusal", () => {
    expect(narrowRefusal({ errorCode: "PRECONDITION_FAILED" })).toBeNull();
    expect(narrowRefusal(undefined)).toBeNull();
  });

  it("012 EARS-25: the sentence states the count with the Russian plural of «мероприятие», and the tail says how many more", () => {
    const t = createTranslator({ locale: "ru", messages });
    const say = (count: number) =>
      t("eventKinds.errors.narrowRefused" as never, { count } as never);
    expect(say(1)).toBe(
      "Нельзя убрать формат: его использует 1 мероприятие этого типа.",
    );
    expect(say(3)).toBe(
      "Нельзя убрать формат: его используют 3 мероприятия этого типа.",
    );
    expect(say(222)).toBe(
      "Нельзя убрать формат: его используют 222 мероприятия этого типа.",
    );
    expect(say(11)).toBe(
      "Нельзя убрать формат: его используют 11 мероприятий этого типа.",
    );
    expect(say(25)).toBe(
      "Нельзя убрать формат: его используют 25 мероприятий этого типа.",
    );
    expect(
      t(
        "eventKinds.errors.narrowRefusedMore" as never,
        { count: 217 } as never,
      ),
    ).toBe("и ещё 217");
  });
});

describe("materialRefusedFields — the material form's field-addressed refusals (048)", () => {
  it("048 EARS-4: a publish refused by its requirement set names each missing field", () => {
    expect(
      materialRefusedFields({
        message: "x",
        statusCode: 409,
        errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
        fieldErrors: [
          { path: "body", message: "a published material needs body text" },
          { path: "expertId", message: "a published expert" },
        ],
      }),
    ).toEqual(["body", "expertId"]);
  });

  it("048 EARS-1: a refused write addresses its fields; a stale one none", () => {
    expect(
      materialRefusedFields({
        message: "x",
        statusCode: 400,
        errorCode: "VALIDATION_FAILED",
        fieldErrors: [{ path: "body.content.0", message: "unknown node" }],
      }),
    ).toEqual(["body"]);
    expect(
      materialRefusedFields({
        message: "x",
        statusCode: 412,
        errorCode: "PRECONDITION_FAILED",
      }),
    ).toEqual([]);
  });

  it("048 EARS-8: a stale material write maps to the reload notice", () => {
    expect(
      taxonomyErrorKey(
        { message: "x", statusCode: 412, errorCode: "PRECONDITION_FAILED" },
        "materials.errors.updateFailed",
      ),
    ).toBe("materials.errors.stale");
    expect(
      taxonomyErrorKey(
        {
          message: "x",
          statusCode: 409,
          errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
        },
        "materials.errors.publishFailed",
      ),
    ).toBe("materials.errors.publishRequirements");
  });
});

describe("refusedFields — field-addressed refusals (032 EARS-1, EARS-3)", () => {
  it("032 EARS-3: a duplicate active role title addresses the title field", () => {
    expect(
      refusedFields({
        message: "x",
        statusCode: 400,
        errorCode: "VALIDATION_FAILED",
        fieldErrors: [
          { path: "title", message: "an active role already has this title" },
        ],
      }),
    ).toEqual(["title"]);
  });

  it("032 EARS-1: nested paths fold to their top-level field, once each", () => {
    expect(
      refusedFields({
        message: "x",
        statusCode: 400,
        errorCode: "VALIDATION_FAILED",
        fieldErrors: [
          { path: "roleIds.0", message: "unknown role" },
          { path: "roleIds.1", message: "retired role" },
          { path: "description", message: "too long" },
        ],
      }),
    ).toEqual(["roleIds", "description"]);
  });

  it("032 EARS-1: any other refusal addresses no field", () => {
    expect(
      refusedFields({ message: "x", statusCode: 412, errorCode: "STALE" }),
    ).toEqual([]);
    expect(refusedFields(new Error("network"))).toEqual([]);
  });
});

describe("012 EARS-5 expert publish refusals", () => {
  it("012 EARS-5: every item a refusal names has its own sentence on the publish tab and at its field", () => {
    for (const path of ["familyName", "givenName", "professionalRole"]) {
      for (const key of [
        `experts.publish.blockers.${path}`,
        `experts.publish.blockerTabs.${path}`,
        `experts.publish.fieldErrors.${path}`,
      ]) {
        expect(lookup(key), key).toEqual(expect.any(String));
      }
    }
  });

  it("012 EARS-5: the either-or item names both the position and the regalia, and the refusal sentence lists no field by itself", () => {
    for (const key of [
      "experts.publish.blockers.professionalRole",
      "experts.publish.fieldErrors.professionalRole",
    ]) {
      expect(lookup(key)).toMatch(/должность/iu);
      expect(lookup(key)).toMatch(/регалии/iu);
    }
    expect(lookup("experts.errors.publishRequirements")).not.toMatch(
      /должность|регалии|место работы|биографи/iu,
    );
  });
});

describe("030 project container refusals", () => {
  it("030 EARS-6: a refused publish names each missing item, in the server's order, once", () => {
    const error = {
      message: "x",
      statusCode: 409,
      errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
      fieldErrors: [
        { path: "description", message: "required" },
        { path: "results", message: "at least one result" },
        { path: "stageNote", message: "required for soon" },
        { path: "curator", message: "none" },
        { path: "curator", message: "duplicate" },
      ],
    };
    expect(publishBlockers(error)).toEqual([
      "description",
      "results",
      "stageNote",
      "curator",
    ]);
    expect(taxonomyErrorKey(error, "projects.errors.publishFailed")).toBe(
      "projects.errors.publishRequirements",
    );
    for (const path of publishBlockers(error)) {
      expect(lookup(`projects.publish.blockers.${path}`)).toEqual(
        expect.any(String),
      );
      // The tab that fixes the item is its own short control, so a narrow
      // screen wraps the item text instead of side-scrolling (EARS-20).
      expect(lookup(`projects.publish.blockerTabs.${path}`)).toEqual(
        expect.any(String),
      );
    }
    expect(
      publishBlockers({ message: "x", statusCode: 412, errorCode: "STALE" }),
    ).toEqual([]);
  });

  it("030 EARS-3: a refused retire lists the holding projects by id and title", () => {
    const error = {
      message: "x",
      statusCode: 409,
      errorCode: "OUTPUT_KIND_IN_USE",
      fieldErrors: [
        { path: "projects.p-1", message: "Школа кардиологии" },
        { path: "projects.p-2", message: "Клуб ревматологов" },
      ],
    };
    expect(outputKindHolders(error)).toEqual([
      { id: "p-1", title: "Школа кардиологии" },
      { id: "p-2", title: "Клуб ревматологов" },
    ]);
    const key = taxonomyErrorKey(
      error,
      "projectOutputKinds.errors.retireFailed",
    );
    expect(key).toBe("projectOutputKinds.errors.inUse");
    expect(lookup(key)).toEqual(expect.any(String));
    expect(outputKindHolders(new Error("network"))).toEqual([]);
  });

  it("030 EARS-3: every output-kind code reaches a shipped sentence", () => {
    for (const code of [
      "INVALID_TRANSITION",
      "RESOURCE_NOT_FOUND",
      "PRECONDITION_FAILED",
      "IDEMPOTENCY_KEY_REUSED",
      "IDEMPOTENCY_REQUEST_IN_PROGRESS",
    ]) {
      const key = taxonomyErrorKey(
        { message: "x", statusCode: 409, errorCode: code },
        "projectOutputKinds.errors.updateFailed",
      );
      expect(lookup(key), `${code} → ${key}`).toEqual(expect.any(String));
    }
  });
});

describe("taxonomyErrorKey — 012 EARS-13/14 project retire/restore (#4656)", () => {
  it("EARS-13: the project entity and its organisation link map the impact-gate codes onto their own sentences", () => {
    for (const ns of ["projects", "projectPartners"] as const) {
      for (const [code, suffix] of [
        ["INVALID_TRANSITION", "invalidTransition"],
        ["LIFECYCLE_IMPACT_STALE", "impactStale"],
        ["LIFECYCLE_IMPACT_REQUIRED", "impactRequired"],
        ["RESOURCE_NOT_FOUND", "notFound"],
        ["PRECONDITION_FAILED", "stale"],
      ] as const) {
        const key = taxonomyErrorKey(
          { errorCode: code },
          `${ns}.errors.transitionFailed`,
        );
        expect(key, `${ns} ${code}`).toBe(`${ns}.errors.${suffix}`);
        expect(typeof lookup(key), key).toBe("string");
      }
    }
  });

  it("EARS-14: every dialog copy key the project and organisation-link dialogs render exists in ru.json", () => {
    for (const ns of ["projects", "projectPartners"] as const) {
      for (const transition of ["retire", "restore"] as const) {
        for (const suffix of ["Title", "Body"] as const) {
          expect(typeof lookup(`${ns}.confirm.${transition}${suffix}`)).toBe(
            "string",
          );
        }
        expect(typeof lookup(`${ns}.action.${transition}`)).toBe("string");
        expect(typeof lookup(`${ns}.toast.${transition}d`)).toBe("string");
      }
      for (const key of ["affectedTitle", "affectedNone"] as const) {
        expect(typeof lookup(`${ns}.confirm.${key}`)).toBe("string");
      }
      for (const status of ["published", "retired", "active"] as const) {
        expect(typeof lookup(`${ns}.rowStatuses.${status}`)).toBe("string");
      }
      for (const key of ["impactLoadFailed", "transitionFailed"] as const) {
        expect(typeof lookup(`${ns}.errors.${key}`)).toBe("string");
      }
    }
  });
});

describe("taxonomyErrorKey — 012 EARS-13/14 expert retire/restore (#1295, #1296)", () => {
  it("EARS-13: every refusal of the expert transition reaches its own shipped sentence", () => {
    for (const [code, suffix] of [
      ["INVALID_TRANSITION", "invalidTransition"],
      ["LIFECYCLE_IMPACT_STALE", "impactStale"],
      ["LIFECYCLE_IMPACT_REQUIRED", "impactRequired"],
      ["RESOURCE_NOT_FOUND", "notFound"],
      ["PUBLISHED_PROJECT_REQUIRES_CURATOR", "soleCurator"],
      ["CONTENT_REMOVED", "contentRemoved"],
    ] as const) {
      const key = taxonomyErrorKey(
        { errorCode: code },
        "experts.errors.transitionFailed",
      );
      expect(key, code).toBe(`experts.errors.${suffix}`);
      expect(typeof lookup(key), key).toBe("string");
    }
  });

  it("EARS-13: the sole-curator refusal names the projects whose seat must be handed over", () => {
    const error = {
      errorCode: "PUBLISHED_PROJECT_REQUIRES_CURATOR",
      fieldErrors: [
        { path: "projects.p-1", message: "Школа кардиологии" },
        { path: "projects.p-2", message: "Клуб ревматологов" },
      ],
    };
    expect(curatedProjects(error)).toEqual([
      { id: "p-1", title: "Школа кардиологии" },
      { id: "p-2", title: "Клуб ревматологов" },
    ]);
    // Another refusal, and one without the list, name none.
    expect(curatedProjects({ ...error, errorCode: "CONTENT_REMOVED" })).toEqual(
      [],
    );
    expect(curatedProjects(new Error("network"))).toEqual([]);
  });

  it("EARS-14: every dialog copy key the expert dialog renders exists in ru.json", () => {
    for (const variant of ["retire", "retireDraft", "restore"] as const) {
      for (const suffix of ["Title", "Body"] as const) {
        expect(typeof lookup(`experts.confirm.${variant}${suffix}`)).toBe(
          "string",
        );
      }
    }
    for (const key of [
      "action.retire",
      "action.restore",
      "toast.retired",
      "toast.retiredDraft",
      "toast.restored",
      "confirm.affectedTitle",
      "confirm.affectedNone",
      "rowStatuses.published",
      "rowStatuses.retired",
      "rowStatuses.active",
      "errors.transitionFailed",
      "errors.impactLoadFailed",
    ]) {
      expect(typeof lookup(`experts.${key}`), key).toBe("string");
    }
  });
});

describe("032 EARS-4, 6, 7, 8 — the organisation and role lifecycle (#3493)", () => {
  it("032 EARS-4: a refused role retire lists the holding organisations by id and title", () => {
    const error = {
      message: "x",
      statusCode: 409,
      errorCode: "ORGANISATION_ROLE_IN_USE",
      fieldErrors: [
        { path: "organisations.o-1", message: "Фарма Плюс" },
        { path: "organisations.o-2", message: "ЦИТО" },
      ],
    };
    expect(organisationRoleHolders(error)).toEqual([
      { id: "o-1", title: "Фарма Плюс" },
      { id: "o-2", title: "ЦИТО" },
    ]);
    const key = taxonomyErrorKey(
      error,
      "organisationRoles.errors.retireFailed",
    );
    expect(key).toBe("organisationRoles.errors.inUse");
    expect(lookup(key)).toEqual(expect.any(String));
    expect(organisationRoleHolders(new Error("network"))).toEqual([]);
    expect(
      organisationRoleHolders({ ...error, errorCode: "OUTPUT_KIND_IN_USE" }),
    ).toEqual([]);
  });

  it("032 EARS-6: a refused publish names the roles, and each way it is shown is a shipped sentence", () => {
    const error = {
      message: "x",
      statusCode: 409,
      errorCode: "PUBLISH_REQUIREMENTS_NOT_MET",
      fieldErrors: [{ path: "roleIds", message: "x" }],
    };
    expect(publishBlockers(error)).toEqual(["roleIds"]);
    for (const key of [
      taxonomyErrorKey(error, "organisations.errors.publishFailed"),
      "organisations.publish.blockersTitle",
      "organisations.publish.blockers.roleIds",
      "organisations.publish.blockerTabs.roleIds",
      "organisations.publish.fieldErrors.roleIds",
    ]) {
      expect(lookup(key), key).toEqual(expect.any(String));
    }
  });

  it("032 EARS-4, EARS-7, EARS-8: every code a transition can answer reaches its own shipped sentence", () => {
    for (const [ns, codes] of [
      [
        "organisations",
        [
          ["INVALID_TRANSITION", "invalidTransition"],
          ["LIFECYCLE_IMPACT_STALE", "impactStale"],
          ["LIFECYCLE_IMPACT_REQUIRED", "impactRequired"],
          ["RESOURCE_NOT_FOUND", "notFound"],
          ["PRECONDITION_FAILED", "stale"],
        ],
      ],
      [
        "organisationRoles",
        [
          ["INVALID_TRANSITION", "invalidTransition"],
          ["RESOURCE_NOT_FOUND", "notFound"],
          ["PRECONDITION_FAILED", "stale"],
        ],
      ],
    ] as const) {
      for (const [code, suffix] of codes) {
        const key = taxonomyErrorKey(
          { errorCode: code },
          `${ns}.errors.transitionFailed`,
        );
        expect(key).toBe(`${ns}.errors.${suffix}`);
        expect(lookup(key), key).toEqual(expect.any(String));
      }
    }
  });

  it("032 EARS-7, EARS-8: every copy key the organisation's dialog reads exists", () => {
    for (const key of [
      ...["retire", "retireDraft", "retireNameHidden", "restore"].flatMap(
        (variant) => [`confirm.${variant}Title`, `confirm.${variant}Body`],
      ),
      "confirm.affectedTitle",
      "confirm.affectedNone",
      "action.retire",
      "action.restore",
      "toast.retired",
      "toast.retiredDraft",
      "toast.restored",
      "rowStatuses.published",
      "rowStatuses.active",
      "errors.transitionFailed",
      "errors.impactLoadFailed",
    ]) {
      expect(lookup(`organisations.${key}`), key).toEqual(expect.any(String));
    }
  });
});
