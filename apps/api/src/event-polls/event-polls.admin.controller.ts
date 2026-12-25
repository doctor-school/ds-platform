import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
} from "@nestjs/swagger";
import {
  CANONICAL_UUID_REGEX,
  type EventPollAdmin,
  type EventPollAdminList,
  type EventPollDeleted,
  IDEMPOTENCY_KEY_HEADER,
} from "@ds/schemas";
import type { FastifyRequest } from "fastify";
import { Authz, type AuthzMeta } from "../authz/index.js";
import { withProtocolRefusalShape } from "../taxonomy/protocol-refusal-shape.js";
import { IdempotencyService } from "../taxonomy/idempotency.service.js";
import {
  CreateEventPollRequestDto,
  EventPollAdminDto,
  EventPollAdminListDto,
  EventPollDeletedDto,
  EventPollRefusalDto,
  OpenEventPollRequestDto,
  UpdateEventPollRequestDto,
} from "./event-polls.dto.js";
import {
  EventPollNotFoundError,
  EventPollRefusedError,
} from "./event-polls.errors.js";
import type { PollCommand } from "./event-poll-commands.js";
import { EventPollsService } from "./event-polls.service.js";

const BASE = "/v1/admin/events/:id/polls";

const STAFF: Pick<AuthzMeta, "access" | "roles" | "check"> = {
  access: "authenticated",
  roles: ["platform_admin", "broadcast_director"],
  check: "fast-path",
};
const WRITE: Omit<AuthzMeta, "tests"> = {
  ...STAFF,
  audit: "low-stakes",
  revalidate: "live",
};

/** 052 slice 1 — polls in the event card of the admin (052-design «The admin»). */
@Controller({ path: "admin/events/:id/polls", version: "1" })
export class EventPollsAdminController {
  constructor(
    @Inject(EventPollsService) private readonly polls: EventPollsService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
  ) {}

  @Get()
  @Authz({ ...STAFF, audit: "none", tests: ["EARS-12", "EARS-13"] })
  @ApiOkResponse({ type: EventPollAdminListDto })
  list(@Param("id") id: string): Promise<EventPollAdminList> {
    return answer([id], () => this.polls.list(id));
  }

  @Post()
  @HttpCode(201)
  @Authz({ ...WRITE, tests: ["EARS-1", "EARS-13"] })
  @ApiCreatedResponse({ type: EventPollAdminDto })
  @ApiConflictResponse({ type: EventPollRefusalDto })
  create(
    @Param("id") id: string,
    @Body() body: CreateEventPollRequestDto,
    @Req() req: FastifyRequest,
  ): Promise<EventPollAdmin> {
    return answer([id], () =>
      this.polls.create(id, body, this.command(req, "POST", BASE, body)),
    );
  }

  @Patch(":pollId")
  @Authz({ ...WRITE, tests: ["EARS-1", "EARS-13"] })
  @ApiOkResponse({ type: EventPollAdminDto })
  @ApiConflictResponse({ type: EventPollRefusalDto })
  update(
    @Param("id") id: string,
    @Param("pollId") pollId: string,
    @Body() body: UpdateEventPollRequestDto,
    @Req() req: FastifyRequest,
  ): Promise<EventPollAdmin> {
    return answer([id, pollId], () =>
      this.polls.update(
        id,
        pollId,
        body,
        this.command(req, "PATCH", `${BASE}/:pollId`, body),
      ),
    );
  }

  @Delete(":pollId")
  @Authz({ ...WRITE, tests: ["EARS-1", "EARS-13"] })
  @ApiOkResponse({ type: EventPollDeletedDto })
  @ApiConflictResponse({ type: EventPollRefusalDto })
  delete(
    @Param("id") id: string,
    @Param("pollId") pollId: string,
    @Req() req: FastifyRequest,
  ): Promise<EventPollDeleted> {
    return answer([id, pollId], () =>
      this.polls.delete(
        id,
        pollId,
        this.command(req, "DELETE", `${BASE}/:pollId`),
      ),
    );
  }

  @Post(":pollId/open")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-2", "EARS-3", "EARS-13"] })
  @ApiOkResponse({ type: EventPollAdminDto })
  @ApiConflictResponse({ type: EventPollRefusalDto })
  open(
    @Param("id") id: string,
    @Param("pollId") pollId: string,
    @Body() body: OpenEventPollRequestDto,
    @Req() req: FastifyRequest,
  ): Promise<EventPollAdmin> {
    return answer([id, pollId], () =>
      this.polls.open(
        id,
        pollId,
        body,
        this.command(req, "POST", `${BASE}/:pollId/open`, body),
      ),
    );
  }

  @Post(":pollId/close")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-4", "EARS-13"] })
  @ApiOkResponse({ type: EventPollAdminDto })
  @ApiConflictResponse({ type: EventPollRefusalDto })
  close(
    @Param("id") id: string,
    @Param("pollId") pollId: string,
    @Req() req: FastifyRequest,
  ): Promise<EventPollAdmin> {
    return answer([id, pollId], () =>
      this.polls.close(
        id,
        pollId,
        this.command(req, "POST", `${BASE}/:pollId/close`),
      ),
    );
  }

  private command(
    req: FastifyRequest,
    method: string,
    route: string,
    payload: unknown = null,
  ): PollCommand {
    return {
      actor: (req as { user?: { sub?: string } }).user?.sub ?? null,
      key: this.idempotency.requireKey(req.headers[IDEMPOTENCY_KEY_HEADER]),
      method,
      route,
      fingerprint: this.idempotency.fingerprint({
        method,
        path: req.url,
        payload,
      }),
    };
  }
}

/** Run a poll request and answer its refusals in the shape of the event surface. */
async function answer<T>(
  ids: readonly string[],
  run: () => Promise<T>,
): Promise<T> {
  if (!ids.every((id) => CANONICAL_UUID_REGEX.test(id)))
    throw new NotFoundException("not found");
  try {
    return await withProtocolRefusalShape(run);
  } catch (err) {
    if (err instanceof EventPollRefusedError)
      throw new ConflictException(err.refusal);
    if (err instanceof EventPollNotFoundError)
      throw new NotFoundException(err.message);
    throw err;
  }
}
