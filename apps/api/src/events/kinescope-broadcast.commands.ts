import { randomUUID } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { auditLedger, type DrizzleHandle } from "@ds/db";
import type { KinescopeBroadcastRead, KinescopeIngest } from "@ds/schemas";
import { DRIZZLE_DB } from "../database/database.tokens.js";
import {
  KINESCOPE_API,
  type KinescopeApi,
} from "../integrations/kinescope/kinescope.types.js";
import { describeError } from "../integrations/kinescope/record-first.js";
import { EventsRepository } from "./events.repository.js";
import { assertStreamConfigurable, assertVersion } from "./events.service.js";
import {
  KinescopeBroadcastNotReadyError,
  KinescopeNotConfiguredError,
  KinescopeUnavailableError,
} from "../event-broadcast/event-broadcast.errors.js";
import { KinescopeBroadcastService } from "../event-broadcast/event-broadcast.service.js";

/** One row per showing of the stream key, without the key (007 EARS-31). */
export const STREAM_KEY_SHOWN_AUDIT_TYPE = "event.stream_key_shown";

/** 007 EARS-29…EARS-31 — what an operator does with the broadcast of an event. */
@Injectable()
export class KinescopeBroadcastCommands {
  private readonly logger = new Logger("KinescopeBroadcast");
  /** Below the 30 seconds of the admin's proxy. */
  answerLimitMs = 25_000;

  constructor(
    @Inject(DRIZZLE_DB) private readonly db: DrizzleHandle["db"],
    @Inject(KINESCOPE_API) private readonly kinescope: KinescopeApi | null,
    @Inject(EventsRepository) private readonly events: EventsRepository,
    @Inject(KinescopeBroadcastService)
    private readonly broadcasts: KinescopeBroadcastService,
  ) {}

  /** `null` = no such event, as in every method below. */
  async read(eventId: string): Promise<KinescopeBroadcastRead | null> {
    return (await this.events.findById(eventId))
      ? this.broadcasts.read(eventId)
      : null;
  }

  /**
   * EARS-29, EARS-30 — `CreateKinescopeBroadcast`, and on a `failed` record the
   * repeat. A record in `creating` or `ready` is answered as it is, before the
   * version is looked at: the second press of a double click was read before the
   * first one made the stream Kinescope.
   */
  async create(
    eventId: string,
    actorSub: string | null,
    expectedVersion: number,
  ): Promise<KinescopeBroadcastRead | null> {
    let asked = false;
    const row = await this.broadcasts.request(
      eventId,
      actorSub,
      (event, current) => {
        assertStreamConfigurable(event);
        if (current && current.state !== "failed") return;
        if (!this.broadcasts.mayCreate) throw new KinescopeNotConfiguredError();
        assertVersion(event, expectedVersion);
        asked = true;
      },
    );
    if (!row) return null;
    if (asked) await this.work(row.id);
    return this.broadcasts.read(eventId);
  }

  /**
   * EARS-30 — «Проверить сейчас»: the pass of the sweep, at once. A record the sweep
   * has made `ready` meanwhile is the answer already.
   */
  async check(eventId: string): Promise<KinescopeBroadcastRead | null> {
    if (!(await this.events.findById(eventId))) return null;
    const row = await this.broadcasts.find(eventId);
    if (row?.state !== "creating" && row?.state !== "ready")
      throw new KinescopeBroadcastNotReadyError();
    if (row.state === "creating") await this.work(row.id);
    return this.broadcasts.read(eventId);
  }

  /**
   * EARS-31 — the server and the key, read from Kinescope now and kept nowhere. The
   * audit row is committed before the answer: a showing without one cannot happen.
   */
  async ingest(
    eventId: string,
    actorSub: string | null,
  ): Promise<KinescopeIngest | null> {
    const found = await this.events.findById(eventId);
    if (!found) return null;
    assertStreamConfigurable(found.event);
    const { embedRef } = await this.broadcasts.streamOf(eventId);
    const ingest = await this.readIngest(eventId, embedRef);
    await this.db.insert(auditLedger).values({
      eventId: randomUUID(),
      eventType: STREAM_KEY_SHOWN_AUDIT_TYPE,
      subjectId: actorSub,
      metadata: { aggregateId: eventId },
    });
    return ingest;
  }

  private async readIngest(
    eventId: string,
    kinescopeEventId: string,
  ): Promise<KinescopeIngest> {
    if (!this.broadcasts.available) throw new KinescopeUnavailableError();
    let ingest: KinescopeIngest | null;
    try {
      ingest = await this.kinescope!.getLiveIngest(kinescopeEventId);
    } catch (err) {
      this.logger.warn(
        `ingest of event ${eventId} not read: ${describeError(err)}`,
      );
      throw new KinescopeUnavailableError();
    }
    if (ingest) return ingest;
    this.logger.error(
      `the Kinescope event ${kinescopeEventId} of event ${eventId} is gone`,
    );
    throw new KinescopeUnavailableError();
  }

  /**
   * The operator's pass. One that takes longer than the admin's proxy waits goes on
   * by itself, and the card reads the record again.
   */
  private async work(id: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      this.broadcasts.workNow(id),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, this.answerLimitMs);
      }),
    ]);
    clearTimeout(timer);
  }
}
