import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PublicEventCancellationSchema } from "./public-page.schema.js";
import {
  canTransition,
  ConfigureStreamRequestSchema,
  CreateEventRequestSchema,
  EVENT_ADMIN_LIST_SORT_KEYS,
  EVENT_LIFECYCLE_STATES,
  EVENT_ORIGINS,
  isStreamConfigurable,
  EventAdminListQuerySchema,
  EventSpecialtyLinksInputSchema,
  isPubliclyReachable,
  isPublicEventPageReachable,
  isPublicCancelled,
  CancelEventRequestSchema,
  EVENT_CANCELLATION_REASONS,
  LIFECYCLE_TRANSITIONS,
  MONTH_BROADCAST_STATES,
  MONTH_PARAM,
  MonthBroadcastEntrySchema,
  MonthlyEventCountsSchema,
  mskLocalToInstant,
  mskMonthRange,
  mskYearRange,
  PUBLIC_EVENT_STATES,
  STREAM_PROVIDERS,
  TYPED_STREAM_PROVIDERS,
  TransitionEventRequestSchema,
  UpdateEventRequestSchema,
  validTransitions,
  YEAR_PARAM,
} from "./events.schema.js";

// 007 EARS-1 pure contract logic — the МСК→instant fold, the closed transition
// map, and the create-request validation. Framework-free unit coverage that
// runs in the shared CI unit job (no infra), complementing the API e2e.

/**
 * Realistic provider-scoped embed refs (EARS-3, #665, #1134): YouTube = the
 * 11-char video id (`youtu.be/<id>`); Rutube = the 32-char lowercase-hex video id
 * (`rutube.ru/video/<id>/`); VK = the `oid_id_hash` triple (oid may be negative
 * for a community, hash = mandatory non-derivable access hash, from VK's export
 * dialog); CDNVideo = the FULL provisioned Aloha-player URL (host-allowlisted to
 * `playercdn.cdnvideo.ru/aloha/players/`, no bare stream id exists — §1134).
 */
const VALID_EMBED_REFS: Record<(typeof STREAM_PROVIDERS)[number], string> = {
  rutube: "caafe83ff1c6ed38d394635b83ece578",
  youtube: "dQw4w9WgXcQ",
  vk: "-9944999_456239622_5ee41bc00ebc765a",
  cdnvideo:
    "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=kcta544ubo&plid=c263cdf6-253e-400b-a008-d1775d3ee190",
  kinescope: "5b2f8a3c-1d4e-4f60-9a7b-8c9d0e1f2a3b",
};
describe("007 events schema", () => {
  it("EARS-22: admin event search is a strict paged server contract", () => {
    expect(
      EventAdminListQuerySchema.parse({
        page: "2",
        pageSize: "25",
        q: "  Кардио  ",
      }),
    ).toEqual({ page: 2, pageSize: 25, q: "Кардио" });
    expect(
      EventAdminListQuerySchema.safeParse({ pageSize: "101" }).success,
    ).toBe(false);
    expect(
      EventAdminListQuerySchema.safeParse({ status: "draft" }).success,
    ).toBe(false);
  });

  it("007 EARS-14: the admin event list takes one sort column + direction, a state and a Moscow-day period, still strict", () => {
    expect(
      EventAdminListQuerySchema.parse({
        sort: "startsAt",
        dir: "desc",
        state: "published",
        startsFrom: "2026-03-02",
        startsTo: "2026-03-02",
      }),
    ).toEqual({
      page: 1,
      pageSize: 20,
      sort: "startsAt",
      dir: "desc",
      state: "published",
      startsFrom: "2026-03-02",
      startsTo: "2026-03-02",
    });
    for (const sort of EVENT_ADMIN_LIST_SORT_KEYS) {
      for (const dir of ["asc", "desc"] as const) {
        expect(EventAdminListQuerySchema.safeParse({ sort, dir }).success).toBe(
          true,
        );
      }
    }
    expect(EVENT_ADMIN_LIST_SORT_KEYS).toEqual([
      "startsAt",
      "title",
      "school",
      "state",
    ]);
    // Every lifecycle state, the legacy `in_archive` included, is a filter value.
    for (const state of EVENT_LIFECYCLE_STATES) {
      expect(EventAdminListQuerySchema.safeParse({ state }).success).toBe(true);
    }
    // No `sort` and no `dir` parse to absent — the repository reads that as the
    // picker order (title ascending), never as the list screen's date default.
    const bare = EventAdminListQuerySchema.parse({});
    expect(bare.sort).toBeUndefined();
    expect(bare.dir).toBeUndefined();
    for (const bad of [
      { sort: "duration" },
      { dir: "up" },
      { state: "archived" },
      { startsFrom: "02.03.2026" },
      { startsTo: "2026-02-30" },
      // An inverted period is a caller error, not an empty page.
      { startsFrom: "2026-03-03", startsTo: "2026-03-02" },
      // The new params are part of the strict contract, not a loosening of it.
      { sort: "title", order: "asc" },
    ]) {
      expect(EventAdminListQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  describe("mskLocalToInstant (EARS-1/EARS-10 — one canonical instant)", () => {
    it("folds a МСК wall-clock into the UTC instant (UTC+3, no DST)", () => {
      expect(mskLocalToInstant("2026-07-17T19:00").toISOString()).toBe(
        "2026-07-17T16:00:00.000Z",
      );
    });

    it("folds a midnight-crossing МСК time back a day in UTC", () => {
      expect(mskLocalToInstant("2026-01-01T01:30").toISOString()).toBe(
        "2025-12-31T22:30:00.000Z",
      );
    });

    it("rejects a non-МСК-wall-clock string", () => {
      expect(() => mskLocalToInstant("17.07.2026 19:00")).toThrow();
    });
  });

  describe("lifecycle transitions (EARS-7 / 014 EARS-23 — two closed forward sets)", () => {
    it("EARS-7: the platform machine offers only the forward moves of the closed set", () => {
      expect(validTransitions("draft", "platform")).toEqual([
        "published",
        "cancelled",
      ]);
      // 014 EARS-23: `published` has exactly ONE forward move again. The
      // `published → ended` MarkEventEnded short-circuit is GONE — an эфир the
      // platform never hosted is a `legacy` event on its own machine, not a
      // platform event taking a shortcut through this one.
      // 007 EARS-17 adds the cancel edge beside it.
      expect(validTransitions("published", "platform")).toEqual([
        "live",
        "cancelled",
      ]);
      expect(validTransitions("live", "platform")).toEqual(["ended"]);
      expect(validTransitions("ended", "platform")).toEqual(["hidden"]);
      expect(validTransitions("hidden", "platform")).toEqual([]);
    });

    it("014 EARS-23: `in_archive` is unreachable on the platform machine — it is machine 2's state", () => {
      expect(validTransitions("in_archive", "platform")).toEqual([]);
      for (const from of EVENT_LIFECYCLE_STATES) {
        expect(validTransitions(from, "platform")).not.toContain("in_archive");
      }
    });

    it("014 EARS-23: the legacy machine is exactly the two-state archive toggle", () => {
      // 014-design §3.1, the owner's shape verbatim: «два состояния —
      // "Архивирован" (отображается в Архиве) и "Скрыто"».
      expect(validTransitions("hidden", "legacy")).toEqual(["in_archive"]);
      expect(validTransitions("in_archive", "legacy")).toEqual(["hidden"]);
    });

    it("014 EARS-27: every 007 state is a dead end on the legacy machine — a legacy эфир has no room to open", () => {
      for (const from of [
        "draft",
        "published",
        "live",
        "ended",
        "cancelled",
      ] as const) {
        expect(validTransitions(from, "legacy")).toEqual([]);
      }
    });

    it("never offers a backward move or an unpublish, on either machine", () => {
      const all = Object.values(LIFECYCLE_TRANSITIONS).flatMap((machine) =>
        Object.values(machine).flat(),
      );
      expect(all).not.toContain("draft"); // nothing transitions back to draft
    });
  });

  describe("007 EARS-17 — CancelEvent and the terminal `cancelled` state", () => {
    it("007 EARS-17: the platform machine holds exactly the six edges, cancel from draft and published only", () => {
      const edges = Object.entries(LIFECYCLE_TRANSITIONS.platform).flatMap(
        ([from, tos]) => tos.map((to) => `${from}→${to}`),
      );
      expect(edges.sort()).toEqual(
        [
          "draft→published",
          "draft→cancelled",
          "published→live",
          "published→cancelled",
          "live→ended",
          "ended→hidden",
        ].sort(),
      );
      // Terminal: no exit, and no started broadcast is cancelled.
      expect(validTransitions("cancelled", "platform")).toEqual([]);
      expect(canTransition("live", "cancelled", "platform")).toBe(false);
      expect(canTransition("ended", "cancelled", "platform")).toBe(false);
      expect(canTransition("hidden", "cancelled", "platform")).toBe(false);
    });

    it("007 EARS-17: the legacy machine never reaches `cancelled`", () => {
      for (const from of EVENT_LIFECYCLE_STATES) {
        expect(canTransition(from, "cancelled", "legacy")).toBe(false);
      }
      expect(validTransitions("cancelled", "legacy")).toEqual([]);
    });

    it("007 EARS-17: the generic transition body refuses `cancelled` as a target", () => {
      expect(
        TransitionEventRequestSchema.safeParse({ to: "cancelled" }).success,
      ).toBe(false);
      expect(
        TransitionEventRequestSchema.safeParse({ to: "published" }).success,
      ).toBe(true);
    });

    it("007 EARS-17: the cancel body requires exactly one category of the closed set", () => {
      for (const reason of EVENT_CANCELLATION_REASONS) {
        expect(CancelEventRequestSchema.safeParse({ reason }).success).toBe(
          true,
        );
      }
      expect([...EVENT_CANCELLATION_REASONS]).toEqual([
        "moved",
        "partner",
        "speaker",
        "other",
      ]);
      expect(CancelEventRequestSchema.safeParse({}).success).toBe(false);
      expect(
        CancelEventRequestSchema.safeParse({ reason: "weather" }).success,
      ).toBe(false);
      // Strict: a stray key (e.g. a target state) is refused.
      expect(
        CancelEventRequestSchema.safeParse({ reason: "other", to: "draft" })
          .success,
      ).toBe(false);
    });

    it("007 EARS-17: the public text is trimmed, at most 1000 characters, a blank text read as none", () => {
      expect(
        CancelEventRequestSchema.parse({
          reason: "speaker",
          publicText: "  Спикер заболел.  ",
        }).publicText,
      ).toBe("Спикер заболел.");
      expect(
        CancelEventRequestSchema.parse({ reason: "speaker", publicText: "   " })
          .publicText,
      ).toBeUndefined();
      expect(
        CancelEventRequestSchema.safeParse({
          reason: "speaker",
          publicText: "я".repeat(1000),
        }).success,
      ).toBe(true);
      expect(
        CancelEventRequestSchema.safeParse({
          reason: "speaker",
          publicText: "я".repeat(1001),
        }).success,
      ).toBe(false);
    });

    it("007 EARS-17: the category never reaches a public read", () => {
      // `cancelled` is not a publicly reachable state on this slice, and the
      // public page shape is an allow-list that names no category field.
      expect(isPubliclyReachable("cancelled")).toBe(false);
    });
  });

  describe("canTransition (EARS-7 — the closed-set guard predicate)", () => {
    it("EARS-7.1: permits exactly the legal forward moves", () => {
      expect(canTransition("draft", "published", "platform")).toBe(true);
      expect(canTransition("published", "live", "platform")).toBe(true);
      expect(canTransition("live", "ended", "platform")).toBe(true);
      expect(canTransition("ended", "hidden", "platform")).toBe(true);
    });

    it("EARS-7.2: refuses every skip-forward move", () => {
      expect(canTransition("draft", "live", "platform")).toBe(false);
      expect(canTransition("draft", "ended", "platform")).toBe(false);
      expect(canTransition("draft", "hidden", "platform")).toBe(false);
      // 014 EARS-23 — `published → ended` is a skip-forward move again: the
      // MarkEventEnded edge is gone, and CloseRoom from `live` is the only
      // command that lands on `ended`.
      expect(canTransition("published", "ended", "platform")).toBe(false);
      expect(canTransition("published", "hidden", "platform")).toBe(false);
      expect(canTransition("live", "hidden", "platform")).toBe(false);
    });

    it("EARS-7.3: refuses every backward move (no unpublish, no reopen)", () => {
      expect(canTransition("published", "draft", "platform")).toBe(false); // no unpublish
      expect(canTransition("live", "published", "platform")).toBe(false);
      expect(canTransition("ended", "live", "platform")).toBe(false);
      expect(canTransition("hidden", "ended", "platform")).toBe(false);
      expect(canTransition("hidden", "published", "platform")).toBe(false); // no reopen
      expect(canTransition("hidden", "draft", "platform")).toBe(false);
    });

    it("EARS-7.4: refuses a self-transition from every state, on either machine", () => {
      for (const s of EVENT_LIFECYCLE_STATES) {
        expect(canTransition(s, s, "platform")).toBe(false);
        expect(canTransition(s, s, "legacy")).toBe(false);
      }
    });

    it("EARS-7.5: agrees with validTransitions across the whole matrix, on either machine", () => {
      for (const origin of EVENT_ORIGINS) {
        for (const from of EVENT_LIFECYCLE_STATES) {
          for (const to of EVENT_LIFECYCLE_STATES) {
            expect(canTransition(from, to, origin)).toBe(
              validTransitions(from, origin).includes(to),
            );
          }
        }
      }
    });

    it("014 EARS-27: MUTUAL EXCLUSION is a property of the map — no edge is legal on both machines", () => {
      // A broadcast command on a `legacy` event and a legacy command on a
      // `platform` event are both simply ABSENT edges, not a guard bolted on
      // beside the map (014-design §3.1).
      for (const from of EVENT_LIFECYCLE_STATES) {
        for (const to of EVENT_LIFECYCLE_STATES) {
          expect(
            canTransition(from, to, "platform") &&
              canTransition(from, to, "legacy"),
          ).toBe(false);
        }
      }
      expect(canTransition("hidden", "in_archive", "platform")).toBe(false);
      expect(canTransition("live", "ended", "legacy")).toBe(false);
    });
  });

  describe("isStreamConfigurable (007 EARS-32 — the one rule of the 409 and of the form)", () => {
    it("007 EARS-32: a platform event takes a stream in draft, published and live, a legacy one never", () => {
      const allowed = (origin: "platform" | "legacy") =>
        EVENT_LIFECYCLE_STATES.filter((state) =>
          isStreamConfigurable(state, origin),
        );
      expect(allowed("platform")).toEqual(["draft", "published", "live"]);
      expect(allowed("legacy")).toEqual([]);
    });
  });

  describe("UpdateEventRequestSchema origin rejection (014 EARS-23)", () => {
    // The `origin: z.never().optional()` declaration was pinned only by an
    // INFERRED type (#1815 review). A type assertion cannot tell «rejected» from
    // «stripped», and stripping is the one outcome 014 EARS-23 rules out: a
    // caller who reads a 200 believes the discriminator moved. These rows assert
    // the runtime behaviour.
    const body = { title: "Обновлённый заголовок" };

    it("014 EARS-23: an update body carrying `origin` fails to parse, on either value", () => {
      for (const origin of EVENT_ORIGINS) {
        const result = UpdateEventRequestSchema.safeParse({ ...body, origin });
        expect(result.success, `origin: ${origin} must be refused`).toBe(false);
      }
    });

    it("014 EARS-23: the otherwise-identical body without `origin` parses", () => {
      const result = UpdateEventRequestSchema.safeParse(body);
      expect(result.success).toBe(true);
      // …and the key is absent from the parsed output, so no update path can
      // read a discriminator off it by accident.
      expect(result.success && "origin" in result.data).toBe(false);
    });
  });

  describe("isPubliclyReachable (004 EARS-6 — the non-public visibility policy)", () => {
    it("EARS-6: a draft is the sole non-publicly-reachable state (page → not-found)", () => {
      expect(isPubliclyReachable("draft")).toBe(false);
    });

    it("EARS-6: published / live / ended / hidden / in_archive are all publicly reachable", () => {
      expect(isPubliclyReachable("published")).toBe(true);
      expect(isPubliclyReachable("live")).toBe(true);
      expect(isPubliclyReachable("ended")).toBe(true);
      // 014 EARS-23 — an archived legacy эфир is exactly what the public archive
      // is FOR: its page carries the published recording.
      expect(isPubliclyReachable("in_archive")).toBe(true);
      // A hidden direct link resolves to the EARS-5 notice body, never a 404 —
      // so it is reachable (the render differs, the reachability does not).
      expect(isPubliclyReachable("hidden")).toBe(true);
    });

    it("EARS-6: the predicate is derived from the PUBLIC_EVENT_STATES allow-list (not a draft denylist)", () => {
      // Any state added to the machine is not-found BY DEFAULT until it is added
      // to the public allow-list — the structural guard the denylist form lacked.
      for (const s of EVENT_LIFECYCLE_STATES) {
        expect(isPubliclyReachable(s)).toBe(
          (PUBLIC_EVENT_STATES as readonly string[]).includes(s),
        );
      }
    });
  });

  describe("isPublicEventPageReachable (004 EARS-20 — a cancelled event by the state it left)", () => {
    it("EARS-20: an event cancelled from published has a public page; one cancelled from draft does not", () => {
      expect(
        isPublicEventPageReachable({
          state: "cancelled",
          cancelledFrom: "published",
        }),
      ).toBe(true);
      expect(
        isPublicEventPageReachable({
          state: "cancelled",
          cancelledFrom: "draft",
        }),
      ).toBe(false);
      // A malformed cancelled row (no left state) is not public — fail closed.
      expect(
        isPublicEventPageReachable({ state: "cancelled", cancelledFrom: null }),
      ).toBe(false);
    });

    it("EARS-20: the page gate and the listing slot (EARS-21) share isPublicCancelled", () => {
      for (const cancelledFrom of ["published", "draft", null] as const) {
        expect(
          isPublicEventPageReachable({ state: "cancelled", cancelledFrom }),
        ).toBe(isPublicCancelled({ state: "cancelled", cancelledFrom }));
      }
      // Only a `cancelled` row can be a public cancelled one.
      for (const s of EVENT_LIFECYCLE_STATES.filter((x) => x !== "cancelled")) {
        expect(
          isPublicCancelled({ state: s, cancelledFrom: "published" }),
        ).toBe(false);
      }
    });

    it("EARS-20: every other state answers exactly as isPubliclyReachable", () => {
      for (const s of EVENT_LIFECYCLE_STATES.filter((x) => x !== "cancelled")) {
        expect(
          isPublicEventPageReachable({ state: s, cancelledFrom: null }),
        ).toBe(isPubliclyReachable(s));
      }
    });

    it("EARS-20: the public cancellation shape refuses the reason category and the left state", () => {
      const ok = { publicText: null, replacement: null };
      expect(PublicEventCancellationSchema.safeParse(ok).success).toBe(true);
      expect(
        PublicEventCancellationSchema.safeParse({ ...ok, reason: "partner" })
          .success,
      ).toBe(false);
      expect(
        PublicEventCancellationSchema.safeParse({ ...ok, from: "published" })
          .success,
      ).toBe(false);
    });
  });

  describe("TransitionEventRequestSchema (EARS-7 — the transition command body)", () => {
    it("accepts a target from the closed state enum", () => {
      expect(TransitionEventRequestSchema.parse({ to: "published" }).to).toBe(
        "published",
      );
    });

    it("rejects a target outside the closed enum", () => {
      expect(
        TransitionEventRequestSchema.safeParse({ to: "cancelled" }).success,
      ).toBe(false);
      expect(TransitionEventRequestSchema.safeParse({}).success).toBe(false);
    });
  });

  describe("CreateEventRequestSchema (EARS-1 — full field set)", () => {
    // 012 EARS-24 (#1607): the speaker line-up is no longer part of the event
    // write body — it is edited as `event_experts` links — so the full field
    // set no longer carries one.
    const base = {
      title: "Актуальная терапия",
      school: "Кардиология",
      startsAtMsk: "2026-07-17T19:00",
      durationMin: 90,
      specialties: ["cardiology"],
      kindId: "6f0f6a1c-0e5a-4d6a-9f2b-6a1c0e5a4d6a",
      audience: "doctors",
    };

    it("accepts a valid full-field payload and defaults optionals", () => {
      const parsed = CreateEventRequestSchema.parse(base);
      expect(parsed.description).toBe("");
      expect(parsed.title).toBe("Актуальная терапия");
      expect(parsed.participationFormat).toBe("online");
    });

    it("007 EARS-12: create carries the boolean «Скрыть число записавшихся», default on (#3479)", () => {
      expect(CreateEventRequestSchema.parse(base).hideSignUpCount).toBe(true);
      expect(
        CreateEventRequestSchema.parse({ ...base, hideSignUpCount: false })
          .hideSignUpCount,
      ).toBe(false);
      expect(
        CreateEventRequestSchema.safeParse({ ...base, hideSignUpCount: "yes" })
          .success,
      ).toBe(false);
    });

    it("007 EARS-12: update sets the option only when the key is present — an omitted key leaves it", () => {
      expect(UpdateEventRequestSchema.parse({})).not.toHaveProperty(
        "hideSignUpCount",
      );
      expect(
        UpdateEventRequestSchema.parse({ hideSignUpCount: false })
          .hideSignUpCount,
      ).toBe(false);
      expect(
        UpdateEventRequestSchema.safeParse({ hideSignUpCount: null }).success,
      ).toBe(false);
    });

    it("007 EARS-13: create carries the boolean «Показывать зрителям число участников», default off", () => {
      expect(CreateEventRequestSchema.parse(base).showPresenceCount).toBe(
        false,
      );
      expect(
        CreateEventRequestSchema.parse({ ...base, showPresenceCount: true })
          .showPresenceCount,
      ).toBe(true);
      expect(
        CreateEventRequestSchema.safeParse({
          ...base,
          showPresenceCount: "yes",
        }).success,
      ).toBe(false);
    });

    it("007 EARS-13: update sets «Показывать зрителям число участников» only when the key is present — an omitted key leaves it", () => {
      expect(UpdateEventRequestSchema.parse({})).not.toHaveProperty(
        "showPresenceCount",
      );
      expect(
        UpdateEventRequestSchema.parse({ showPresenceCount: true })
          .showPresenceCount,
      ).toBe(true);
      expect(
        UpdateEventRequestSchema.safeParse({ showPresenceCount: null }).success,
      ).toBe(false);
    });

    it("012 EARS-26: create requires exactly one kind id — missing or non-uuid is refused", () => {
      const { kindId: _omit, ...withoutKind } = base;
      expect(CreateEventRequestSchema.safeParse(withoutKind).success).toBe(
        false,
      );
      expect(
        CreateEventRequestSchema.safeParse({ ...base, kindId: "Вебинар" })
          .success,
      ).toBe(false);
    });

    it("012 EARS-29: create requires one audience doctors | experts — missing or unknown is refused", () => {
      const { audience: _omit, ...withoutAudience } = base;
      expect(CreateEventRequestSchema.safeParse(withoutAudience).success).toBe(
        false,
      );
      expect(
        CreateEventRequestSchema.safeParse({ ...base, audience: "pharma" })
          .success,
      ).toBe(false);
      expect(
        CreateEventRequestSchema.parse({ ...base, audience: "experts" })
          .audience,
      ).toBe("experts");
    });

    it("rejects a malformed МСК datetime", () => {
      expect(
        CreateEventRequestSchema.safeParse({
          ...base,
          startsAtMsk: "2026-07-17 19:00",
        }).success,
      ).toBe(false);
    });

    it("rejects a non-positive duration", () => {
      expect(
        CreateEventRequestSchema.safeParse({ ...base, durationMin: 0 }).success,
      ).toBe(false);
    });

    it("007 EARS-27: in person the time is a start and an end; online and hybrid a start in МСК and minutes; the other pair is refused", () => {
      const refused = (event: object) =>
        (
          CreateEventRequestSchema.safeParse({ ...base, ...event }).error
            ?.issues ?? []
        ).map((issue) => {
          const { reason } =
            (issue as { params?: { reason?: string } }).params ?? {};
          return `${issue.path.join(".")}: ${reason ?? issue.code}`;
        });
      const inPerson = {
        participationFormat: "offline",
        startsAtMsk: undefined,
        durationMin: undefined,
        startsAtLocal: "2027-04-23T10:00",
        endsAtLocal: "2027-04-24T18:00",
      };
      expect(refused(inPerson)).toEqual([]);
      expect(refused({ ...inPerson, endsAtLocal: undefined })).toEqual([
        "endsAtLocal: required",
      ]);
      expect(refused({ ...inPerson, durationMin: 1920 })).toContain(
        "durationMin: too_big",
      );
      expect(refused({ ...inPerson, durationMin: 90 })).toEqual([
        "durationMin: format",
      ]);
      for (const participationFormat of ["online", "hybrid"]) {
        const event = { participationFormat };
        expect(refused(event)).toEqual([]);
        expect(refused({ ...event, durationMin: undefined })).toEqual([
          "durationMin: required",
        ]);
        expect(refused({ ...event, endsAtLocal: "2027-04-24T18:00" })).toEqual([
          "endsAtLocal: format",
        ]);
        expect(refused({ ...event, durationMin: 1440 })).toEqual([]);
        expect(refused({ ...event, durationMin: 1500 })).toEqual([
          "durationMin: too_big",
        ]);
      }
    });

    it("012 EARS-24: create/update refuse the free-text speakers field", () => {
      // The cutover release (#1607) removed the free-text list from the event
      // contract: speakers are `event_experts` links only. The object schemas
      // STRIP unknown keys rather than throwing, so the assertion is that the
      // key cannot survive a parse — on create, on update, and on the admin
      // read DTO — and that it is absent from the generated OpenAPI document,
      // which is what an SDK consumer actually sees.
      const created = CreateEventRequestSchema.parse({
        ...base,
        speakers: [{ name: "Иванов И.И.", regalia: "д.м.н." }],
      }) as Record<string, unknown>;
      expect("speakers" in created).toBe(false);

      const updated = UpdateEventRequestSchema.parse({
        speakers: [{ name: "Иванов И.И.", regalia: "д.м.н." }],
      }) as Record<string, unknown>;
      expect(updated).toEqual({});

      const raw = readFileSync(
        new URL("../../../api-client/openapi.snapshot.json", import.meta.url),
        "utf8",
      );
      // Guard against a vacuous pass: the document must really be the event API.
      expect(raw).toContain("/v1/admin/events");
      // `regalia` is the free-text entry's distinguishing key and belongs to no
      // other contract — its absence is the field's absence from the SDK.
      expect(raw).not.toContain("regalia");
    });
  });

  describe("ConfigureStreamRequestSchema (EARS-3 — explicit closed provider enum)", () => {
    it("EARS-3: the closed provider set is exactly rutube | youtube | vk | cdnvideo | kinescope (no additive drift)", () => {
      // Locks the enum — extending it is a deliberate additive migration
      // (rutube/youtube wave 1, owner decision 2026-07-06; vk/cdnvideo #1134),
      // never a silent widening. The DB `stream_provider` enum + the admin
      // `providers.*` catalog mirror this exact set.
      expect([...STREAM_PROVIDERS]).toEqual([
        "rutube",
        "youtube",
        "vk",
        "cdnvideo",
        "kinescope",
      ]);
      // 024 EARS-44: `kinescope` is written only by a done handoff, never typed.
      expect([...TYPED_STREAM_PROVIDERS]).toEqual([
        "rutube",
        "youtube",
        "vk",
        "cdnvideo",
      ]);
    });

    it("EARS-3: refuses a typed kinescope source on provider (024 EARS-44: only a done handoff writes one)", () => {
      const result = ConfigureStreamRequestSchema.safeParse({
        provider: "kinescope",
        embedRef: "5b2f8a3c-1d4e-4f60-9a7b-8c9d0e1f2a3b",
      });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path).toEqual(["provider"]);
    });

    it("EARS-3: accepts each provider from the closed enum + a realistic provider-scoped id", () => {
      for (const provider of TYPED_STREAM_PROVIDERS) {
        const embedRef = VALID_EMBED_REFS[provider];
        const parsed = ConfigureStreamRequestSchema.parse({
          provider,
          embedRef,
        });
        expect(parsed.provider).toBe(provider);
        expect(parsed.embedRef).toBe(embedRef);
      }
    });

    it("EARS-3: rejects a provider outside the closed enum (unknown provider)", () => {
      expect(
        ConfigureStreamRequestSchema.safeParse({
          provider: "vimeo",
          embedRef: "abc123",
        }).success,
      ).toBe(false);
      // The provider is explicit — a missing provider is never inferred.
      expect(
        ConfigureStreamRequestSchema.safeParse({ embedRef: "abc123" }).success,
      ).toBe(false);
    });

    it("EARS-3: rejects an empty embed reference and trims surrounding space", () => {
      expect(
        ConfigureStreamRequestSchema.safeParse({
          provider: "rutube",
          embedRef: "   ",
        }).success,
      ).toBe(false);
      expect(
        ConfigureStreamRequestSchema.parse({
          provider: "youtube",
          embedRef: "  dQw4w9WgXcQ  ",
        }).embedRef,
      ).toBe("dQw4w9WgXcQ");
    });

    it("EARS-3: rejects a garbage embed reference matching no provider id shape (Stage-B «ччсапп», #665)", () => {
      // The owner's Stage-B repro: a keyboard-mash Cyrillic token sailed through
      // the loose bounded-string rule and was persisted with a success banner.
      // The per-provider shape refuses it with a structured `custom` issue on the
      // `embedRef` path carrying `params.shape = <provider>`, which the admin
      // resolver renders as the provider-specific RU message.
      for (const provider of TYPED_STREAM_PROVIDERS) {
        const result = ConfigureStreamRequestSchema.safeParse({
          provider,
          embedRef: "ччсапп",
        });
        expect(
          result.success,
          `garbage id must be refused for ${provider}`,
        ).toBe(false);
        const issue = result.success ? undefined : result.error.issues[0];
        expect(issue?.code).toBe("custom");
        expect(issue?.path).toEqual(["embedRef"]);
        expect((issue as { params?: { shape?: string } })?.params).toEqual({
          shape: provider,
        });
      }
    });

    it("EARS-3: rejects a cross-provider id (a YouTube id is not a Rutube id and vice versa)", () => {
      expect(
        ConfigureStreamRequestSchema.safeParse({
          provider: "rutube",
          embedRef: VALID_EMBED_REFS.youtube,
        }).success,
      ).toBe(false);
      expect(
        ConfigureStreamRequestSchema.safeParse({
          provider: "youtube",
          embedRef: VALID_EMBED_REFS.rutube,
        }).success,
      ).toBe(false);
    });

    it("EARS-3: the shape check reports ONE issue per problem — a base violation (empty/URL) is not doubled", () => {
      // An empty or URL-shaped value already fails the base EmbedRefSchema; the
      // per-provider shape refinement stays silent then, so each problem renders
      // exactly one message on the form.
      for (const embedRef of ["   ", "https://rutube.ru/video/abc123/"]) {
        const result = ConfigureStreamRequestSchema.safeParse({
          provider: "rutube",
          embedRef,
        });
        expect(result.success).toBe(false);
        const issues = result.success ? [] : result.error.issues;
        expect(issues).toHaveLength(1);
      }
    });

    it("EARS-3: rejects a URL-shaped embed reference (a provider-scoped id is never a URL)", () => {
      // The embed reference is a provider-scoped stream id — pasting the whole
      // share link is the legacy mistake (recon §5), refused at the boundary.
      for (const url of [
        "https://rutube.ru/video/abc123/",
        "http://youtu.be/dQw4w9WgXcQ",
        "www.youtube.com/watch?v=abc",
        "rutube://embed/xyz",
      ]) {
        expect(
          ConfigureStreamRequestSchema.safeParse({
            provider: "rutube",
            embedRef: url,
          }).success,
          `URL-shaped embedRef must be rejected: ${url}`,
        ).toBe(false);
      }
      // A bare provider-scoped id is still accepted.
      expect(
        ConfigureStreamRequestSchema.safeParse({
          provider: "youtube",
          embedRef: "dQw4w9WgXcQ",
        }).success,
      ).toBe(true);
    });

    it("EARS-3: vk accepts oid_id (hash OPTIONAL) or the oid_id_hash triple, rejects a malformed ref", () => {
      // VK's current «Встроить» dialog for a PUBLIC video returns
      // `video_ext.php?oid=<oid>&id=<id>&hd=3` — NO hash; the player renders from
      // oid+id alone (an arbitrary hash is ignored). Private/unlisted embeds still
      // carry the access hash. Both are valid — the hash is OPTIONAL
      // (#1134 rework, live-verified 2026-07-24). oid may be negative (community).
      for (const ref of [
        "-9944999_456239622", // public: bare oid_id, no hash (community / negative oid)
        "550870741_456239017", // public: bare oid_id (user / positive oid)
        "-9944999_456239622_5ee41bc00ebc765a", // private: full triple
        "550870741_456239017_94c2c100ea1976f9",
      ]) {
        expect(
          ConfigureStreamRequestSchema.safeParse({
            provider: "vk",
            embedRef: ref,
          }).success,
          `valid vk ref must be accepted: ${ref}`,
        ).toBe(true);
      }
      for (const ref of [
        "-9944999_456239622_", // trailing underscore / empty hash
        "-9944999_456239622_deadbeef", // hash present but too short (< 16 hex)
        "-9944999", // oid only, no id
        "abc_def", // non-numeric oid/id
      ]) {
        expect(
          ConfigureStreamRequestSchema.safeParse({
            provider: "vk",
            embedRef: ref,
          }).success,
          `malformed vk ref must be rejected: ${ref}`,
        ).toBe(false);
      }
    });

    it("EARS-3: cdnvideo accepts the allowlisted Aloha-player URL verbatim (both provisioned forms)", () => {
      // CDNVideo hands the customer a whole provisioned player URL — there is no
      // bare stream id (#1134). embedRef IS that URL, host-pinned to
      // `playercdn.cdnvideo.ru/aloha/players/`; the base URL-guard is waived for
      // this one provider (the recorded stored-URL exception, 006-design §3).
      for (const url of [
        "https://playercdn.cdnvideo.ru/aloha/players/iframe_moygorod_potok2_player.html",
        "https://playercdn.cdnvideo.ru/aloha/players/auto_player1.html?clid=kcta544ubo&plid=c263cdf6-253e-400b-a008-d1775d3ee190",
      ]) {
        expect(
          ConfigureStreamRequestSchema.safeParse({
            provider: "cdnvideo",
            embedRef: url,
          }).success,
          `allowlisted cdnvideo URL must be accepted: ${url}`,
        ).toBe(true);
      }
    });

    it("EARS-3: cdnvideo rejects a non-allowlisted host / http / off-path URL (SSRF-safety) with the shape issue", () => {
      // The allowlist is the SSRF guard: a mis-authored config can never point the
      // 006 room's iframe at an arbitrary origin. Each rejection carries the
      // structured `custom` + `params.shape = cdnvideo` the admin resolver renders.
      for (const url of [
        "https://evil.example.com/aloha/players/auto_player1.html", // wrong host
        "http://playercdn.cdnvideo.ru/aloha/players/auto_player1.html", // not https
        "https://playercdn.cdnvideo.ru/other/path.html", // off the /aloha/players/ prefix
        "https://player.cdnvideo.ru.evil.com/aloha/players/x.html", // host-suffix spoof
      ]) {
        const result = ConfigureStreamRequestSchema.safeParse({
          provider: "cdnvideo",
          embedRef: url,
        });
        expect(
          result.success,
          `non-allowlisted URL must be rejected: ${url}`,
        ).toBe(false);
        const issue = result.success ? undefined : result.error.issues[0];
        expect(issue?.code).toBe("custom");
        expect(issue?.path).toEqual(["embedRef"]);
        expect((issue as { params?: { shape?: string } })?.params).toEqual({
          shape: "cdnvideo",
        });
      }
    });
  });

  describe("UpdateEventRequestSchema (EARS-2 — partial edit, no defaults)", () => {
    it("EARS-2: an omitted field stays undefined (leaves the stored value) — no create defaults are applied", () => {
      const parsed = UpdateEventRequestSchema.parse({
        title: "Новое название",
      });
      expect(parsed.title).toBe("Новое название");
      // Unlike the create schema, omitted fields do NOT acquire ""/[] defaults —
      // an omitted key must leave the stored field untouched, not blank it.
      expect(parsed.description).toBeUndefined();
      expect(parsed.speakers).toBeUndefined();
      expect(parsed.specialties).toBeUndefined();
    });

    it("EARS-2: an empty payload is a valid no-op patch", () => {
      expect(UpdateEventRequestSchema.parse({})).toEqual({});
    });

    it("EARS-2 (#4609): a `partnerRef` key is dropped like any unknown key — partners are organisation links", () => {
      expect(
        UpdateEventRequestSchema.parse({ partnerRef: "sponsor:x" }),
      ).toEqual({});
    });

    it("EARS-2: a present field is validated (a non-МСК datetime / blank title is rejected)", () => {
      expect(
        UpdateEventRequestSchema.safeParse({ startsAtMsk: "17.07.2026 20:00" })
          .success,
      ).toBe(false);
      expect(UpdateEventRequestSchema.safeParse({ title: "" }).success).toBe(
        false,
      );
    });

    it("EARS-2: the lifecycle state is not an editable field (an edit is never a state reversal)", () => {
      // `state` is server-owned — it is not in the edit contract, so a client
      // cannot smuggle a state change (e.g. an unpublish) through UpdateEvent.
      expect(
        "state" in UpdateEventRequestSchema.parse({ state: "draft" }),
      ).toBe(false);
    });
  });
});

// 004 wave-2 month-calendar contract logic — the МСК month/year instant ranges,
// the query-param shapes, and the publish-safe month projections (requirements
// EARS-15/EARS-16, design §3/§4). Framework-free unit coverage complementing the
// month API e2e.
describe("004 month-calendar schema (EARS-15/EARS-16)", () => {
  describe("MONTH_BROADCAST_STATES (EARS-15 — publish-visible incl. past broadcasts)", () => {
    it("is exactly published/live/ended/in_archive — draft and hidden have no month projection", () => {
      // 014 EARS-23/26: an archived legacy эфир sits on the month grid beside a
      // platform `ended` one — «same tab, same card, same count» (014-design
      // §3.1). `hidden` is the withdrawn state on BOTH machines and stays off.
      expect([...MONTH_BROADCAST_STATES]).toEqual([
        "published",
        "live",
        "ended",
        "in_archive",
      ]);
      expect(MONTH_BROADCAST_STATES).not.toContain("draft");
      expect(MONTH_BROADCAST_STATES).not.toContain("hidden");
    });
  });

  describe("MONTH_PARAM / YEAR_PARAM (EARS-15/16 — boundary shapes, no baked message)", () => {
    it("accepts YYYY-MM with months 01..12 and rejects malformed / out-of-range", () => {
      for (const ok of ["2031-01", "2031-07", "2031-12"]) {
        expect(MONTH_PARAM.test(ok)).toBe(true);
      }
      for (const bad of [
        "2031-00",
        "2031-13",
        "2031-7",
        "31-07",
        "2031/07",
        "",
      ]) {
        expect(MONTH_PARAM.test(bad)).toBe(false);
      }
    });

    it("accepts a 4-digit year and rejects anything else", () => {
      expect(YEAR_PARAM.test("2031")).toBe(true);
      for (const bad of ["31", "20311", "2031-01", "abcd", ""]) {
        expect(YEAR_PARAM.test(bad)).toBe(false);
      }
    });
  });

  describe("mskMonthRange (EARS-15 — half-open МСК month range)", () => {
    it("folds YYYY-MM into МСК-midnight [start, next-month-start)", () => {
      const { start, end } = mskMonthRange("2031-07");
      // 2031-07-01T00:00:00+03:00 = 2031-06-30T21:00Z
      expect(start.toISOString()).toBe("2031-06-30T21:00:00.000Z");
      expect(end.toISOString()).toBe("2031-07-31T21:00:00.000Z");
    });

    it("rolls December to the next calendar year", () => {
      const { start, end } = mskMonthRange("2031-12");
      expect(start.toISOString()).toBe("2031-11-30T21:00:00.000Z");
      expect(end.toISOString()).toBe("2031-12-31T21:00:00.000Z");
    });

    it("classifies a UTC instant near the МСК boundary into the right month", () => {
      // 2031-07-31T21:30:00Z = 2031-08-01T00:30 МСК → belongs to AUGUST, not July.
      const boundary = new Date("2031-07-31T21:30:00.000Z");
      const july = mskMonthRange("2031-07");
      const august = mskMonthRange("2031-08");
      const inRange = (r: { start: Date; end: Date }) =>
        boundary >= r.start && boundary < r.end;
      expect(inRange(july)).toBe(false);
      expect(inRange(august)).toBe(true);
    });

    it("throws RangeError on a malformed month", () => {
      expect(() => mskMonthRange("2031-13")).toThrow(RangeError);
      expect(() => mskMonthRange("nope")).toThrow(RangeError);
    });
  });

  describe("mskYearRange (EARS-16 — half-open МСК year range)", () => {
    it("folds YYYY into МСК-midnight [Jan-1, next-Jan-1)", () => {
      const { start, end } = mskYearRange("2031");
      expect(start.toISOString()).toBe("2030-12-31T21:00:00.000Z");
      expect(end.toISOString()).toBe("2031-12-31T21:00:00.000Z");
    });

    it("throws RangeError on a malformed year", () => {
      expect(() => mskYearRange("31")).toThrow(RangeError);
    });
  });

  describe("MonthBroadcastEntrySchema (EARS-15 — thin publish-safe allow-list)", () => {
    const valid = {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "achilles-2031-07",
      title: "Пластика ахиллова сухожилия",
      school: "Школа травматологии",
      startsAt: "2031-07-10T09:00:00.000Z",
      state: "ended" as const,
      participationFormat: "online" as const,
      venueCity: null,
      venueTimeZone: null,
    };

    it("accepts a well-formed entry with a publish-visible state", () => {
      expect(MonthBroadcastEntrySchema.parse(valid)).toEqual(valid);
    });

    it("rejects draft/hidden — they have no month projection", () => {
      expect(
        MonthBroadcastEntrySchema.safeParse({ ...valid, state: "draft" })
          .success,
      ).toBe(false);
      expect(
        MonthBroadcastEntrySchema.safeParse({ ...valid, state: "hidden" })
          .success,
      ).toBe(false);
    });

    it("strips any extra internal field — the allow-list is closed", () => {
      const parsed = MonthBroadcastEntrySchema.parse({
        ...valid,
        partnerRef: "sponsor:acme",
        description: "leak",
        speakers: [{ name: "x" }],
      }) as Record<string, unknown>;
      expect(Object.keys(parsed).sort()).toEqual(
        [
          "id",
          "participationFormat",
          "school",
          "slug",
          "startsAt",
          "state",
          "title",
          "venueCity",
          "venueTimeZone",
        ].sort(),
      );
    });
  });

  describe("MonthlyEventCountsSchema (EARS-16 — exactly 12 rows)", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      count: 0,
    }));

    it("accepts exactly 12 rows and rejects a short list", () => {
      expect(MonthlyEventCountsSchema.parse(twelve)).toHaveLength(12);
      expect(
        MonthlyEventCountsSchema.safeParse(twelve.slice(0, 11)).success,
      ).toBe(false);
    });

    it("rejects a negative count or an out-of-range month", () => {
      const bad = twelve.map((r) => ({ ...r }));
      bad[0] = { month: 1, count: -1 };
      expect(MonthlyEventCountsSchema.safeParse(bad).success).toBe(false);
      const badMonth = twelve.map((r) => ({ ...r }));
      badMonth[0] = { month: 13, count: 0 };
      expect(MonthlyEventCountsSchema.safeParse(badMonth).success).toBe(false);
    });
  });
});

describe("#2612 — the specialties of an event for doctors", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const reasons = (links: unknown) => {
    const result = EventSpecialtyLinksInputSchema.safeParse(links);
    return result.success
      ? []
      : result.error.issues.map((issue) =>
          issue.code === "custom" ? issue.params?.reason : issue.code,
        );
  };

  it("007 EARS-1: an empty set and an ordered set with one primary are accepted, ids in lower case", () => {
    expect(reasons([])).toEqual([]);
    expect(
      EventSpecialtyLinksInputSchema.parse([
        { specialtyId: A.toUpperCase(), isPrimary: false },
        { specialtyId: B, isPrimary: true },
      ]).map((link) => link.specialtyId),
    ).toEqual([A, B]);
  });

  it("007 EARS-1: a repeated specialty and any number of primary marks but one are refused by name", () => {
    expect(
      reasons([
        { specialtyId: A, isPrimary: true },
        { specialtyId: A.toUpperCase(), isPrimary: false },
      ]),
    ).toEqual(["duplicate"]);
    expect(reasons([{ specialtyId: A, isPrimary: false }])).toEqual([
      "primary",
    ]);
    expect(
      reasons([
        { specialtyId: A, isPrimary: true },
        { specialtyId: B, isPrimary: true },
      ]),
    ).toEqual(["primary"]);
  });
});
