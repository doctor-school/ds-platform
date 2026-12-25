import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { FastifyRequest } from "fastify";
import {
  RegistrationEventNotFoundError,
  UnknownSubjectError,
} from "../registration/registration.service.js";
import { ChatUnavailableError } from "../room-channel/chat.gateway.js";
import {
  NotRegisteredError,
  RoomEventNotFoundError,
  RoomNotLiveError,
} from "./room.service.js";

/**
 * Shared handler shell of every gated room operation: resolve the authenticated
 * subject (the guard guarantees one; a null `sub` is fail-closed defence in depth
 * → 401, never a silent success, EARS-8), run the operation, and map the domain
 * gate errors to their HTTP refusals identically for all of them — the config
 * read, the heartbeat append, the chat post, the poll read and the vote refuse on
 * exactly the same rule.
 */
export async function gated<T>(
  req: FastifyRequest,
  op: (sub: string) => Promise<T>,
): Promise<T> {
  const sub = (req as { user?: { sub?: string } }).user?.sub;
  if (!sub) throw new UnauthorizedException("authentication required");
  try {
    return await op(sub);
  } catch (err) {
    // A missing event is a 404 (indistinguishable from an unknown slug).
    if (
      err instanceof RoomEventNotFoundError ||
      err instanceof RegistrationEventNotFoundError
    ) {
      throw new NotFoundException("event not found");
    }
    // An unregistered caller is refused (403) → portal routes to register (005).
    if (err instanceof NotRegisteredError) {
      throw new ForbiddenException("registration required for this room");
    }
    // A non-`live` event is refused (409) → portal shows the 004 lifecycle state.
    if (err instanceof RoomNotLiveError) {
      throw new ConflictException({
        message: "the room is not open in the event's current state",
        state: err.state,
      });
    }
    // An authenticated subject with no 003 mirror row cannot own a
    // registration — a 401, never a silent admission (EARS-8).
    if (err instanceof UnknownSubjectError) {
      throw new UnauthorizedException("authentication required");
    }
    // Chat transport (Centrifugo) is momentarily unreachable — a 503, so the
    // gated command surfaces the failure rather than reporting a phantom post
    // (EARS-3). The gate already passed; only the fan-out could not complete.
    if (err instanceof ChatUnavailableError) {
      throw new ServiceUnavailableException("chat is temporarily unavailable");
    }
    throw err;
  }
}
