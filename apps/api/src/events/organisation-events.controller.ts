import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Query,
  UseFilters,
} from "@nestjs/common";
import {
  type OrganisationEventCounts,
  type OrganisationEvents,
  OrganisationEventsQuerySchema,
  type RawQueryRecord,
} from "@ds/schemas";
import { Authz } from "../authz/index.js";
import { PublicOrganisationsService } from "../taxonomy/public-organisations.service.js";
import { parseExtent } from "../taxonomy/section-extent.js";
import { TaxonomyProblemFilter } from "../taxonomy/taxonomy.problem-filter.js";
import { EventsService } from "./events.service.js";

/**
 * 032 EARS-29, EARS-30, EARS-32 (#5006, #5007) — the events of one partner and
 * the event numbers of the partners catalogue, for a signed-in visitor only: the global guard answers a guest 401 before the handler runs.
 * Declared here for the reason `expert-broadcasts.public.controller.ts` gives.
 */
@Controller({ path: "organisations", version: "1" })
@UseFilters(TaxonomyProblemFilter)
export class OrganisationEventsController {
  constructor(
    @Inject(PublicOrganisationsService)
    private readonly organisations: PublicOrganisationsService,
    @Inject(EventsService) private readonly events: EventsService,
  ) {}

  @Get("event-counts")
  @Header("Cache-Control", "no-store")
  @Authz({
    access: "authenticated",
    // The v1 authenticated baseline (authz.types §ROLES).
    roles: ["doctor_guest"],
    check: "fast-path",
    audit: "none",
    tests: ["EARS-29", "EARS-32"],
  })
  counts(): Promise<OrganisationEventCounts> {
    return this.events.organisationEventCounts();
  }

  @Get(":slug/events")
  @Header("Cache-Control", "no-store")
  @Authz({
    access: "authenticated",
    // The v1 authenticated baseline (authz.types §ROLES).
    roles: ["doctor_guest"],
    check: "fast-path",
    audit: "none",
    tests: ["EARS-15", "EARS-29", "EARS-30"],
  })
  async read(
    @Param("slug") slug: string,
    @Query() rawQuery: RawQueryRecord,
  ): Promise<OrganisationEvents> {
    const limit = parseExtent(OrganisationEventsQuerySchema, rawQuery);
    const { id } = await this.organisations.resolve(slug);
    return this.events.listBroadcastsOf({ kind: "organisation", id }, limit);
  }
}
