import {
  Body,
  Controller,
  Header,
  Headers,
  HttpCode,
  Inject,
  Post,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiUnprocessableEntityResponse,
} from "@nestjs/swagger";
import { createZodDto } from "nestjs-zod";
import {
  InvestorRequestIntakeResultSchema,
  InvestorRequestIntakeSchema,
  type InvestorRequestIntakeResult,
} from "@ds/schemas";

import { Authz, Public } from "../authz/index.js";
import { BotProtected } from "../bot-protection/index.js";
import { ApplicationRefusalDto } from "./applications.me.controller.js";
import { ApplicationsInvestorService } from "./applications.investor.service.js";
import { ApplicationsService } from "./applications.service.js";

export class InvestorRequestIntakeDto extends createZodDto(
  InvestorRequestIntakeSchema,
) {}
export class InvestorRequestIntakeResultDto extends createZodDto(
  InvestorRequestIntakeResultSchema,
) {}

/**
 * The guest intakes of the shared application queue,
 * `/v1/public/applications/*` (033-design «Endpoints»): 034's «Инвесторам»
 * form. The 033 partnership intake (EARS-18) is retired — 029-design §4 left it
 * with no client (#4325); its stored rows stay in the queue.
 *
 * Unauthenticated by design — the form has no account behind it — so the 003
 * proof is the abuse gate: `@BotProtected("investor-request")`. The write is
 * `low-stakes`: the 010 capture trigger audits it in the request's context with
 * the queue's PD columns masked (EARS-25). Per-request answer ⇒ `no-store`.
 */
@Controller({ path: "public/applications", version: "1" })
export class ApplicationsPublicController {
  constructor(
    @Inject(ApplicationsService)
    private readonly applications: ApplicationsService,
    @Inject(ApplicationsInvestorService)
    private readonly investor: ApplicationsInvestorService,
  ) {}

  /** 034 EARS-6 — submit an investor request; replay-safe per key. */
  @Post("investor")
  @Public()
  @BotProtected("investor-request")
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
}
