import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EVENT_LIFECYCLE_STATES, validTransitions } from "@ds/schemas";
import { taxonomyErrorKey } from "./taxonomy-errors";
import type { EventLifecycleState } from "@ds/schemas";
import {
  REFUSAL_DISMISS_MS,
  actionsFor,
  lifecycleBarContent,
  lifecycleCommandRequest,
  lifecycleErrorOutcome,
  lifecycleSignature,
  stateLabelKey,
  lifecycleSteps,
  lifecycleHintKey,
  transitionConfirmation,
  cancelConfirmReady,
  cancelRequestBody,
  cancellationReasonKey,
} from "./lifecycle";

/**
 * 007 EARS-7 / EARS-9 — the admin lifecycle-action derivation. The admin UI
 * offers ONLY the transitions valid from the current state, and it derives that
 * offer from the SAME closed map (`@ds/schemas` `validTransitions`) the
 * server-side guard enforces — so a UI offer the API would refuse can never be
 * constructed. These assert the derivation is faithful and that the terminal
 * state offers nothing.
 *
 * These rows are about the `platform` machine (feature 007), so every
 * `validTransitions` call here passes `"platform"` explicitly — the schema
 * requires the origin and refuses to guess one. The `legacy` machine 014 EARS-23
 * added now shares the same table and derivation; its rows live in the 014
 * EARS-25/27 block at the end of this file.
 */
describe("007 EARS-7 admin lifecycle action derivation", () => {
  it("EARS-7: maps each legal forward edge to its named command in state order", () => {
    // 007 EARS-18 — «Отменить мероприятие» stands beside the forward action of
    // a draft / published event (the server lists the forward edge first).
    expect(
      actionsFor("draft", validTransitions("draft", "platform")).map(
        (a) => a.command,
      ),
    ).toEqual(["publish", "cancel"]);
    expect(
      actionsFor("published", validTransitions("published", "platform")).map(
        (a) => a.command,
      ),
    ).toEqual(["open", "cancel"]);
    expect(
      actionsFor("live", validTransitions("live", "platform")).map(
        (a) => a.command,
      ),
    ).toEqual(["close"]);
    expect(
      actionsFor("ended", validTransitions("ended", "platform")).map(
        (a) => a.command,
      ),
    ).toEqual(["hide"]);
  });

  it("EARS-7: a terminal hidden event offers no lifecycle action", () => {
    expect(
      actionsFor("hidden", validTransitions("hidden", "platform")),
    ).toEqual([]);
  });

  it("EARS-7: each derived action targets exactly the schema-legal next state", () => {
    const states: EventLifecycleState[] = [
      "draft",
      "published",
      "live",
      "ended",
      "hidden",
    ];
    for (const from of states) {
      const legal = validTransitions(from, "platform");
      const offered = actionsFor(from, legal).map((a) => a.to);
      // The offer is exactly the server's legal set — no extra, no missing —
      // `cancelled` included since 007 EARS-18 put its `CancelEvent` on the bar.
      expect(offered.slice().sort()).toEqual(legal.slice().sort());
    }
  });

  it("014 EARS-23: `ended` is reachable only from `live` — the published→ended MarkEventEnded fork is gone from the platform machine", () => {
    // The off-platform эфир moved onto its own `legacy` machine (#1741), so a
    // published platform event offers open-room and nothing else, and the only
    // command landing on `ended` is CloseRoom from `live`.
    expect(actionsFor("live", ["ended"])[0]?.command).toBe("close");
    expect(actionsFor("published", ["ended"])).toEqual([]);
  });

  // The legacy machine now shares this bar (#1741 slice 2b); its own rows, and
  // the mutual exclusion of the two vocabularies, are asserted in the 014
  // EARS-25/27 block at the end of this file.

  it("EARS-9: state label keys resolve under the events.state.* catalog namespace", () => {
    expect(stateLabelKey("live")).toBe("events.state.live");
    expect(stateLabelKey("hidden")).toBe("events.state.hidden");
  });
});

/**
 * 007 EARS-7 / 014 EARS-17 — the lifecycle command REQUEST the action bar fires.
 * Since #1593 every named command is conditional: the data provider attaches
 * `If-Match: W/"<version>"` only when the call carries `meta.version`, and the
 * server refuses a command without a validator `428 PRECONDITION_REQUIRED`. The
 * version therefore belongs to the request contract, not to the button's
 * rendering — so it is asserted here, in the same pure tier as the action
 * derivation, rather than only through the manual browser flow.
 */
describe("007 EARS-7 lifecycle command request", () => {
  it("EARS-7: every offered command carries the rendered version as mutation meta", () => {
    const detail = { id: "evt-1", version: 7 };
    for (const command of ["publish", "open", "close", "hide"] as const) {
      const request = lifecycleCommandRequest(detail, command);
      expect(request).toEqual({
        url: `/v1/admin/events/evt-1/${command}`,
        method: "post",
        values: {},
        meta: { version: 7 },
      });
    }
  });

  it("EARS-7: the request reflects the version it was built from, never a default", () => {
    expect(
      lifecycleCommandRequest({ id: "evt-2", version: 1 }, "publish").meta,
    ).toEqual({ version: 1 });
    expect(
      lifecycleCommandRequest({ id: "evt-2", version: 42 }, "publish").meta,
    ).toEqual({ version: 42 });
  });
});

/**
 * 007 EARS-7 / #1593 — how the action bar EXPLAINS and RECOVERS from a refusal.
 *
 * A conditional command has two refusal families the operator must be able to
 * tell apart: the transition itself is illegal (409 — nothing to retry), and the
 * screen is simply behind the row (412/428 — the same click succeeds once the
 * page re-reads the event). The second one is not an error the operator caused,
 * so it gets the shipped `errors.stale` sentence every other admin surface uses
 * AND a refetch, so the retry is one click and not a manual browser reload with
 * the spent validator resent in between.
 */
describe("#1593 lifecycle refusal outcome", () => {
  it("EARS-7: a stale validator explains the stale read and refetches the event", () => {
    for (const errorCode of ["PRECONDITION_FAILED", "PRECONDITION_REQUIRED"]) {
      expect(lifecycleErrorOutcome({ errorCode })).toEqual({
        messageKey: "events.errors.stale",
        refetch: true,
      });
    }
  });

  it("EARS-7: a domain refusal keeps its own sentence AND refetches — the screen may be refusing precisely because the event moved in another window (owner Stage-B finding, 2026-09-01)", () => {
    for (const errorCode of ["INVALID_TRANSITION"]) {
      expect(lifecycleErrorOutcome({ errorCode })).toEqual({
        messageKey: "events.errors.transitionRefused",
        refetch: true,
      });
    }
  });

  it("EARS-7: an unmapped or bodiless failure stays the generic refusal, no refetch", () => {
    expect(lifecycleErrorOutcome(undefined)).toEqual({
      messageKey: "events.errors.transitionRefused",
      refetch: false,
    });
    expect(lifecycleErrorOutcome({ errorCode: "SOMETHING_NEW" })).toEqual({
      messageKey: "events.errors.transitionRefused",
      refetch: false,
    });
  });

  it("EARS-7: both refusal sentences exist in the shipped RU catalogue", () => {
    const messages = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../messages/ru.json", import.meta.url)),
        "utf8",
      ),
    ) as { events: { errors: Record<string, string> } };
    expect(typeof messages.events.errors.stale).toBe("string");
    expect(typeof messages.events.errors.transitionRefused).toBe("string");
  });
});

/**
 * #1593 owner Stage-B finding (2026-09-01) — a refusal alert must not outlive the
 * state it describes. Both refusal families refetch, and once that re-read lands
 * the sentence on screen is talking about a version nobody is looking at any
 * more; left alone it sat beside already-corrected badge and actions
 * indefinitely. {@link lifecycleSignature} is the pure half of the dismissal
 * rule: what the alert was raised AGAINST, compared against what is rendered now.
 */
describe("#1593 refusal-alert dismissal", () => {
  const draft = {
    state: "draft" as const,
    validTransitions: ["published"] as const,
    version: 4,
  };

  it("EARS-7: the signature is stable while nothing about the rendered lifecycle moved", () => {
    expect(lifecycleSignature(draft)).toBe(
      lifecycleSignature({ ...draft, validTransitions: ["published"] }),
    );
  });

  it("EARS-7: a bumped version alone moves the signature — the 412 case, where the state and the offered actions are unchanged and only the validator was spent", () => {
    expect(lifecycleSignature({ ...draft, version: 5 })).not.toBe(
      lifecycleSignature(draft),
    );
  });

  it("EARS-7: a moved state moves the signature — the 409 case, where the refetch replaces the badge the operator was looking at", () => {
    expect(
      lifecycleSignature({
        state: "published",
        validTransitions: ["live", "ended"],
        version: 5,
      }),
    ).not.toBe(lifecycleSignature(draft));
  });

  it("EARS-7: a changed action offer moves the signature even at the same state and version", () => {
    expect(lifecycleSignature({ ...draft, validTransitions: [] })).not.toBe(
      lifecycleSignature(draft),
    );
  });

  it("EARS-7: the dismissal delay stays inside the readable 5–8s window the owner asked for", () => {
    expect(REFUSAL_DISMISS_MS).toBeGreaterThanOrEqual(5_000);
    expect(REFUSAL_DISMISS_MS).toBeLessThanOrEqual(8_000);
  });

  it("EARS-7: a refusal is shown even when the re-read left NO transition offered — the screen where the explanation matters most is the one with nothing left to click", () => {
    expect(lifecycleBarContent("Недопустимый переход статуса", [])).toEqual({
      refusal: "Недопустимый переход статуса",
      emptyNotice: true,
    });
  });

  it("EARS-7: with actions offered, the refusal shows and the empty notice does not", () => {
    expect(
      lifecycleBarContent(
        "Недопустимый переход статуса",
        actionsFor("draft", ["published"]),
      ),
    ).toEqual({ refusal: "Недопустимый переход статуса", emptyNotice: false });
  });

  it("EARS-7: a terminal event with no refusal shows the notice alone", () => {
    expect(lifecycleBarContent(null, [])).toEqual({
      refusal: null,
      emptyNotice: true,
    });
  });
});

/**
 * 014 EARS-25 / EARS-27 (#1741 slice 2b) — the SECOND lifecycle machine on the
 * same bar. An off-platform эфир (`origin: "legacy"`) runs `hidden ⇄ in_archive`
 * («Архивировать» / «Скрыть»), and the admin bar must render the commands of the
 * event's OWN machine only: the two vocabularies never appear together on one
 * screen (014-design §3.1).
 *
 * The mutual exclusion is not a UI branch — it falls out of the SAME derivation
 * the platform rows use. `validTransitions` is origin-keyed on the server, so a
 * platform event never lists `hidden → in_archive` and the edge→command table
 * alone can never name a legacy command for it. These rows assert exactly that,
 * from both directions.
 */
describe("014 EARS-25/27 legacy broadcast lifecycle commands", () => {
  it("014 EARS-25: a hidden legacy эфир offers only «Архивировать» (archive-legacy)", () => {
    const actions = actionsFor("hidden", validTransitions("hidden", "legacy"));
    expect(actions.map((a) => a.command)).toEqual(["archive-legacy"]);
    expect(actions.map((a) => a.labelKey)).toEqual([
      "events.action.archiveLegacy",
    ]);
  });

  it("014 EARS-25: an in_archive legacy эфир offers only «Скрыть» (hide-legacy)", () => {
    const actions = actionsFor(
      "in_archive",
      validTransitions("in_archive", "legacy"),
    );
    expect(actions.map((a) => a.command)).toEqual(["hide-legacy"]);
    expect(actions.map((a) => a.labelKey)).toEqual([
      "events.action.hideLegacy",
    ]);
  });

  it("014 EARS-25: each legacy command posts to its own named endpoint", () => {
    expect(
      lifecycleCommandRequest({ id: "evt-1", version: 3 }, "archive-legacy")
        .url,
    ).toBe("/v1/admin/events/evt-1/archive-legacy");
    expect(
      lifecycleCommandRequest({ id: "evt-1", version: 3 }, "hide-legacy").url,
    ).toBe("/v1/admin/events/evt-1/hide-legacy");
  });

  it("014 EARS-27: a platform event's transitions never yield a legacy command", () => {
    const platformStates: EventLifecycleState[] = [
      "draft",
      "published",
      "live",
      "ended",
      "hidden",
      "in_archive",
    ];
    for (const state of platformStates) {
      const commands = actionsFor(
        state,
        validTransitions(state, "platform"),
      ).map((a) => a.command);
      expect(commands).not.toContain("archive-legacy");
      expect(commands).not.toContain("hide-legacy");
    }
  });

  it("014 EARS-27: a legacy event's transitions never yield a platform command", () => {
    for (const state of ["hidden", "in_archive"] as EventLifecycleState[]) {
      const commands = actionsFor(state, validTransitions(state, "legacy")).map(
        (a) => a.command,
      );
      for (const platformCommand of ["publish", "open", "close", "hide"]) {
        expect(commands).not.toContain(platformCommand);
      }
    }
  });

  it("014 EARS-25: the legacy labels and the «Архивировано» badge exist in the shipped RU catalogue", () => {
    const messages = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../messages/ru.json", import.meta.url)),
        "utf8",
      ),
    ) as {
      events: {
        action: Record<string, string>;
        state: Record<string, string>;
      };
    };
    expect(messages.events.action.archiveLegacy).toBe("Архивировать");
    expect(messages.events.action.hideLegacy).toBe("Скрыть");
    expect(messages.events.state.in_archive).toBe("Архивировано");
    expect(stateLabelKey("in_archive")).toBe("events.state.in_archive");
  });

  it("007 EARS-17: every lifecycle state, cancelled included, has a state label in the shipped RU catalogue", () => {
    const messages = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../messages/ru.json", import.meta.url)),
        "utf8",
      ),
    ) as { events: { state: Record<string, string> } };
    for (const state of EVENT_LIFECYCLE_STATES) {
      const [, , key] = stateLabelKey(state).split(".");
      expect(messages.events.state[key!], state).toBeTruthy();
    }
  });

  it("#1815 NIT D: a stale-detail EVENT_NOT_FINISHED refusal re-reads the event", () => {
    expect(
      lifecycleErrorOutcome({ errorCode: "EVENT_NOT_FINISHED" }).refetch,
    ).toBe(true);
  });

  it("024 EARS-65: a refusal of a busy server offers the same click again and re-reads nothing", () => {
    expect(lifecycleErrorOutcome({ errorCode: "RESOURCE_BUSY" })).toEqual({
      messageKey: "events.errors.busy",
      refetch: false,
    });
  });

  it("014 EARS-25: an EVENT_NOT_FINISHED refusal on the BAR reads as a stale detail, not as the recordings sentence", () => {
    // On the bar the code can only mean "the row moved under your screen", so
    // the operator gets the same sentence every other refetching refusal gives.
    expect(lifecycleErrorOutcome({ errorCode: "EVENT_NOT_FINISHED" })).toEqual({
      messageKey: "events.errors.stale",
      refetch: true,
    });
    // …and the recordings panel keeps its own sentence for the very same code:
    // the override lives on the lifecycle path, not in the shared mapper.
    expect(
      taxonomyErrorKey(
        { errorCode: "EVENT_NOT_FINISHED" },
        "recordings.errors.saveFailed",
      ),
    ).toBe("recordings.errors.eventNotFinished");
    // Both keys are real rows in the shipped catalogue.
    const messages = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../messages/ru.json", import.meta.url)),
        "utf8",
      ),
    ) as {
      events: { errors: Record<string, string> };
      recordings: { errors: Record<string, string> };
    };
    expect(messages.events.errors.stale).toBeTruthy();
    expect(messages.recordings.errors.eventNotFinished).toBeTruthy();
  });
});

describe("049 EARS-8 lifecycle actions offered to a broadcast director", () => {
  it("049 EARS-8: without the legacy machine the bar keeps every platform command and drops «Архивировать» / «Скрыть» of a legacy эфир", () => {
    for (const state of ["draft", "published", "live", "ended"] as const) {
      expect(
        actionsFor(state, validTransitions(state, "platform"), {
          legacy: false,
        }).map((a) => a.command),
      ).toEqual(
        actionsFor(state, validTransitions(state, "platform"))
          .map((a) => a.command)
          // `CancelEvent` is platform-administrator only (049 EARS-7 — not a
          // «Director reach» row), asserted in the 007 EARS-18 block.
          .filter((command) => command !== "cancel"),
      );
    }
    for (const state of ["hidden", "in_archive"] as const) {
      expect(actionsFor(state, validTransitions(state, "legacy"))).not.toEqual(
        [],
      );
      expect(
        actionsFor(state, validTransitions(state, "legacy"), { legacy: false }),
      ).toEqual([]);
    }
  });
});

/**
 * 007 EARS-15 / EARS-16 (#1749, #1750) — the admin projection of the event
 * machines onto the shared `LifecycleStepper` block, the per-state hint and the
 * transition confirmation. The state ORDER is walked from the one edge→command
 * table, so the graph can never show an edge the bar would not offer.
 */
describe("007 EARS-15/16 — lifecycle graph, hint and confirmation", () => {
  it("007 EARS-15: the platform graph is the linear draft → published → live → ended → hidden machine", () => {
    expect(lifecycleSteps("platform")).toEqual({
      variant: "linear",
      steps: [
        { key: "draft", labelKey: "events.state.draft" },
        { key: "published", labelKey: "events.state.published" },
        { key: "live", labelKey: "events.state.live" },
        { key: "ended", labelKey: "events.state.ended" },
        { key: "hidden", labelKey: "events.state.hidden" },
      ],
    });
  });

  it("007 EARS-15: the legacy graph is only its own two states, as a two-way pair", () => {
    expect(lifecycleSteps("legacy")).toEqual({
      variant: "pair",
      steps: [
        { key: "hidden", labelKey: "events.state.hidden" },
        { key: "in_archive", labelKey: "events.state.in_archive" },
      ],
    });
  });

  it("007 EARS-15: the platform graph follows the schema's closed transition map, edge by edge", () => {
    const { steps } = lifecycleSteps("platform");
    for (let i = 0; i + 1 < steps.length; i++) {
      const from = steps[i]!.key;
      expect(validTransitions(from, "platform")).toContain(steps[i + 1]!.key);
    }
  });

  it("007 EARS-15: every state of each machine has its own hint key, and the catalog carries it", () => {
    const ru = JSON.parse(
      readFileSync(
        fileURLToPath(new URL("../messages/ru.json", import.meta.url)),
        "utf8",
      ),
    ) as Record<string, unknown>;
    const lookup = (key: string): unknown =>
      key
        .split(".")
        .reduce<unknown>(
          (node, part) =>
            node && typeof node === "object"
              ? (node as Record<string, unknown>)[part]
              : undefined,
          ru,
        );
    for (const origin of ["platform", "legacy"] as const) {
      for (const step of lifecycleSteps(origin).steps) {
        const key = lifecycleHintKey(origin, step.key);
        expect(key).toBe(`events.lifecycle.hint.${origin}.${step.key}`);
        expect(typeof lookup(key)).toBe("string");
      }
    }
    // The two machines' `hidden` say different things: a legacy эфир was never
    // on the platform's live path.
    expect(lookup(lifecycleHintKey("platform", "hidden"))).not.toEqual(
      lookup(lifecycleHintKey("legacy", "hidden")),
    );
  });

  it("007 EARS-16: a one-way platform edge confirms with from → to, the target's hint and the no-return line", () => {
    const [open] = actionsFor("published", ["live"]);
    expect(transitionConfirmation("platform", open!)).toEqual({
      labelKey: "events.action.open",
      fromKey: "events.state.published",
      toKey: "events.state.live",
      afterKey: "events.lifecycle.hint.platform.live",
      oneWay: true,
      cancellation: false,
    });
  });

  it("007 EARS-16: the legacy pair is reversible, so its confirmation carries no no-return line", () => {
    const [archive] = actionsFor("hidden", ["in_archive"]);
    const [hide] = actionsFor("in_archive", ["hidden"]);
    expect(transitionConfirmation("legacy", archive!).oneWay).toBe(false);
    expect(transitionConfirmation("legacy", hide!)).toMatchObject({
      afterKey: "events.lifecycle.hint.legacy.hidden",
      oneWay: false,
    });
  });
});

/**
 * 007 EARS-18 (#4428) — the admin cancel action. «Отменить мероприятие» is a
 * lifecycle-bar action beside the forward one on a `draft` / `published`
 * `platform` event; it enters the EARS-16 inline confirm with the no-return
 * line plus a required reason-category select and an optional public text; the
 * graph of a cancelled event ends on «Отменено» after the state it left.
 */
describe("007 EARS-18 — the cancel action, its confirm and the cancelled graph", () => {
  const ru = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../messages/ru.json", import.meta.url)),
      "utf8",
    ),
  ) as Record<string, unknown>;
  const lookup = (key: string): unknown =>
    key
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          node && typeof node === "object"
            ? (node as Record<string, unknown>)[part]
            : undefined,
        ru,
      );

  it("007 EARS-18: the bar offers «Отменить мероприятие» only on draft / published platform events", () => {
    for (const state of EVENT_LIFECYCLE_STATES) {
      for (const origin of ["platform", "legacy"] as const) {
        const offered = actionsFor(state, validTransitions(state, origin)).some(
          (a) => a.command === "cancel",
        );
        expect(offered, `${origin}/${state}`).toBe(
          origin === "platform" && (state === "draft" || state === "published"),
        );
      }
    }
    const [, cancel] = actionsFor(
      "draft",
      validTransitions("draft", "platform"),
    );
    expect(cancel).toMatchObject({
      command: "cancel",
      to: "cancelled",
      labelKey: "events.action.cancel",
      testId: "action-cancel",
    });
    expect(lookup("events.action.cancel")).toBe("Отменить мероприятие");
  });

  it("007 EARS-18: «Отменить мероприятие» is the outline secondary action beside the primary forward one", () => {
    for (const state of ["draft", "published"] as const) {
      const [forward, cancel] = actionsFor(
        state,
        validTransitions(state, "platform"),
      );
      expect(forward, state).toMatchObject({ variant: "default" });
      expect(cancel, state).toMatchObject({
        command: "cancel",
        variant: "outline",
      });
    }
  });

  it("007 EARS-18: a broadcast director is not offered the cancel action (CancelEvent is platform-administrator only)", () => {
    for (const state of ["draft", "published"] as const) {
      expect(
        actionsFor(state, validTransitions(state, "platform"), {
          legacy: false,
        }).map((a) => a.command),
      ).not.toContain("cancel");
    }
  });

  it("007 EARS-18: the cancel confirm is one-way, names draft/published → «Отменено» and asks for the category", () => {
    for (const state of ["draft", "published"] as const) {
      const cancel = actionsFor(state, ["cancelled"])[0]!;
      expect(transitionConfirmation("platform", cancel)).toEqual({
        labelKey: "events.action.cancel",
        fromKey: `events.state.${state}`,
        toKey: "events.state.cancelled",
        afterKey: "events.lifecycle.hint.platform.cancelled",
        oneWay: true,
        cancellation: true,
      });
    }
    expect(typeof lookup("events.lifecycle.hint.platform.cancelled")).toBe(
      "string",
    );
  });

  it("007 EARS-18: the confirm stays disabled until a category of the closed set is picked", () => {
    expect(cancelConfirmReady("")).toBe(false);
    expect(cancelConfirmReady("weather")).toBe(false);
    for (const reason of ["moved", "partner", "speaker", "other"]) {
      expect(cancelConfirmReady(reason)).toBe(true);
    }
  });

  it("007 EARS-18: the four categories carry the spec's RU labels", () => {
    expect(
      ["moved", "partner", "speaker", "other"].map((r) =>
        lookup(cancellationReasonKey(r as "moved")),
      ),
    ).toEqual(["Перенос", "Решение партнёра", "Спикер", "Иное"]);
  });

  it("007 EARS-18: the cancel command posts the category and the trimmed public text, a blank text omitted", () => {
    const detail = { id: "evt-9", version: 3 };
    expect(
      lifecycleCommandRequest(
        detail,
        "cancel",
        cancelRequestBody("speaker", "  Спикер заболел.  "),
      ),
    ).toEqual({
      url: "/v1/admin/events/evt-9/cancel",
      method: "post",
      values: { reason: "speaker", publicText: "Спикер заболел." },
      meta: { version: 3 },
    });
    expect(cancelRequestBody("other", "   ")).toEqual({ reason: "other" });
  });

  it("007 EARS-18: a cancelled event's graph runs up to the state it left, then «Отменено» as the last step", () => {
    expect(lifecycleSteps("platform", "draft")).toEqual({
      variant: "linear",
      steps: [
        { key: "draft", labelKey: "events.state.draft" },
        { key: "cancelled", labelKey: "events.state.cancelled" },
      ],
    });
    expect(
      lifecycleSteps("platform", "published").steps.map((s) => s.key),
    ).toEqual(["draft", "published", "cancelled"]);
  });

  it("007 EARS-18: an event that is not cancelled keeps the main line, with no «Отменено» step", () => {
    expect(lifecycleSteps("platform", null).steps.map((s) => s.key)).toEqual([
      "draft",
      "published",
      "live",
      "ended",
      "hidden",
    ]);
  });
});
