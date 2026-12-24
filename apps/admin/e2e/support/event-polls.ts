import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { Pool } from "pg";
import { coloursSettled, evidenceShot, setPalette } from "./evidence-shot";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** The poll whose question is exactly `question`. */
export function pollCard(page: Page, question: string): Locator {
  return page.getByTestId("event-poll").filter({
    has: page
      .getByTestId("event-poll-question")
      .getByText(question, { exact: true }),
  });
}

export async function openPollsTab(page: Page, eventId: string) {
  await page.goto(`/events/${eventId}`);
  await page.getByTestId("tab-polls").click();
  await expect(page.getByTestId("event-polls-panel")).toBeVisible();
}

export async function writeOptions(page: Page, options: readonly string[]) {
  for (const [i, option] of options.entries()) {
    const field = page.getByTestId(`event-poll-option-${i + 1}`);
    if ((await field.count()) === 0)
      await page.getByTestId("event-poll-option-add").click();
    await field.fill(option);
  }
}

export async function addPoll(
  page: Page,
  question: string,
  options: readonly string[],
  kind: "single" | "multiple" = "single",
): Promise<Locator> {
  await page.getByTestId("event-poll-add").click();
  await page.getByTestId("event-poll-question-field").fill(question);
  if (kind === "multiple")
    await page.getByText("Несколько ответов", { exact: true }).click();
  await writeOptions(page, options);
  await page.getByTestId("event-poll-save").click();
  const card = pollCard(page, question);
  await expect(card).toHaveAttribute("data-state", "draft");
  return card;
}

/**
 * The state at 1280 and 390 in both themes: no WCAG violation, no side scroll of
 * the page, and the evidence captures when `E2E_SHOT_DIR` asks for them.
 */
export async function checkState(page: Page, name: string) {
  const viewport = page.viewportSize()!;
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const palette of ["light", "dark"] as const) {
      await setPalette(page, palette);
      await coloursSettled(page);
      const { violations } = await new AxeBuilder({ page })
        .withTags(WCAG_TAGS)
        .analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target)}`),
        `axe: ${name}, ${width}, ${palette}`,
      ).toEqual([]);
    }
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
      `side scroll: ${name}, ${width}`,
    ).toBeLessThanOrEqual(0);
  }
  await setPalette(page, "light");
  await page.setViewportSize(viewport);
  await evidenceShot(page, name, { desktopWidth: 1280 });
}

/** At 1280 the percents and the numbers of votes each end at one line. */
export async function expectAlignedResults(page: Page, card: Locator) {
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 1280, height: 900 });
  const rows = await card.getByTestId("event-poll-result").all();
  for (const number of [/^\d+%$/, /^\d+$/]) {
    const ends = await Promise.all(
      rows.map(async (row) => {
        const box = await row.getByText(number).boundingBox();
        return Math.round(box!.x + box!.width);
      }),
    );
    expect(new Set(ends).size, `${number}: ${ends}`).toBe(1);
  }
  await page.setViewportSize(viewport);
}

/**
 * Votes written straight to the database: the room that sends them is a later
 * slice of 052. The voters are removed with their votes afterwards.
 */
export class PollVotes {
  private readonly pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
  });
  private readonly voters: string[] = [];

  /** One voter who chose the options at `places` (from 0). */
  async cast(card: Locator, ...places: number[]) {
    const pollId = await card.getAttribute("data-poll-id");
    const user = await this.pool.query<{ id: string }>(
      "INSERT INTO users (zitadel_sub, email) VALUES ($1, $2) RETURNING id",
      [`e2e052-${randomUUID()}`, `e2e052-${randomUUID()}@example.test`],
    );
    const userId = user.rows[0]!.id;
    this.voters.push(userId);
    await this.pool.query(
      `WITH vote AS (
         INSERT INTO event_poll_votes (poll_id, user_id, received_at)
         VALUES ($1, $2, now()) RETURNING id
       )
       INSERT INTO event_poll_vote_options (poll_id, vote_id, option_id)
       SELECT $1, vote.id, o.id FROM vote, event_poll_options o
       WHERE o.poll_id = $1 AND o.record_status = 'active'
         AND o.position = ANY($3::int[])`,
      [pollId, userId, places],
    );
  }

  /** `voters` people who made the same choice. */
  async castMany(card: Locator, voters: number, ...places: number[]) {
    for (let i = 0; i < voters; i++) await this.cast(card, ...places);
  }

  /** Moves the deadline of an open poll to `seconds` from now. */
  async deadlineIn(card: Locator, seconds: number) {
    await this.pool.query(
      "UPDATE event_polls SET closes_at = now() + make_interval(secs => $2) WHERE id = $1",
      [await card.getAttribute("data-poll-id"), seconds],
    );
  }

  async dispose() {
    await this.pool.query(
      "DELETE FROM event_poll_vote_options WHERE vote_id IN (SELECT id FROM event_poll_votes WHERE user_id = ANY($1::uuid[]))",
      [this.voters],
    );
    await this.pool.query(
      "DELETE FROM event_poll_votes WHERE user_id = ANY($1::uuid[])",
      [this.voters],
    );
    await this.pool.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [
      this.voters,
    ]);
    await this.pool.end();
  }
}
