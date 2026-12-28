import { describe, expect, it } from "vitest";

import { OPEN_PR_FIELDS, weeklyRepairWarnings } from "../../agent-bootstrap";

/**
 * #5087: a weekly scheduled cloud session opens at most one flaky-test repair
 * PR and stops there. `pnpm bootstrap` shows it to the next local session, so
 * it is reviewed and landed instead of being forgotten.
 */
describe("agent-bootstrap weekly repair PRs (#5087)", () => {
  const pr = (number: number, over: Record<string, unknown> = {}) => ({
    number,
    title: `fix: pr ${number}`,
    headRefName: `fix/${number}-weekly-repair`,
    isCrossRepository: false,
    author: { login: "me" },
    statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }],
    ...over,
  });

  it("names the PR, its CI state and the skill that says what to do", () => {
    const rows = weeklyRepairWarnings({ mine: [pr(11)], others: [] });
    expect(rows).toHaveLength(1);
    const row = `${rows[0]!.source}: ${rows[0]!.message}`;
    expect(row).toContain("#11 fix: pr 11");
    expect(row).toContain("CI ✅");
    expect(row).toContain(
      "apps/docs/content/skills/repair-flaky-test/SKILL.md",
    );
  });

  it("gives one row per matching PR, another author's included", () => {
    const rows = weeklyRepairWarnings({
      mine: [pr(11)],
      others: [
        pr(12, {
          author: { login: "someone-else" },
          statusCheckRollup: [{ status: "COMPLETED", conclusion: "FAILURE" }],
        }),
      ],
    });
    expect(rows.map((r) => r.message.match(/#\d+/)?.[0])).toEqual([
      "#11",
      "#12",
    ]);
    expect(rows[1]!.message).toContain("CI ❌");
  });

  it("gives a row for a draft too: it stops the next weekly run", () => {
    expect(
      weeklyRepairWarnings({ mine: [pr(13, { isDraft: true })], others: [] }),
    ).toHaveLength(1);
  });

  it("gives no row for any other branch", () => {
    expect(
      weeklyRepairWarnings({
        mine: [pr(14, { headRefName: "tooling/14-weekly-repair-docs" })],
        others: [pr(15, { headRefName: "fix/15-slug" })],
      }),
    ).toEqual([]);
  });

  it("gives no row for a fork: the weekly session pushes to this repository", () => {
    expect(
      weeklyRepairWarnings({
        mine: [],
        others: [pr(16, { isCrossRepository: true })],
      }),
    ).toEqual([]);
  });

  it("asks GitHub for every field the filter reads", () => {
    expect(OPEN_PR_FIELDS.split(",")).toEqual(
      expect.arrayContaining(["headRefName", "isCrossRepository"]),
    );
  });

  it("gives no row when there is no open PR or the list was unreadable", () => {
    expect(weeklyRepairWarnings({ mine: [], others: [] })).toEqual([]);
  });
});
