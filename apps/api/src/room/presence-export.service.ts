import { Inject, Injectable } from "@nestjs/common";
import type { EventPresence } from "@ds/schemas";
import {
  eventIsOver,
  ParticipationOutcomesService,
} from "./participation-outcomes.service.js";
import { RoomRepository } from "./room.repository.js";

/** The event whose export was requested does not exist. */
export class PresenceExportEventNotFoundError extends Error {
  constructor(readonly idOrSlug: string) {
    super(`event not found: ${idOrSlug}`);
    this.name = "PresenceExportEventNotFoundError";
  }
}

/** The event has not ended, so its registrations have no outcome to export. */
export class PresenceExportEventNotOverError extends Error {
  constructor(
    readonly idOrSlug: string,
    readonly state: string,
  ) {
    super(
      `event ${idOrSlug} has not ended (state: ${state}); the outcomes are written when it ends`,
    );
    this.name = "PresenceExportEventNotOverError";
  }
}

/**
 * 006 EARS-5 — the sponsor export of one event: the stored outcomes of those who
 * attended (ADR-0016 design §2.19), computed and migrated alike, never the
 * beats. It is an ops read of the `presence:export` CLI, never a public surface
 * (006 EARS-8).
 */
@Injectable()
export class PresenceExportService {
  constructor(
    @Inject(RoomRepository) private readonly rooms: RoomRepository,
    @Inject(ParticipationOutcomesService)
    private readonly outcomes: ParticipationOutcomesService,
  ) {}

  /** `idOrSlug` resolves as the room gate resolves it. */
  async exportEvent(idOrSlug: string): Promise<EventPresence> {
    const event = await this.rooms.findEventForRoom(idOrSlug);
    if (!event) throw new PresenceExportEventNotFoundError(idOrSlug);
    if (!eventIsOver(event.state))
      throw new PresenceExportEventNotOverError(idOrSlug, event.state);
    return {
      eventId: event.id,
      doctors: await this.outcomes.attendees(event.id),
    };
  }
}
