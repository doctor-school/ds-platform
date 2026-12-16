import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Inject,
  Post,
  UseFilters,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiUnprocessableEntityResponse,
} from "@nestjs/swagger";
import { createZodDto } from "nestjs-zod";
import {
  ClinicalCaseIntakeResultSchema,
  ClinicalCaseIntakeSchema,
  type ClinicalCaseIntakeResult,
  InvestorRequestIntakeResultSchema,
  InvestorRequestIntakeSchema,
  type InvestorRequestIntakeResult,
} from "@ds/schemas";

import {
  LOGIN_HANDOFF_STORE,
  type LoginHandoffStore,
} from "../auth/login-handoff/login-handoff.store.js";
import { RateLimited } from "../auth/rate-limit/index.js";
import { CLINICAL_CASE_RATE_LIMIT_SCOPE } from "../auth/rate-limit/rate-limit.types.js";
import { TimingEqualized } from "../auth/timing/index.js";
import { Authz, Public } from "../authz/index.js";
import { BotProtected } from "../bot-protection/index.js";
import { readCongressSignUpTimingFloorMs } from "../congress/congress-signup.config.js";
import { SubmittedDataFilter } from "../observability/submitted-data.filter.js";
import { ApplicationsClinicalCaseService } from "./applications.clinical-case.service.js";
import { ApplicationRefusalDto } from "./applications.me.controller.js";
import { ApplicationsInvestorService } from "./applications.investor.service.js";
import { ApplicationsService } from "./applications.service.js";

export class InvestorRequestIntakeDto extends createZodDto(
  InvestorRequestIntakeSchema,
) {}
export class InvestorRequestIntakeResultDto extends createZodDto(
  InvestorRequestIntakeResultSchema,
) {}

export class ClinicalCaseIntakeDto extends createZodDto(
  ClinicalCaseIntakeSchema,
) {}
export class ClinicalCaseIntakeResultDto extends createZodDto(
  ClinicalCaseIntakeResultSchema,
) {}

/**
 * The guest intakes of the shared application queue,
 * `/v1/public/applications/*` (033-design «Endpoints»): 034's «Инвесторам»
 * form and the expert landing's clinical case (EARS-26). The 033 partnership intake (EARS-18) is retired — 029-design §4 left it
 * with no client (#4325); its stored rows stay in the queue.
 *
 * Unauthenticated by design — no session stands behind either form — so the
 * 003 proof is the abuse gate, with an action per form. The 010 capture trigger
 * audits both writes in the request's context with the queue's PD columns masked
 * (EARS-25); the clinical case is `high-stakes` besides, because it can create
 * an account. Per-request answer ⇒ `no-store`.
 */
@Controller({ path: "public/applications", version: "1" })
export class ApplicationsPublicController {
  constructor(
    @Inject(ApplicationsService)
    private readonly applications: ApplicationsService,
    @Inject(ApplicationsInvestorService)
    private readonly investor: ApplicationsInvestorService,
    @Inject(ApplicationsClinicalCaseService)
    private readonly clinicalCase: ApplicationsClinicalCaseService,
    @Inject(LOGIN_HANDOFF_STORE)
    private readonly handoffs: LoginHandoffStore,
  ) {}

  /** 034 EARS-6 — submit an investor request; replay-safe per key. */
  @Post("investor")
  @Public()
  @BotProtected("investor-request")
  @UseFilters(SubmittedDataFilter)
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @ApiCreatedResponse({ type: InvestorRequestIntakeResultDto })
  @ApiBadRequestResponse({ type: ApplicationRefusalDto })
  @ApiUnprocessableEntityResponse({ type: ApplicationRefusalDto })
  @Authz({
    access: "public",
    check: "none",
    audit: "low-stakes",
    tests: ["EARS-6"],
  })
  async submitInvestor(
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: InvestorRequestIntakeDto,
  ): Promise<InvestorRequestIntakeResult> {
    const key = this.applications.requireKey(idempotencyKey);
    return this.investor.submit(key, body);
  }

  /**
   * EARS-26, EARS-27 — submit a clinical case; creates or finds the account.
   *
   * It carries the protections of `POST /v1/congress/sign-up`, the other public
   * door that creates accounts: its own rate-limit bucket, a timing floor and
   * one `200` for a new account, an existing one and a replay. The floor is the
   * congress intake's setting on purpose: both routes hide the same work, an
   * IdP create plus the account transaction, so one calibration serves both.
   * The hand-off is minted after the commit, with the address as typed (044
   * EARS-39); if its store is down the retry is a replay and loses nothing.
   *
   * No failure of any step reaches the log or the error tracker with a value of
   * the form ({@link SubmittedDataFilter}, EARS-30).
   */
  @Post("clinical-case")
  @Public()
  @RateLimited(CLINICAL_CASE_RATE_LIMIT_SCOPE)
  @TimingEqualized({ floorMs: readCongressSignUpTimingFloorMs })
  @BotProtected("clinical-case")
  @UseFilters(SubmittedDataFilter)
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({ type: ClinicalCaseIntakeResultDto })
  @ApiBadRequestResponse({ type: ApplicationRefusalDto })
  @ApiUnprocessableEntityResponse({ type: ApplicationRefusalDto })
  @ApiServiceUnavailableResponse({ type: ApplicationRefusalDto })
  @Authz({
    access: "public",
    check: "none",
    audit: "high-stakes",
    tests: ["EARS-26", "EARS-27"],
  })
  async submitClinicalCase(
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: ClinicalCaseIntakeDto,
  ): Promise<ClinicalCaseIntakeResult> {
    const key = this.applications.requireKey(idempotencyKey);
    const { accountId } = await this.clinicalCase.submit(key, body);
    const handoff = await this.handoffs.mint(accountId, body.email);
    return { status: "accepted", handoff };
  }
}
