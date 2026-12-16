import { describe, expect, it, vi } from "vitest";
import {
  type FetchLike,
  MattermostTeamChannel,
  teamChannelFromEnv,
  teamNoticeText,
} from "./team-channel.js";

const HOST = "chat.ds.test";
const KEY = "abcdefghijklmnopqrstuvwxyz";
const WEBHOOK = `https://${HOST}/hooks/${KEY}`;

const answering = (status: number) =>
  vi.fn<FetchLike>(() => Promise.resolve(new Response("ok", { status })));

/** The message of the rejection, and everything reachable from the error. */
async function refusal(promise: Promise<void>) {
  const err = await promise.then(
    () => undefined,
    (e: unknown) => e as Error,
  );
  expect(err).toBeInstanceOf(Error);
  return {
    message: err!.message,
    all: `${err!.message}\n${err!.stack}\n${String(err!.cause)}\n${JSON.stringify(err)}`,
  };
}

describe("033 EARS-11 — the team channel", () => {
  it("EARS-11: the team notice is the kind, the Moscow submission time and the admin link, and nothing else", () => {
    expect(
      teamNoticeText({
        kindLabel: "Клинический случай",
        submittedAt: new Date("2026-12-16T21:05:00Z"),
        adminUrl: "https://admin.ds.test/applications/0b1e",
      }),
    ).toBe(
      [
        "**Новая заявка: Клинический случай**",
        // 21:05 UTC is 00:05 of the next day in Moscow.
        "Получена: 17 декабря 2026 г. в 00:05 МСК",
        "[Открыть заявку](https://admin.ds.test/applications/0b1e)",
      ].join("\n"),
    );
  });

  it("EARS-11: a notice is one bounded JSON POST to the webhook, following no redirect", async () => {
    const fetchImpl = answering(200);
    await new MattermostTeamChannel(WEBHOOK, { fetchImpl }).post("текст");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(WEBHOOK);
    expect(init).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
    });
    expect(JSON.parse(init.body)).toEqual({ text: "текст" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("EARS-11: a non-2xx answer is a failure after one attempt, naming the status and no URL", async () => {
    const fetchImpl = answering(500);
    const { message, all } = await refusal(
      new MattermostTeamChannel(WEBHOOK, { fetchImpl }).post("текст"),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(message).toContain("HTTP 500");
    expect(all).not.toContain(KEY);
  });

  it("EARS-11: a channel that does not answer fails at the timeout", async () => {
    const fetchImpl = vi.fn<FetchLike>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () =>
            reject(init.signal.reason as Error),
          );
        }),
    );
    const { message } = await refusal(
      new MattermostTeamChannel(WEBHOOK, { fetchImpl, timeoutMs: 20 }).post(
        "текст",
      ),
    );
    expect(message).toContain("timeout");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("EARS-11: a fetch error that quotes the webhook URL does not carry it on", async () => {
    const fetchImpl = vi.fn<FetchLike>(() =>
      Promise.reject(
        new TypeError(`Failed to parse URL from ${WEBHOOK}`, {
          cause: new Error(WEBHOOK),
        }),
      ),
    );
    const { all } = await refusal(
      new MattermostTeamChannel(WEBHOOK, { fetchImpl }).post("текст"),
    );
    expect(all).not.toContain(KEY);
    expect(all).not.toContain(HOST);
  });

  it("EARS-11: a malformed webhook URL neither stops the api nor leaks: the real fetch refuses it as a failed send", async () => {
    const malformed = `not a url ${KEY}`;
    const channel = teamChannelFromEnv({
      DATABASE_URL: "postgres://u:p@localhost:5432/x",
      ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL: malformed,
    });
    expect(channel.configured).toBe(true);
    const { all } = await refusal(channel.post("текст"));
    expect(all).not.toContain(KEY);
  });

  it("EARS-11: an absent or blank variable leaves the channel unconfigured", () => {
    const env = { DATABASE_URL: "postgres://u:p@localhost:5432/x" };
    expect(teamChannelFromEnv(env).configured).toBe(false);
    expect(
      teamChannelFromEnv({ ...env, ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL: "  " })
        .configured,
    ).toBe(false);
  });
});
