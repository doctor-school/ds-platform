import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiOkResponse,
} from "@nestjs/swagger";
import {
  CANONICAL_UUID_REGEX,
  type CurrentEventPoll,
  type EventPollVoteAck,
  IDEMPOTENCY_KEY_HEADER,
} from "@ds/schemas";
import type { FastifyRequest } from "fastify";
import {
  GENERIC_THROTTLED,
  RateLimitService,
} from "../auth/rate-limit/index.js";
import { Authz } from "../authz/index.js";
import {
  CastEventPollVoteRequestDto,
  CurrentEventPollDto,
  EventPollVoteAckDto,
  EventPollVoteRefusalDto,
} from "../event-polls/event-polls.dto.js";
import {
  EventPollNotFoundError,
  EventPollVoteRefusedError,
} from "../event-polls/event-polls.errors.js";
import { requestReceivedAt } from "../observability/request-network.context.js";
import { IdempotencyService } from "../taxonomy/idempotency.service.js";
import { withProtocolRefusalShape } from "../taxonomy/protocol-refusal-shape.js";
import { gated } from "./gated.js";
import { RoomService } from "./room.service.js";

/** 052-design «Limits»: a minute, per account and never per address. */
const READS_PER_MINUTE = 60;
const VOTES_PER_MINUTE = 30;

/**
 * 052 EARS-5, EARS-6, EARS-8 — the poll as a viewer of the room reads and
 * answers it, behind the one gate of 006. What a poll is and how a vote is
 * stored lives in `event-polls`.
 */
@Controller({ path: "events", version: "1" })
export class RoomPollsController {
  constructor(
    @Inject(RoomService) private readonly room: RoomService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  @Get(":idOrSlug/poll")
  @Authz({
    access: "authenticated",
    roles: ["doctor_guest"],
    check: "policy",
    audit: "none",
    tests: ["EARS-5", "EARS-8", "EARS-13"],
  })
  @ApiOkResponse({ type: CurrentEventPollDto })
  current(
    @Param("idOrSlug") idOrSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<CurrentEventPoll> {
    return gated(req, async (sub) => {
      await this.limit("event-poll-read", sub, READS_PER_MINUTE);
      return answer(() => this.room.currentPoll(idOrSlug, sub));
    });
  }

  @Post(":idOrSlug/polls/:pollId/vote")
  @HttpCode(200)
  @Authz({
    access: "authenticated",
    roles: ["doctor_guest"],
    // The policy checks the registration; the state of the poll stands for
    // «live». The stored vote is its own record, so there is no audit event.
    check: "policy",
    audit: "none",
    tests: ["EARS-6", "EARS-8", "EARS-13"],
  })
  @ApiOkResponse({ type: EventPollVoteAckDto })
  @ApiBadRequestResponse({ type: EventPollVoteRefusalDto })
  @ApiConflictResponse({ type: EventPollVoteRefusalDto })
  vote(
    @Param("idOrSlug") idOrSlug: string,
    @Param("pollId") pollId: string,
    @Body() { optionIds }: CastEventPollVoteRequestDto,
    @Req() req: FastifyRequest,
  ): Promise<EventPollVoteAck> {
    return gated(req, async (sub) => {
      await this.limit("event-poll-vote", sub, VOTES_PER_MINUTE);
      if (!CANONICAL_UUID_REGEX.test(pollId))
        throw new NotFoundException("poll not found");
      return answer(() =>
        this.room.castVote(
          idOrSlug,
          sub,
          { pollId, optionIds, receivedAt: requestReceivedAt() },
          {
            actor: sub,
            key: this.idempotency.requireKey(
              req.headers[IDEMPOTENCY_KEY_HEADER],
            ),
            method: "POST",
            route: "/v1/events/:idOrSlug/polls/:pollId/vote",
            fingerprint: this.idempotency.fingerprint({
              method: "POST",
              path: req.url,
              payload: { optionIds },
            }),
          },
        ),
      );
    });
  }

  private async limit(
    surface: string,
    sub: string,
    perMinute: number,
  ): Promise<void> {
    if (!(await this.limits.tryConsumeAccount(surface, sub, perMinute)))
      throw new HttpException(GENERIC_THROTTLED, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** The refusals of the poll itself; those of the gate are left to {@link gated}. */
async function answer<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await withProtocolRefusalShape(run);
  } catch (err) {
    if (err instanceof EventPollVoteRefusedError)
      throw err.refusal.code === "invalid-choice"
        ? new BadRequestException(err.refusal)
        : new ConflictException(err.refusal);
    if (err instanceof EventPollNotFoundError)
      throw new NotFoundException(err.message);
    throw err;
  }
}
