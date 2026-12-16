import { formatEventTime, MOSCOW_TIME_ZONE } from "@ds/schemas";

import { loadEnv } from "../config/env.schema.js";

/**
 * 033 EARS-11 — the team's Mattermost channel «DS Лиды»: one message per new
 * application through the channel's incoming webhook
 * (`ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL`, the api's own secret; the CI webhook
 * `MATTERMOST_WEBHOOK_URL` posts to another channel and is never read here).
 */
export interface TeamChannel {
  /** `false` while the webhook is unset: there is nowhere to post. */
  readonly configured: boolean;
  /**
   * One attempt. Resolves once Mattermost accepted the message; rejects with a
   * message that is safe to log — it never carries the webhook URL.
   */
  post(text: string): Promise<void>;
}

/** DI token: the {@link TeamChannel}. */
export const TEAM_CHANNEL = Symbol("TEAM_CHANNEL");

/** The notice runs off the response path; this bounds a hanging channel. */
const TIMEOUT_MS = 5_000;

export type FetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    redirect: "error";
    signal: AbortSignal;
  },
) => Promise<Response>;

export class MattermostTeamChannel implements TeamChannel {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(
    private readonly webhookUrl: string | null,
    options: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  get configured(): boolean {
    return this.webhookUrl !== null;
  }

  async post(text: string): Promise<void> {
    if (this.webhookUrl === null)
      throw new Error("the team channel is not configured");
    const signal = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchImpl(this.webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        redirect: "error",
        signal,
      });
    } catch {
      // The caught error is dropped, not attached: a fetch error can quote the
      // URL (a malformed one does), and the URL is the credential.
      throw new Error(
        signal.aborted
          ? `the team channel did not answer: timeout after ${this.timeoutMs} ms`
          : "the team channel could not be reached",
      );
    }
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok)
      throw new Error(`the team channel answered HTTP ${response.status}`);
  }
}

export function teamChannelFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): TeamChannel {
  return new MattermostTeamChannel(
    loadEnv(env).ACADEMY_LEADS_MATTERMOST_WEBHOOK_URL ?? null,
  );
}

/** 033 EARS-11 — what the team notice is rendered from, and only that. */
export interface TeamNoticeContent {
  /** The kind's admin label («Автор», «Инвестор»). */
  kindLabel: string;
  /** `applications.submitted_at`; rendered in Moscow wall-clock. */
  submittedAt: Date;
  /** The application's admin detail. */
  adminUrl: string;
}

/**
 * 033 EARS-11 — the team notice as a Mattermost message. The builder is never
 * handed the application, so no name, contact, specialty or case text can
 * reach the channel (033-design decisions 8, 19), and nothing in it is user
 * input that Markdown could misread.
 */
export function teamNoticeText(content: TeamNoticeContent): string {
  const { dateWithYear, time } = formatEventTime({
    startsAt: content.submittedAt,
    viewerZone: MOSCOW_TIME_ZONE,
  });
  return [
    `**Новая заявка: ${content.kindLabel}**`,
    `Получена: ${dateWithYear} в ${time} МСК`,
    `[Открыть заявку](${content.adminUrl})`,
  ].join("\n");
}
