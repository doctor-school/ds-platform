import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { callerIsStaff } from "../auth/staff-role.js";
import type { FastifyRequest } from "fastify";
import type {
  PostChatMessageAck,
  PresenceHeartbeatAck,
  RoomConfig,
} from "@ds/schemas";
import { Authz } from "../authz/index.js";
import { gated } from "./gated.js";
import { PostChatMessageRequestDto } from "./room.dto.js";
import { RoomService } from "./room.service.js";

/**
 * 006 room surface — the EARS-1 server-side admission gate + the `RoomConfig`
 * grant read (design §2, §7) and the EARS-4 gated heartbeat command (design §5).
 *
 * - `GET /v1/events/:idOrSlug/room` → `RoomConfig` (EARS-1): the server-issued
 *   `RoomAccess` grant, served **only** to a caller the gate admits —
 *   authenticated ∧ registered (005 `EventRoster`) ∧ event `live`. A guest, an
 *   unregistered doctor, or a non-`live` event is refused SERVER-SIDE (401 /
 *   403 / 409) and never receives room content; the three refusals drive the
 *   EARS-6 access branches (auth 003 / register 005 / not-live 004).
 * - `POST /v1/events/:idOrSlug/heartbeat` → `PresenceHeartbeatAck` (EARS-4):
 *   behind the SAME gate, appends one durable append-only presence beat
 *   `(doctor, event, instant)`; an ungated caller (401 / 403 / 409) appends
 *   NOTHING (EARS-8). Presence is server-authoritative — the instant is
 *   server-stamped, never a client-trusted count.
 *
 * Both are the **`policy` auth_check** in the webinar domain (004 added the
 * `public` reads, 005 the `fast-path` `doctor_guest` writes/reads): the
 * registration-and-live gate is a resource-scoped policy evaluation beyond a
 * role fast-path (EARS-8; design §2). The global `AuthzGuard` refuses an
 * unauthenticated caller (401) and any non-`doctor_guest` role (403) before the
 * handler runs — the role is a necessary precondition — and each handler
 * evaluates the resource-scoped condition (registered ∧ live) via
 * {@link RoomService}, refusing server-side. Per-caller ⇒ never shared-cacheable.
 */
@Controller({ path: "events", version: "1" })
export class RoomController {
  constructor(private readonly room: RoomService) {}

  @Get(":idOrSlug/room")
  @Header("Cache-Control", "private, no-store")
  @Authz({
    access: "authenticated",
    roles: ["doctor_guest"],
    // Resource-scoped policy: role alone is necessary but not sufficient — the
    // registration-and-live gate is evaluated in RoomService (design §2). No
    // object-level ABAC predicate, so no IPolicyEngine (DSO-27) dependency.
    check: "policy",
    audit: "none",
    tests: ["EARS-1", "EARS-8"],
  })
  config(
    @Param("idOrSlug") idOrSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<RoomConfig> {
    return gated(req, (sub) =>
      this.room.roomConfig(idOrSlug, sub, callerIsStaff(req)),
    );
  }

  @Post(":idOrSlug/heartbeat")
  @HttpCode(200)
  @Authz({
    access: "authenticated",
    roles: ["doctor_guest"],
    // Same resource-scoped policy as the config read: the registration-and-live
    // gate is evaluated in RoomService before any beat is appended (design §2,
    // §5). A beat is a low-stakes domain write, not an auth/security event — no
    // AuthAuditLog emission (the durable record IS the presence_beats row).
    check: "policy",
    audit: "none",
    tests: ["EARS-4", "EARS-8"],
  })
  heartbeat(
    @Param("idOrSlug") idOrSlug: string,
    @Req() req: FastifyRequest,
  ): Promise<PresenceHeartbeatAck> {
    return gated(req, (sub) =>
      this.room.recordHeartbeat(idOrSlug, sub, callerIsStaff(req)),
    );
  }

  @Post(":idOrSlug/chat")
  @HttpCode(200)
  @Authz({
    access: "authenticated",
    roles: ["doctor_guest"],
    // Same resource-scoped policy as the config read + the heartbeat: the
    // registration-and-live gate is evaluated in RoomService BEFORE any Centrifugo
    // publish (design §2, §4). A post is a transient realtime fan-out, not the
    // durable presence record, and not an auth/security event — no AuthAuditLog.
    check: "policy",
    audit: "none",
    tests: ["EARS-3", "EARS-8"],
  })
  chat(
    @Param("idOrSlug") idOrSlug: string,
    @Body() dto: PostChatMessageRequestDto,
    @Req() req: FastifyRequest,
  ): Promise<PostChatMessageAck> {
    return gated(req, (sub) =>
      this.room.postChatMessage(idOrSlug, sub, dto.text),
    );
  }
}
