import { type ArgumentsHost, Logger } from "@nestjs/common";
import { DrizzleQueryError } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApplicationAdminError,
  ApplicationAdminProblemFilter,
} from "../../src/applications/applications.admin.errors.js";
import { CongressSubmissionReminderService } from "../../src/congress/congress-submission-reminder.service.js";
import { SpecialtyError } from "../../src/storefront/specialties.errors.js";
import { SpecialtyProblemFilter } from "../../src/storefront/specialties.problem-filter.js";

/**
 * #4829 — the places that log a failure themselves, past the global filter: the
 * line keeps what failed, the code and the frames, never a query parameter.
 */

const TYPED = "typed.person@example.test";
const LEASE = { key: "lease-key" } as never;

const queryFailure = () =>
  new DrizzleQueryError(
    "update t set a = $1",
    [TYPED],
    Object.assign(new Error(`bad ${TYPED}`), {
      severity: "ERROR",
      code: "23514",
      constraint: "forced_check",
    }),
  );

describe("#4829 a failure logged past the global filter", () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    logged = vi
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => undefined);
  });
  afterEach(() => logged.mockRestore());

  const keys = {
    storeTerminalOutcome: () => Promise.reject(queryFailure()),
  } as never;

  function request() {
    const sent: { status?: number; body?: unknown } = {};
    const reply = {
      status: (status: number) => ((sent.status = status), reply),
      header: () => reply,
      send: (body: unknown) => ((sent.body = body), reply),
    };
    const host = {
      switchToHttp: () => ({
        getRequest: () => ({ url: "/v1/route", headers: {}, id: "trace" }),
        getResponse: () => reply,
      }),
    } as unknown as ArgumentsHost;
    return { host, sent };
  }

  function expectReduced(context: string) {
    expect(logged).toHaveBeenCalledTimes(1);
    const line = logged.mock.calls[0]!.join("\n");
    expect(line).toContain(context);
    expect(line).toContain(
      "DrizzleQueryError code=23514 constraint=forced_check",
    );
    expect(line).toContain("logged-failure.spec.ts");
    expect(line).not.toContain(TYPED);
  }

  it("#4829: an unclassified specialty failure", async () => {
    const { host, sent } = request();
    await new SpecialtyProblemFilter(keys).catch(queryFailure(), host);
    expectReduced("unclassified storefront specialty failure (traceId=");
    expect(sent.status).toBe(500);
    expect(sent.body).toMatchObject({ title: "Internal error", status: 500 });
  });

  it("#4829: a specialty refusal that could not be stored", async () => {
    const { host, sent } = request();
    const refusal = new SpecialtyError("SPECIALTY_NOT_IN_BOOK");
    refusal.replayLease = LEASE;
    await new SpecialtyProblemFilter(keys).catch(refusal, host);
    expectReduced("idempotency record lease-key");
    expect(sent.status).toBe(422);
  });

  it("#4829: an application refusal that could not be stored", async () => {
    const { host, sent } = request();
    const refusal = new ApplicationAdminError("ALREADY_ERASED", "erased");
    refusal.replayLease = LEASE;
    await new ApplicationAdminProblemFilter(keys).catch(refusal, host);
    expectReduced("idempotency record lease-key");
    expect(sent.status).toBe(409);
  });

  /** A database whose reads answer `rows` and whose transactions fail. */
  const reminder = (rows: () => Promise<unknown[]>) =>
    new CongressSubmissionReminderService(
      {
        select: () => ({ from: () => ({ where: () => ({ orderBy: rows }) }) }),
        transaction: () => Promise.reject(queryFailure()),
      } as never,
      () => new Date(),
      {} as never,
    );

  it("#4829: a reminder sweep that failed", async () => {
    await reminder(() => Promise.reject(queryFailure())).sweep();
    expectReduced("congress submission reminder sweep failed");
  });

  it("#4829: a reminder that failed for one kind", async () => {
    await reminder(() =>
      Promise.resolve([{ eventId: "event-id", kind: "oral" }]),
    ).sweep();
    expectReduced("failed for event event-id, kind oral");
  });

  it("#4829: an ordinary error keeps its message", async () => {
    await reminder(() => Promise.reject(new Error("boom"))).sweep();
    expect(logged.mock.calls[0]!.join("\n")).toContain("Error: boom");
  });
});
