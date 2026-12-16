import * as Sentry from "@sentry/node";
import { Test } from "@nestjs/testing";
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from "@nestjs/platform-fastify";
import { VersioningType } from "@nestjs/common";
import { DrizzleQueryError } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ApplicationsClinicalCaseService } from "../../src/applications/applications.clinical-case.service.js";
import { ApplicationsInvestorService } from "../../src/applications/applications.investor.service.js";
import { ApplicationsMeController } from "../../src/applications/applications.me.controller.js";
import { ApplicationsPublicController } from "../../src/applications/applications.public.controller.js";
import { ApplicationsService } from "../../src/applications/applications.service.js";
import { LOGIN_HANDOFF_STORE } from "../../src/auth/login-handoff/login-handoff.store.js";
import { CongressSignUpController } from "../../src/congress/congress-signup.controller.js";
import { CongressSignUpService } from "../../src/congress/congress-signup.service.js";
import { ObservabilityModule } from "../../src/observability/observability.module.js";
import { observed, redisRefusal } from "../setup/observed-failure.js";

/**
 * #4829 — what a failed intake leaves in the log and the error tracker, through
 * the real routes and the real filter chain. The services are stand-ins that
 * fail, so no database is needed; the Postgres half is in the e2e suite of each
 * intake.
 */

vi.mock("@sentry/node", async (original) => ({
  ...(await original<typeof Sentry>()),
  captureException: vi.fn(),
}));

const TYPED = ["typed.person@example.test", "Surname-Typed", "+70000000000"];
const ANSWER = { statusCode: 500, message: "Internal server error" };

function queryFailure(): Error {
  return new DrizzleQueryError(
    'insert into "t" values ($1, $2, $3)',
    TYPED,
    Object.assign(new Error(`violates check: ${TYPED.join()}`), {
      severity: "ERROR",
      code: "23514",
      constraint: "forced_check",
      detail: `Failing row contains (${TYPED.join()}).`,
    }),
  );
}

describe("#4829 a failed intake keeps the form out of the log and the tracker", () => {
  let app: NestFastifyApplication;
  const step = vi.fn<() => Promise<unknown>>();
  const mint = vi.fn<() => Promise<string>>();

  beforeAll(async () => {
    const service = {
      requireKey: () => "key",
      submitAuthor: step,
      submit: step,
      signUp: step,
    };
    const moduleRef = await Test.createTestingModule({
      imports: [ObservabilityModule],
      controllers: [
        ApplicationsMeController,
        ApplicationsPublicController,
        CongressSignUpController,
      ],
      providers: [
        ...[
          ApplicationsService,
          ApplicationsInvestorService,
          ApplicationsClinicalCaseService,
          CongressSignUpService,
        ].map((provide) => ({ provide, useValue: service })),
        { provide: LOGIN_HANDOFF_STORE, useValue: { mint } },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    // The session guard's part: the author intake reads the caller from it.
    app
      .getHttpAdapter()
      .getInstance()
      .addHook("onRequest", (req, _reply, done) => {
        (req as { user?: { sub: string } }).user = { sub: "caller" };
        done();
      });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(() => app.close());

  const send = (url: string) =>
    observed(() =>
      app.inject({ method: "POST", url, payload: { email: TYPED[0] } }),
    );

  function expectReduced(
    { res, errors, log }: Awaited<ReturnType<typeof send>>,
    kept: string,
  ) {
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual(ANSWER);
    expect(errors).toHaveLength(1);
    for (const seen of [errors[0], log]) {
      expect(seen).toContain(kept);
      expect(seen).toContain("intake-failure.spec.ts");
      for (const typed of TYPED) expect(seen).not.toContain(typed);
    }
  }

  const INTAKES = [
    "/v1/public/applications/investor",
    "/v1/public/applications/clinical-case",
    "/v1/me/applications/author",
    "/v1/congress/sign-up",
  ];

  it.each(INTAKES)("%s: a failed query", async (url) => {
    step.mockImplementationOnce(() => Promise.reject(queryFailure()));
    expectReduced(
      await send(url),
      "DrizzleQueryError code=23514 constraint=forced_check",
    );
  });

  it.each(INTAKES)("%s: a failure of no known shape", async (url) => {
    step.mockImplementationOnce(() =>
      Promise.reject(new TypeError(`cannot use ${TYPED.join()}`)),
    );
    expectReduced(await send(url), "TypeError code=none");
  });

  it("/v1/congress/sign-up: a refused hand-off write", async () => {
    step.mockResolvedValueOnce({ accountId: "account" });
    mint.mockImplementationOnce(() => Promise.reject(redisRefusal(...TYPED)));
    expectReduced(
      await send("/v1/congress/sign-up"),
      "ReplyError code=MISCONF",
    );
  });
});
