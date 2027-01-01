import {
  ConflictException,
  PreconditionFailedException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import {
  IF_MATCH_HEADER,
  KINESCOPE_BROADCAST_NOT_READY,
  KINESCOPE_NOT_CONFIGURED,
  KINESCOPE_UNAVAILABLE,
  parseIfMatchVersion,
} from "@ds/schemas";
import { asBusyRefusal, TaxonomyError } from "../taxonomy/taxonomy.errors.js";
import {
  EventNotFinishedError,
  EventVersionConflictError,
  InvalidTransitionError,
  StreamNotConfigurableError,
} from "./events.service.js";
import {
  KinescopeBroadcastNotReadyError,
  KinescopeNotConfiguredError,
  KinescopeUnavailableError,
} from "../event-broadcast/event-broadcast.errors.js";

// The HTTP half every admin command on an event shares (007 design §7): the acting
// account, the precondition and the domain refusals as their answers.

/**
 * The acting admin's Zitadel `sub` — the actor half of both the audit row
 * (ADR-0003 §6) and the idempotency record's identity binding. Null only if
 * unresolved; the `AuthzGuard` has already refused any unauthenticated caller.
 */
export function actorSub(req: FastifyRequest): string | null {
  return (req as { user?: { sub?: string } }).user?.sub ?? null;
}

/**
 * #1593 — the precondition the lifecycle commands, the two authoring saves
 * (007 EARS-25) and the creation of a broadcast (EARS-29) carry, in the contract
 * 014's recordings surface already established. Absent or blank is 428
 * `PRECONDITION_REQUIRED`; present but not a validator this API issued is 412
 * `PRECONDITION_FAILED`, because a syntactically unusable validator asserts
 * nothing and therefore cannot pass — treating it as «no precondition» would
 * turn a malformed header into a bypass of the whole mechanism.
 *
 * Raised as a `TaxonomyError` and re-shaped by `withProtocolRefusalShape`
 * onto THIS surface's `{ code, message }` body: the codes are the shared ones,
 * the envelope stays the events surface's own.
 *
 * @returns the raw header (it joins a fenced command idempotency fingerprint —
 * the same key against a different validator is a different bound request) and
 * the parsed version.
 */
export function requireIfMatch(req: FastifyRequest): {
  raw: string;
  version: number;
} {
  const raw = req.headers[IF_MATCH_HEADER] as string | undefined;
  if (!raw || raw.trim().length === 0) {
    throw new TaxonomyError(
      "PRECONDITION_REQUIRED",
      "a write to an event must carry the If-Match of the version it was read at",
    );
  }
  const version = parseIfMatchVersion(raw);
  if (version === null) {
    throw new TaxonomyError(
      "PRECONDITION_FAILED",
      "the If-Match validator is not one this API issued",
    );
  }
  return { raw, version };
}

/** The refusals of the stream and of its Kinescope broadcast (007 EARS-29…32). */
export function asStreamRefusal(err: unknown): unknown {
  if (err instanceof StreamNotConfigurableError) {
    return new ConflictException({
      message: "stream config is not editable in the event's current state",
      state: err.state,
    });
  }
  if (err instanceof KinescopeBroadcastNotReadyError) {
    return new ConflictException({
      code: KINESCOPE_BROADCAST_NOT_READY,
      message: "the event has no ready Kinescope broadcast",
    });
  }
  if (err instanceof KinescopeNotConfiguredError) {
    return new ConflictException({
      code: KINESCOPE_NOT_CONFIGURED,
      message: "this environment cannot create a Kinescope broadcast",
    });
  }
  if (err instanceof KinescopeUnavailableError) {
    return new ServiceUnavailableException({
      code: KINESCOPE_UNAVAILABLE,
      message: "Kinescope did not answer",
    });
  }
  return asTransitionRefusal(err);
}

/**
 * Map a domain transition refusal onto its 409, or return the error untouched
 * for the global filter. The refusal CODES are the ones 014-design §3.1 + §11
 * name — `EVENT_NOT_FINISHED` (nothing published to archive) and
 * `INVALID_TRANSITION` (an edge absent from the event's own machine) — and
 * they are emitted from one place so the bare EARS-7 command and every named
 * command answer the same body for the same domain refusal.
 */
export function asTransitionRefusal(err: unknown): unknown {
  // 014 EARS-25 (#1741) — the archive gate's refusal. The same code 014 §3
  // already uses for «this event is not in a state where a recording may be
  // published», read from the other direction: nothing published to archive.
  if (err instanceof EventNotFinishedError) {
    return new ConflictException({
      code: "EVENT_NOT_FINISHED",
      message: "event has no published recording to archive",
      eventId: err.eventId,
    });
  }
  if (err instanceof InvalidTransitionError) {
    return new ConflictException({
      code: "INVALID_TRANSITION",
      message: "illegal lifecycle transition",
      from: err.from,
      to: err.to,
    });
  }
  // #1593 — the stale-validator refusal. Emitted from the same one place as the
  // domain refusals so every command answers the same body for it, and NOT
  // fenced-stored by a fenced command: unlike the domain 409s it is not a property of
  // the bound request against a row state — re-reading and retrying is exactly
  // what the caller is being told to do, so freezing it into the record would
  // make the correct next request unanswerable under that key.
  if (err instanceof EventVersionConflictError) {
    return new PreconditionFailedException({
      code: "PRECONDITION_FAILED",
      message: "the event changed since it was read; reload and retry",
    });
  }
  // 024 EARS-65 — the end of an event waits for a change of a course it bears on.
  return asBusyRefusal(err) ?? err;
}
