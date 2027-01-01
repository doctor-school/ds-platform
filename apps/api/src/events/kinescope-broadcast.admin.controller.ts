import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { ApiOkResponse } from "@nestjs/swagger";
import {
  CANONICAL_UUID_REGEX,
  type KinescopeBroadcastRead,
  type KinescopeIngest,
} from "@ds/schemas";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Authz, type AuthzMeta } from "../authz/index.js";
import { withProtocolRefusalShape } from "../taxonomy/protocol-refusal-shape.js";
import {
  actorSub,
  asStreamRefusal,
  requireIfMatch,
} from "./event-command-http.js";
import { KinescopeBroadcastReadDto, KinescopeIngestDto } from "./events.dto.js";
import { KinescopeBroadcastCommands } from "./kinescope-broadcast.commands.js";

/** The roles that edit the stream (007 EARS-8, 049 EARS-7), and nobody else. */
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

/** 007 EARS-29…EARS-31 (007 design, «Commands and endpoints») — the broadcast of an event. */
@Controller({ path: "admin/events/:id/kinescope-broadcast", version: "1" })
export class KinescopeBroadcastAdminController {
  constructor(
    @Inject(KinescopeBroadcastCommands)
    private readonly commands: KinescopeBroadcastCommands,
  ) {}

  /** The record alone; Kinescope is not asked. */
  @Get()
  @Authz({ ...STAFF, audit: "none", tests: ["EARS-30", "EARS-34", "EARS-8"] })
  @ApiOkResponse({ type: KinescopeBroadcastReadDto })
  read(@Param("id") id: string): Promise<KinescopeBroadcastRead> {
    return answer(id, () => this.commands.read(id));
  }

  /** `CreateKinescopeBroadcast`; on a `failed` record, the repeat. Needs `If-Match`. */
  @Post()
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-29", "EARS-30", "EARS-34", "EARS-8"] })
  @ApiOkResponse({ type: KinescopeBroadcastReadDto })
  async create(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
  ): Promise<KinescopeBroadcastRead> {
    const { version } = await withProtocolRefusalShape(async () =>
      requireIfMatch(req),
    );
    return answer(id, () => this.commands.create(id, actorSub(req), version));
  }

  /** «Проверить сейчас»: the lookup of an unknown outcome, at once. */
  @Post("check")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-30", "EARS-8"] })
  @ApiOkResponse({ type: KinescopeBroadcastReadDto })
  check(@Param("id") id: string): Promise<KinescopeBroadcastRead> {
    return answer(id, () => this.commands.check(id));
  }

  /**
   * «Показать сервер и ключ»: a secret, read from Kinescope now. A `POST`, because
   * each showing writes an audit row and nothing between may keep the answer. It
   * ignores an `Idempotency-Key`: the record of that header stores answers.
   */
  @Post("ingest")
  @HttpCode(200)
  @Authz({ ...WRITE, tests: ["EARS-31", "EARS-8"] })
  @ApiOkResponse({ type: KinescopeIngestDto })
  ingest(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<KinescopeIngest> {
    void reply.header("cache-control", "no-store");
    return answer(id, () => this.commands.ingest(id, actorSub(req)));
  }
}

async function answer<T>(id: string, run: () => Promise<T | null>): Promise<T> {
  let result: T | null = null;
  try {
    if (CANONICAL_UUID_REGEX.test(id)) result = await run();
  } catch (err) {
    throw asStreamRefusal(err);
  }
  if (result === null) throw new NotFoundException("event not found");
  return result;
}
