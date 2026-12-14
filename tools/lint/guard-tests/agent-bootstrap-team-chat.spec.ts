import { describe, expect, it } from "vitest";

import {
  TEAM_CHAT_COMMENTS_PER_LOG,
  TEAM_CHAT_LOGS_LIMIT,
  parseDeskLastSuccess,
  parseTeamChatCounts,
  renderTeamChatSection,
  teamChatQuery,
} from "../../agent-bootstrap";

/**
 * #4677: `## Team chat` gives the next session the desk's three counts
 * (design 2026-12-10 §4.8) — untriaged log messages, requests awaiting the
 * owner, requests awaiting release — and prints nothing when the private desk
 * cannot be read. Synthetic data only.
 */
describe("agent-bootstrap ## Team chat (#4677)", () => {
  const comment = (eyes: boolean) => ({
    reactionGroups: [
      { content: "THUMBS_UP", viewerHasReacted: true },
      { content: "EYES", viewerHasReacted: eyes },
    ],
  });
  const log = (comments: { reactionGroups: unknown[] }[], total?: number) => ({
    comments: { totalCount: total ?? comments.length, nodes: comments },
  });
  const data = (over: Record<string, unknown> = {}) => ({
    data: {
      repository: {
        logs: {
          totalCount: 2,
          nodes: [
            log([comment(true), comment(false)]),
            log([comment(false), comment(false), comment(true)]),
          ],
        },
        proposal: { totalCount: 2 },
        awaiting: { totalCount: 1 },
        ...over,
      },
    },
  });

  it("asks for open log Issues and the two request labels, bounded", () => {
    const q = teamChatQuery();
    expect(q).toContain('labels: ["log"]');
    expect(q).toContain('labels: ["proposal"]');
    expect(q).toContain('labels: ["awaiting-release"]');
    expect(q.match(/states: OPEN/gu)?.length).toBe(3);
    expect(q).toContain(`first: ${TEAM_CHAT_LOGS_LIMIT}`);
    expect(q).toContain(`first: ${TEAM_CHAT_COMMENTS_PER_LOG}`);
    expect(q).toContain("viewerHasReacted");
  });

  it("counts a log comment untriaged unless the viewer reacted with eyes", () => {
    expect(parseTeamChatCounts(data())).toEqual({
      untriaged: 3,
      partial: false,
      proposal: 2,
      awaitingRelease: 1,
    });
  });

  it("marks the count partial when a log or the log list is past the page", () => {
    const longLog = data({
      logs: { totalCount: 1, nodes: [log([comment(false)], 150)] },
    });
    expect(parseTeamChatCounts(longLog)?.partial).toBe(true);
    const manyLogs = data({
      logs: { totalCount: TEAM_CHAT_LOGS_LIMIT + 1, nodes: [] },
    });
    expect(parseTeamChatCounts(manyLogs)?.partial).toBe(true);
  });

  it("returns null for an answer without the repository", () => {
    expect(parseTeamChatCounts({ data: { repository: null } })).toBeNull();
    expect(parseTeamChatCounts({ errors: [{ message: "x" }] })).toBeNull();
    expect(parseTeamChatCounts(null)).toBeNull();
  });

  it("renders the three counts and the owner command the skill waits for", () => {
    expect(
      renderTeamChatSection(
        {
          untriaged: 3,
          partial: false,
          proposal: 2,
          awaitingRelease: 1,
        },
        new Date(),
      ),
    ).toEqual([
      "## Team chat",
      "- untriaged messages: 3 · proposal (owner): 2 · awaiting-release: 1 — counts only; on the owner's «проверь чат» / «разбери чат» / «дежурь в чате»: `triage-team-chat` skill",
    ]);
    expect(
      renderTeamChatSection(
        {
          untriaged: 0,
          partial: true,
          proposal: 0,
          awaitingRelease: 0,
        },
        new Date(),
      )[1],
    ).toContain("untriaged messages: ≥0");
  });

  it("prints nothing at all when the desk could not be read", () => {
    expect(renderTeamChatSection(null, "unknown")).toEqual([]);
  });

  describe("the last successful desk run (#4726)", () => {
    const counts = {
      untriaged: 0,
      partial: false,
      proposal: 0,
      awaitingRelease: 0,
    };
    const now = new Date("2026-12-14T12:00:00Z");
    const render = (last: Date | "none" | "unknown") =>
      renderTeamChatSection(counts, last, now);

    it("reads the newest successful run, none, or unknown", () => {
      expect(
        parseDeskLastSuccess({
          workflow_runs: [{ run_started_at: "2026-12-14T11:17:05Z" }],
        }),
      ).toEqual(new Date("2026-12-14T11:17:05Z"));
      expect(parseDeskLastSuccess({ workflow_runs: [] })).toBe("none");
      expect(parseDeskLastSuccess({ message: "x" })).toBe("unknown");
      expect(
        parseDeskLastSuccess({ workflow_runs: [{ run_started_at: "x" }] }),
      ).toBe("unknown");
      expect(parseDeskLastSuccess(null)).toBe("unknown");
    });

    it("stays quiet up to 3 hours", () => {
      expect(render(new Date("2026-12-14T09:00:00Z"))).toHaveLength(2);
    });

    it("warns past 3 hours, naming the timer, with nothing untriaged", () => {
      const lines = render(new Date("2026-12-14T08:59:00Z"));
      expect(lines).toHaveLength(3);
      expect(lines[1]).toContain("untriaged messages: 0");
      expect(lines[2]).toMatch(/^- ⚠ .*3 h ago/u);
      expect(lines[2]).toContain("ds-team-desk-dispatch.timer");
      expect(render(new Date("2026-12-13T12:00:00Z"))[2]).toContain("24 h ago");
    });

    it("warns when there is no successful run or the runs are unreadable", () => {
      expect(render("none")[2]).toContain("no successful desk run");
      expect(render("unknown")[2]).toContain("could not be read");
    });

    it("prints nothing when the desk could not be read", () => {
      expect(renderTeamChatSection(null, "unknown", now)).toEqual([]);
    });
  });
});
