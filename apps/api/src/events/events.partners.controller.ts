import {
  Controller,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
} from "@nestjs/common";
import { ApiOkResponse } from "@nestjs/swagger";
import type { EventPartners } from "@ds/schemas";
import { Authz } from "../authz/index.js";
import { EventPartnersDto } from "./events.dto.js";
import { EventsService } from "./events.service.js";

/**
 * 020 EARS-17 (#4985) — `GET /v1/events/:idOrSlug/partners`, the one read that
 * names an event's partners.
 *
 * A guest never learns them, so the names cannot sit on the public event read:
 * that body is identical for every caller and shared-cacheable (004 EARS-1).
 * This route is the second read beside it, on the model of the 014 playback
 * read: the global `AuthzGuard` answers a guest 401 before the handler runs, and
 * `no-store` keeps the body out of any shared cache. The role check admits a
 * session holding `doctor_guest`, the baseline every doctor account carries; a
 * session without it (a staff account holding only `platform_admin`) is 403, as
 * on the playback read. No registration for the event is checked.
 */
@Controller({ path: "events", version: "1" })
export class EventsPartnersController {
  // Explicit @Inject token — the endpoint-authz gate boots this graph under
  // `tsx`, which emits no `design:paramtypes` (apps/api/src/taxonomy/README.md).
  constructor(@Inject(EventsService) private readonly events: EventsService) {}

  @Get(":idOrSlug/partners")
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({ type: EventPartnersDto })
  @Authz({
    access: "authenticated",
    // The v1 authenticated baseline (authz.types §ROLES), as on the 014
    // playback read.
    roles: ["doctor_guest"],
    check: "fast-path",
    audit: "none",
    tests: ["EARS-17"],
  })
  async read(@Param("idOrSlug") idOrSlug: string): Promise<EventPartners> {
    const found = await this.events.eventPartners(idOrSlug);
    // A draft and an unknown key are the SAME 404, as on the public read.
    if (!found) throw new NotFoundException("event not found");
    return found;
  }
}
