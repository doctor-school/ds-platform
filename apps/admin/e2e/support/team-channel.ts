import { createServer } from "node:http";

/**
 * 033 EARS-11 — the far side of the team channel «DS Лиды» in a browser run: a
 * loopback HTTP server that answers like a Mattermost incoming webhook. The api
 * under test and this runner read ONE variable,
 * `ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL`, so what the sink holds is what the api
 * really posted over the network.
 *
 * The same variable may hold the REAL webhook of the staffed channel (a
 * developer's `.env.local`, production). Anything but a loopback address is
 * therefore refused before a scenario sends an application, and the refusal
 * never quotes the value: the URL is the credential.
 */

const VARIABLE = "ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL";

export interface TeamChannelSink {
  /** The text of every message the channel accepted, in order. */
  readonly messages: readonly string[];
  /** The text of every message the channel refused, in order. */
  readonly refused: readonly string[];
  /** With `true` every further message is answered `500`. */
  refuse(on: boolean): void;
  close(): Promise<void>;
}

/** The loopback webhook the api under test posts to; throws on any other. */
export function teamChannelUrl(): URL {
  const value = process.env[VARIABLE];
  let url: URL | undefined;
  try {
    url = value ? new URL(value) : undefined;
  } catch {
    // Reported below, without the value.
  }
  if (url?.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.port)
    throw new Error(
      `${VARIABLE} must be http://127.0.0.1:<port>/… here and in the api under test: these scenarios send applications and must never reach the real channel`,
    );
  return url;
}

export async function openTeamChannel(): Promise<TeamChannelSink> {
  const url = teamChannelUrl();
  const messages: string[] = [];
  const refused: string[] = [];
  let refusing = false;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const answer = (status: number, body: string) => {
        response.writeHead(status, { "content-type": "text/plain" });
        response.end(body);
      };
      if (request.method !== "POST" || request.url !== url.pathname)
        return answer(404, "no such webhook");
      let text: unknown;
      try {
        text = (
          JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
            text?: unknown;
          }
        ).text;
      } catch {
        // Answered 400 below, as Mattermost does.
      }
      if (typeof text !== "string" || !text) return answer(400, "no text");
      (refusing ? refused : messages).push(text);
      return refusing ? answer(500, "refused") : answer(200, "ok");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(url.port), url.hostname, resolve);
  });
  return {
    messages,
    refused,
    refuse: (on) => {
      refusing = on;
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
