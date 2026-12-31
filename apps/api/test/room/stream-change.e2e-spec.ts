import {
  PresenceHeartbeatAckSchema,
  RoomConfigSchema,
  type ConfigureStreamRequest,
  type RoomConfig,
} from "@ds/schemas";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { RoomPollsHarness, type Viewer } from "../setup/room-polls-harness.js";

/**
 * 006 EARS-25 (#5236) — a change of the stream reaches every open room: the
 * version, the message on the channel and the answers a room learns it from. The
 * refusals of the command are in `../admin/stream-config.e2e-spec.ts`.
 */
const RUTUBE: ConfigureStreamRequest = {
  provider: "rutube",
  embedRef: "caafe83ff1c6ed38d394635b83ece578",
};
const YOUTUBE: ConfigureStreamRequest = {
  provider: "youtube",
  embedRef: "dQw4w9WgXcQ",
};

describe.skipIf(!process.env.DATABASE_URL || !process.env.IDP_ISSUER)(
  "006 EARS-25 a change of the stream during the broadcast (e2e)",
  () => {
    const h = new RoomPollsHarness();
    let viewer: Viewer;

    beforeAll(async () => {
      await h.boot();
      viewer = await h.viewer();
    });
    afterEach(() => h.clean());
    afterAll(() => h.close());

    async function eventVersion(id: string): Promise<number> {
      const { rows } = await h.pool.query<{ version: number }>(
        "SELECT version FROM events WHERE id = $1",
        [id],
      );
      return rows[0]!.version;
    }

    async function save(
      id: string,
      stream: ConfigureStreamRequest,
      version?: number,
    ) {
      return h.app.inject({
        method: "PUT",
        url: `/v1/admin/events/${id}/stream`,
        headers: {
          ...h.director.headers,
          "if-match": `"${version ?? (await eventVersion(id))}"`,
        },
        payload: stream,
      });
    }

    async function stored(id: string) {
      const { rows } = await h.pool.query<{
        provider: string;
        embed_ref: string;
        version: number;
      }>(
        "SELECT provider, embed_ref, version FROM stream_config WHERE event_id = $1",
        [id],
      );
      return rows[0];
    }

    async function room(id: string): Promise<RoomConfig> {
      const res = await h.app.inject({
        method: "GET",
        url: `/v1/events/${id}/room`,
        headers: viewer.headers,
      });
      expect(res.statusCode, res.body).toBe(200);
      return RoomConfigSchema.parse(res.json());
    }

    async function beatVersion(id: string): Promise<number> {
      const res = await h.beat(id, viewer);
      expect(res.statusCode, res.body).toBe(200);
      return PresenceHeartbeatAckSchema.parse(res.json()).streamVersion;
    }

    it("006 EARS-25: a change on a live event raises the version by one and tells the room that version alone", async () => {
      const id = await h.event([viewer], { state: "published" });
      expect((await save(id, RUTUBE)).statusCode).toBe(200);
      await h.pool.query("UPDATE events SET state = 'live' WHERE id = $1", [
        id,
      ]);
      const before = await room(id);
      expect(before.stream).toMatchObject(RUTUBE);
      expect(await beatVersion(id)).toBe(before.streamVersion);

      const res = await save(id, YOUTUBE);
      expect(res.statusCode, res.body).toBe(200);
      const version = before.streamVersion + 1;
      expect(await stored(id)).toMatchObject({ provider: "youtube", version });
      await vi.waitFor(() =>
        // The harness parses the message strictly: a further field fails there.
        expect(h.streamPublications).toEqual([
          {
            channel: `room:event:${id}`,
            skip_history: true,
            data: { type: "stream-changed", streamVersion: version },
          },
        ]),
      );
      expect(await beatVersion(id)).toBe(version);
      expect(await room(id)).toMatchObject({
        stream: { ...YOUTUBE, viewerToken: null },
        streamVersion: version,
      });
    });

    it("006 EARS-25: the first stream of an event already live is newer than none", async () => {
      const id = await h.event([viewer]);
      const before = await room(id);
      expect(before.stream).toBeNull();
      expect((await save(id, RUTUBE)).statusCode).toBe(200);
      expect(await beatVersion(id)).toBeGreaterThan(before.streamVersion);
    });

    it.each(["draft", "published"])(
      "006 EARS-25: a change in %s raises the version and tells no room",
      async (state) => {
        const publish = vi.spyOn(globalThis, "fetch");
        const id = await h.event([], { state });
        expect((await save(id, RUTUBE)).statusCode).toBe(200);
        expect((await save(id, YOUTUBE)).statusCode).toBe(200);
        expect((await stored(id))?.version).toBe(2);
        const sent = publish.mock.calls.filter(([url]) =>
          String(url).endsWith("/api/publish"),
        );
        publish.mockRestore();
        expect(sent).toEqual([]);
      },
    );

    it("006 EARS-25: a channel that refuses the publication leaves the change applied, and the next beat carries it", async () => {
      const id = await h.event([viewer]);
      await save(id, RUTUBE);
      await vi.waitFor(() => expect(h.streamPublications).toHaveLength(1));
      h.centrifugoStatus = 500;
      const res = await save(id, YOUTUBE);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ streamConfig: YOUTUBE });
      expect(await beatVersion(id)).toBe(2);
      expect(h.streamPublications).toHaveLength(1);
    });

    it("006 EARS-25: a retired stream leaves the room without one, under a version that is not older", async () => {
      const id = await h.event([viewer]);
      await save(id, RUTUBE);
      await h.pool.query(
        `UPDATE stream_config SET record_status = 'retired', deleted_at = now(),
                version = version + 1 WHERE event_id = $1`,
        [id],
      );
      expect(await room(id)).toMatchObject({ stream: null, streamVersion: 2 });
    });

    it("006 EARS-25: of two saves from one version one is applied, and the version rises once", async () => {
      const id = await h.event([viewer]);
      const version = await eventVersion(id);
      const answers = await Promise.all([
        save(id, RUTUBE, version),
        save(id, YOUTUBE, version),
      ]);
      expect(answers.map((a) => a.statusCode).sort()).toEqual([200, 412]);
      expect((await stored(id))?.version).toBe(1);
      await vi.waitFor(() => expect(h.streamPublications).toHaveLength(1));
    });
  },
);
