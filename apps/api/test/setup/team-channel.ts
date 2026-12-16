import {
  type FetchLike,
  MattermostTeamChannel,
} from "../../src/applications/team-channel.js";

/** A webhook that exists nowhere; its key must never reach a log line. */
export const FAKE_WEBHOOK_KEY = "fakewebhookkeyfortestsonly";
const FAKE_WEBHOOK_URL = `https://chat.ds.test/hooks/${FAKE_WEBHOOK_KEY}`;

/**
 * The real team channel of 033 EARS-11 over a recording transport: a suite
 * binds `channel` to `TEAM_CHANNEL` and reads the messages Mattermost would
 * have received. Nothing leaves the process.
 */
export class RecordedTeamChannel {
  /** The raw request body of every accepted post, in order. */
  readonly bodies: string[] = [];
  private next: FetchLike | undefined;

  readonly channel = new MattermostTeamChannel(FAKE_WEBHOOK_URL, {
    fetchImpl: (url, init) => {
      const once = this.next;
      this.next = undefined;
      if (once) return once(url, init);
      this.bodies.push(init.body);
      return Promise.resolve(new Response("ok"));
    },
  });

  /** The next post meets `transport` in place of an accepting Mattermost. */
  nextPost(transport: FetchLike): void {
    this.next = transport;
  }

  /** The messages that link the application `id`. */
  textsOf(id: string): string[] {
    return this.bodies
      .map((body) => (JSON.parse(body) as { text: string }).text)
      .filter((text) => text.includes(`/applications/${id})`));
  }
}
