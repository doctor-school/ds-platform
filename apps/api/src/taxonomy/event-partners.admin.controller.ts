import {
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  CANONICAL_UUID_REGEX,
  CreateEventPartnerRequestSchema,
  IDEMPOTENCY_KEY_HEADER,
  IF_MATCH_HEADER,
  LIFECYCLE_IMPACT_TOKEN_HEADER,
  type LifecycleImpact,
  LifecycleImpactQuerySchema,
  parseIfMatchVersion,
  type EventPartnerAdminList,
  EventPartnerAdminListQuerySchema,
  UpdateEventPartnerRequestSchema,
} from "@ds/schemas";
import { Authz } from "../authz/index.js";
import {
  type IdempotencyOutcome,
  IdempotencyService,
} from "./idempotency.service.js";
import { LifecycleImpactService } from "./lifecycle-impact.service.js";
import { EventPartnersService } from "./event-partners.service.js";
import { TaxonomyError } from "./taxonomy.errors.js";
import { TaxonomyProblemFilter } from "./taxonomy.problem-filter.js";

// ADR-0016 design §2.17 (#4609) — the admin surface of the event↔organisation
// link, the event twin of `project-partners.admin.controller`: the same join
// contract — `platform_admin` enforced by the route guard BEFORE validation or
// idempotency, a canonical UUID `Idempotency-Key` on every mutation, `If-Match`
// on every edit of an existing row, impact-gated retire/restore, RFC 7807
// through the shared filter.
//
// `eventId`/`partnerId` are NOT patchable — re-pointing a link would rewrite
// history the audit ledger already attributes to the original pair, so a
// re-point is `retire` + a new link. The update DTO carries the role, the
// partnership level, the note and `isPrimary`.

const SCOPE = "taxonomy.event-partners";

@Controller({ path: "admin/event-partners", version: "1" })
@UseFilters(TaxonomyProblemFilter)
export class EventPartnersAdminController {
  // Explicit @Inject tokens — the root-level authz gate boots this graph under
  // `tsx`, which emits no `design:paramtypes`.
  constructor(
    @Inject(EventPartnersService)
    private readonly links: EventPartnersService,
    @Inject(IdempotencyService)
    private readonly idempotency: IdempotencyService,
    @Inject(LifecycleImpactService)
    private readonly impact: LifecycleImpactService,
  ) {}

  /**
   * The join list: offset pagination filtered by `eventId`, `partnerId`,
   * `isPrimary` and `status`, retired links excluded unless asked for. One
   * route serves both panel directions (event→partners, partner→events).
   */
  @Get()
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    audit: "none",
    tests: ["#4609"],
  })
  list(
    @Query() rawQuery: Record<string, string>,
  ): Promise<EventPartnerAdminList> {
    const parsed = EventPartnerAdminListQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "invalid list query",
        parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      );
    }
    return this.links.list(parsed.data);
  }

  /**
   * `POST /v1/admin/event-partners`. A create asking for `isPrimary: true`
   * while an active primary exists is 409 `RELATIONSHIP_CONFLICT` with ZERO
   * mutation and zero audit row. The link carries the role the organisation
   * plays in the event (one of its ACTIVE 032 roles), an optional ACTIVE
   * partnership level and an optional note.
   */
  @Post()
  @HttpCode(201)
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    // #1304 (ADR-0001 §10): a state-changing admin command re-establishes the
    // role against the LIVE IdP before validation or the idempotency
    // reservation, so a revoked grant cannot leave a half-written link behind.
    revalidate: "live",
    // The domain audit row is written by feature 010's capture trigger inside
    // the command transaction (012-design §6) — this is the AUTH-audit tier.
    audit: "low-stakes",
    tests: ["#4609"],
  })
  async create(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    // 1. Key shape — before any payload work (§5.1 failure order).
    const key = this.idempotency.requireKey(
      req.headers[IDEMPOTENCY_KEY_HEADER],
    );
    // 2. Request shape + payload.
    const parsed = CreateEventPartnerRequestSchema.safeParse(
      readJsonBody(req, false),
    );
    if (!parsed.success) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "invalid event-partner link payload",
        parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      );
    }
    // 3. Fingerprint binding.
    const outcome = await this.idempotency.begin({
      key,
      scope: SCOPE,
      actorId: actorSub(req),
      method: "POST",
      route: "/v1/admin/event-partners",
      fingerprint: this.idempotency.fingerprint({
        method: "POST",
        path: "/v1/admin/event-partners",
        payload: parsed.data,
      }),
    });
    if (replayed(outcome, reply)) return outcome.replay.body;

    const { detail, etag } = await this.links.create({
      payload: parsed.data,
      lease: outcome.lease,
    });
    void reply.header("etag", etag);
    void reply.header("location", `/v1/admin/event-partners/${detail.id}`);
    return detail;
  }

  /** Detail by stable id, retired links included. */
  @Get(":id")
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    audit: "none",
    tests: ["#4609"],
  })
  async detail(
    @Param("id") id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    // A non-UUID token cannot address an admin row: the admin surface is
    // id-only, slugs belong to the public surface (§5.2).
    if (!CANONICAL_UUID_REGEX.test(id)) {
      throw new TaxonomyError("RESOURCE_NOT_FOUND");
    }
    const { detail, etag } = await this.links.detail(id);
    void reply.header("etag", etag);
    return detail;
  }

  /**
   * `PATCH /v1/admin/event-partners/:id`. Edits the SAME link's role (one of
   * the organisation's ACTIVE 032 roles), partnership level and note (set or
   * cleared) and primary mark. The ONE way the mark moves: set it on an event
   * whose seat is free, having cleared the incumbent first. Racing the
   * incumbent is 409, never a silent overwrite.
   */
  @Patch(":id")
  @HttpCode(200)
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    revalidate: "live",
    audit: "low-stakes",
    tests: ["#4609"],
  })
  async update(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    if (!CANONICAL_UUID_REGEX.test(id)) {
      throw new TaxonomyError("RESOURCE_NOT_FOUND");
    }
    const key = this.idempotency.requireKey(
      req.headers[IDEMPOTENCY_KEY_HEADER],
    );
    const rawIfMatch = requireIfMatch(req);
    const expectedVersion = requireVersion(rawIfMatch);

    const parsed = UpdateEventPartnerRequestSchema.safeParse(
      readJsonBody(req, true),
    );
    if (!parsed.success) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "invalid event-partner link payload",
        parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      );
    }

    const route = "/v1/admin/event-partners/:id";
    const outcome = await this.idempotency.begin({
      key,
      scope: SCOPE,
      actorId: actorSub(req),
      method: "PATCH",
      route,
      fingerprint: this.idempotency.fingerprint({
        method: "PATCH",
        path: `/v1/admin/event-partners/${id}`,
        payload: parsed.data,
        ifMatch: rawIfMatch,
      }),
    });
    if (replayed(outcome, reply)) return outcome.replay.body;

    const { detail, etag } = await this.links.update({
      id,
      payload: parsed.data,
      expectedVersion,
      lease: outcome.lease,
    });
    void reply.header("etag", etag);
    return detail;
  }

  /**
   * §3.1 — the lifecycle-impact PREVIEW of a link
   * move plus the signed `impactToken` that authorizes confirming exactly it.
   * A read: no idempotency record.
   */
  @Get(":id/lifecycle-impact")
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    audit: "none",
    tests: ["#4609"],
  })
  lifecycleImpact(
    @Param("id") id: string,
    @Query() rawQuery: Record<string, string>,
  ): Promise<LifecycleImpact> {
    if (!CANONICAL_UUID_REGEX.test(id)) {
      throw new TaxonomyError("RESOURCE_NOT_FOUND");
    }
    const parsed = LifecycleImpactQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new TaxonomyError(
        "VALIDATION_FAILED",
        "invalid lifecycle-impact query",
        parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      );
    }
    return this.links.lifecycleImpact(id, parsed.data.transition);
  }

  /** `POST /v1/admin/event-partners/:id/retire`, impact-gated. */
  @Post(":id/retire")
  @HttpCode(200)
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    revalidate: "live",
    audit: "low-stakes",
    tests: ["#4609"],
  })
  retire(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.transition(id, req, reply, "retire");
  }

  /**
   * `POST /v1/admin/event-partners/:id/restore`, impact-gated.
   * Restoring a row that still carries the flag while another active row took
   * it is 409, not a constraint fault.
   */
  @Post(":id/restore")
  @HttpCode(200)
  @Authz({
    access: "authenticated",
    roles: ["platform_admin"],
    check: "fast-path",
    revalidate: "live",
    audit: "low-stakes",
    tests: ["#4609"],
  })
  restore(
    @Param("id") id: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    return this.transition(id, req, reply, "restore");
  }

  /**
   * Both transitions share one body because they share the whole §3.1
   * contract, in this failure order: idempotency key shape → If-Match presence
   * → If-Match usability → impact-token presence (428
   * `LIFECYCLE_IMPACT_REQUIRED`) → the SERIALIZABLE command. No request body;
   * the token joins the idempotency fingerprint, because two confirmations
   * quoting one key but different previews are different requests.
   */
  private async transition(
    id: string,
    req: FastifyRequest,
    reply: FastifyReply,
    transition: "retire" | "restore",
  ): Promise<unknown> {
    if (!CANONICAL_UUID_REGEX.test(id)) {
      throw new TaxonomyError("RESOURCE_NOT_FOUND");
    }
    const key = this.idempotency.requireKey(
      req.headers[IDEMPOTENCY_KEY_HEADER],
    );
    const rawIfMatch = requireIfMatch(req);
    const expectedVersion = requireVersion(rawIfMatch);
    const impactToken = this.impact.requireToken(
      req.headers[LIFECYCLE_IMPACT_TOKEN_HEADER],
    );

    const route = `/v1/admin/event-partners/:id/${transition}`;
    const path = `/v1/admin/event-partners/${id}/${transition}`;
    const outcome = await this.idempotency.begin({
      key,
      scope: SCOPE,
      actorId: actorSub(req),
      method: "POST",
      route,
      fingerprint: this.idempotency.fingerprint({
        method: "POST",
        path,
        payload: { impactToken },
        ifMatch: rawIfMatch,
      }),
    });
    if (replayed(outcome, reply)) return outcome.replay.body;

    const input = { id, expectedVersion, impactToken, lease: outcome.lease };
    const { detail, etag } = await (transition === "retire"
      ? this.links.retire(input)
      : this.links.restore(input));
    void reply.header("etag", etag);
    return detail;
  }
}

/**
 * A write against an existing row must carry the `If-Match` of the version it
 * was read at — absent is 428 `PRECONDITION_REQUIRED`.
 */
function requireIfMatch(req: FastifyRequest): string {
  const raw = req.headers[IF_MATCH_HEADER] as string | undefined;
  if (!raw || raw.trim().length === 0) {
    throw new TaxonomyError(
      "PRECONDITION_REQUIRED",
      "an edit must carry the If-Match of the version it was read at",
    );
  }
  return raw;
}

/**
 * A syntactically unusable validator asserts nothing, so it cannot pass: treat
 * it as the failed precondition it is, never as "no precondition".
 */
function requireVersion(rawIfMatch: string): number {
  const expectedVersion = parseIfMatchVersion(rawIfMatch);
  if (expectedVersion === null) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "the If-Match validator is not one this API issued",
    );
  }
  return expectedVersion;
}

/**
 * Read the exact §5.1 request shape for a resource with no media slot: JSON, or
 * nothing this API accepts. A link has no file part name to accept, so
 * multipart is not "an upload in the wrong place" — it is a shape that could
 * never be satisfied, and it gets the same 415 as any other non-JSON type.
 */
function readJsonBody(req: FastifyRequest, bodyOptional: boolean): unknown {
  const contentType = String(req.headers["content-type"] ?? "");
  if (contentType && !contentType.includes("application/json")) {
    throw new TaxonomyError(
      "UNSUPPORTED_MEDIA_TYPE",
      "a event-partner link carries no media; use application/json",
    );
  }
  return req.body ?? (bodyOptional ? {} : undefined);
}

/**
 * Replay a completed record's stored outcome verbatim (§6): the exact status,
 * body and allow-listed `ETag`/`Location`.
 */
function replayed(
  outcome: IdempotencyOutcome,
  reply: FastifyReply,
): outcome is Extract<IdempotencyOutcome, { kind: "replay" }> {
  if (outcome.kind !== "replay") return false;
  void reply.status(outcome.replay.status);
  if (outcome.replay.etag) void reply.header("etag", outcome.replay.etag);
  if (outcome.replay.location) {
    void reply.header("location", outcome.replay.location);
  }
  return true;
}

/** The acting admin's subject — the actor half of the record's identity binding. */
function actorSub(req: FastifyRequest): string | null {
  return (req as { user?: { sub?: string } }).user?.sub ?? null;
}
