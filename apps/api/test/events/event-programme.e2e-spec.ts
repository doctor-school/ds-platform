import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import type { INestApplicationContext } from "@nestjs/common";
import { EventProgrammeSchema, type ProgrammePerson } from "@ds/schemas";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { FakeIdpClient } from "../../src/auth/idp/idp.fake.js";
import { IDP_CLIENT } from "../../src/auth/idp/idp.types.js";
import { DRIZZLE_POOL } from "../../src/database/database.tokens.js";
import { EventProgrammeService } from "../../src/events/event-programme.service.js";
import { TEST_EVENT_KIND_ID } from "../setup/event-classification.js";
import { deleteEventFixture } from "../setup/fixture-cleanup.js";
import { mediaFile } from "../setup/media-files.js";

// #4610 (ADR-0016 design §2.18) — the read contract of an event's programme: the
// order of days, sections, talks, people and files, and who stands for a person.

const START = "2027-05-17T07:00:00.000Z";

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "4610 event programme read (e2e)",
  () => {
    let app: INestApplicationContext;
    let pool: pg.Pool;
    let programme: EventProgrammeService;
    let eventId: string;
    const experts: string[] = [];

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(IDP_CLIENT)
        .useValue(new FakeIdpClient())
        .compile();
      app = moduleRef;
      pool = app.get<pg.Pool>(DRIZZLE_POOL);
      programme = app.get(EventProgrammeService);
    });

    afterEach(async () => {
      const days = `SELECT id FROM programme_days WHERE event_id = $1`;
      const sections = `SELECT id FROM programme_sections WHERE day_id IN (${days})`;
      const talks = `SELECT id FROM programme_talks WHERE section_id IN (${sections})`;
      for (const statement of [
        `DELETE FROM programme_talk_speakers WHERE talk_id IN (${talks})`,
        `DELETE FROM programme_section_moderators WHERE section_id IN (${sections})`,
        `DELETE FROM programme_talks WHERE section_id IN (${sections})`,
        `DELETE FROM programme_sections WHERE day_id IN (${days})`,
        `DELETE FROM programme_days WHERE event_id = $1`,
      ])
        await pool.query(statement, [eventId]);
      await deleteEventFixture(pool, eventId);
      for (const id of experts.splice(0))
        await pool.query("DELETE FROM experts WHERE id = $1", [id]);
    });

    afterAll(async () => {
      await app.close();
    });

    async function insert(
      table: string,
      row: Record<string, unknown>,
    ): Promise<string> {
      const names = Object.keys(row);
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO ${table} (${names.join(", ")})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      return rows[0]!.id;
    }

    async function event(): Promise<string> {
      eventId = await insert("events", {
        slug: `m-4610-${randomUUID()}`,
        title: "Конгресс",
        school: "Школа",
        starts_at: START,
        duration_min: 60,
        kind_id: TEST_EVENT_KIND_ID,
        audience: "doctors",
      });
      return eventId;
    }

    async function expert(
      familyName: string,
      columns: Record<string, unknown> = {
        status: "published",
        first_published_at: START,
      },
    ): Promise<{ id: string; person: ProgrammePerson }> {
      const slug = `m-4610-${randomUUID()}x`;
      const id = await insert("experts", {
        slug,
        family_name: familyName,
        given_name: "Анна",
        ...columns,
      });
      experts.push(id);
      return {
        id,
        person: {
          kind: "expert",
          expertId: id,
          slug,
          name: `${familyName} Анна`,
        },
      };
    }

    const unmatched = (name: string) => ({
      source_system: "bubble",
      source_entity: "users",
      source_id: randomUUID(),
      source_name: name,
    });

    const day = (position: number, columns: Record<string, unknown> = {}) =>
      insert("programme_days", {
        event_id: eventId,
        date: `2027-05-${17 + position}`,
        position,
        ...columns,
      });
    const section = (day_id: string, title: string, position: number) =>
      insert("programme_sections", {
        day_id,
        title,
        position,
        starts_at: START,
      });
    const talk = (section_id: string, topic: string, position: number) =>
      insert("programme_talks", {
        section_id,
        topic,
        position,
        starts_at: START,
      });

    it("4610: days, sections, talks, moderators, speakers and files shall come in the order of their positions, without retired rows", async () => {
      await event();
      // Written backwards, so the order of insertion is never the answer.
      const second = await day(1, { title: "День второй" });
      const first = await day(0);
      await day(2, { record_status: "retired", deleted_at: START });
      const late = await section(first, "Секция Б", 5);
      const early = await section(first, "Секция А", 2);
      await section(second, "Секция В", 0);
      const last = await talk(early, "Доклад 2", 7);
      const opening = await talk(early, "Доклад 1", 1);
      const [ivanova, petrova] = [
        await expert("Иванова"),
        await expert("Петрова"),
      ];
      await insert("programme_section_moderators", {
        section_id: early,
        expert_id: petrova.id,
        position: 1,
      });
      await insert("programme_section_moderators", {
        section_id: early,
        expert_id: ivanova.id,
        position: 0,
      });
      await insert("programme_talk_speakers", {
        talk_id: opening,
        expert_id: ivanova.id,
        position: 3,
      });
      await insert("programme_talk_speakers", {
        talk_id: opening,
        ...unmatched("Соловьёва Марина"),
        position: 2,
      });
      for (const [position, title] of [
        [2, "Второй день"],
        [1, null],
      ] as const)
        await insert("event_programme_files", {
          event_id: eventId,
          file_id: await mediaFile(
            pool,
            "programme_file",
            `${eventId}/${position}.pdf`,
          ),
          title,
          position,
        });

      const answer = (await programme.programmeOf(eventId))!;

      expect(EventProgrammeSchema.parse(answer)).toEqual(answer);
      const plain = { startsAt: START, endsAt: null };
      expect(answer.days).toEqual([
        {
          id: first,
          date: "2027-05-17",
          title: null,
          sections: [
            {
              id: early,
              title: "Секция А",
              hall: null,
              ...plain,
              moderators: [ivanova.person, petrova.person],
              talks: [
                {
                  id: opening,
                  topic: "Доклад 1",
                  ...plain,
                  speakers: [
                    { kind: "source", name: "Соловьёва Марина" },
                    ivanova.person,
                  ],
                },
                { id: last, topic: "Доклад 2", ...plain, speakers: [] },
              ],
            },
            {
              id: late,
              title: "Секция Б",
              hall: null,
              ...plain,
              moderators: [],
              talks: [],
            },
          ],
        },
        {
          id: second,
          date: "2027-05-18",
          title: "День второй",
          sections: [expect.objectContaining({ title: "Секция В" })],
        },
      ]);
      expect(answer.files).toEqual([
        {
          id: expect.any(String),
          title: null,
          url: expect.stringContaining(`${eventId}/1.pdf`),
        },
        {
          id: expect.any(String),
          title: "Второй день",
          url: expect.stringContaining(`${eventId}/2.pdf`),
        },
      ]);
    });

    it("4610: the source name shall stand for a person until an expert is set, then the expert; an expert who is not public shall be left out, never replaced by the source name", async () => {
      await event();
      const talkId = await talk(
        await section(await day(0), "Секция", 0),
        "Т",
        0,
      );
      const row = await insert("programme_talk_speakers", {
        talk_id: talkId,
        ...unmatched("Иванова А."),
        position: 0,
      });
      const speakers = async () =>
        (await programme.programmeOf(eventId))!.days[0]!.sections[0]!.talks[0]!
          .speakers;
      const match = (id: string) =>
        pool.query(
          "UPDATE programme_talk_speakers SET expert_id = $2 WHERE id = $1",
          [row, id],
        );

      expect(await speakers()).toEqual([
        { kind: "source", name: "Иванова А." },
      ]);

      const published = await expert("Иванова");
      await match(published.id);
      expect(await speakers()).toEqual([published.person]);

      const draft = await expert("Черновикова", { status: "draft" });
      await match(draft.id);
      expect(await speakers()).toEqual([]);
    });

    it("4610: an event without a programme shall answer empty lists, a retired and an unknown one nothing", async () => {
      await event();
      expect(await programme.programmeOf(eventId)).toEqual({
        eventId,
        days: [],
        files: [],
      });
      await pool.query(
        "UPDATE events SET record_status = 'retired', deleted_at = now() WHERE id = $1",
        [eventId],
      );
      expect(await programme.programmeOf(eventId)).toBeNull();
      expect(await programme.programmeOf(randomUUID())).toBeNull();
    });
  },
);
