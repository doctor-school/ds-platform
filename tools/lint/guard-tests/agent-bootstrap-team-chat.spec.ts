import { describe, expect, it } from "vitest";

import {
  TEAM_CHAT_COMMENTS_PER_LOG,
  TEAM_CHAT_LOGS_LIMIT,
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

  it("renders the three counts and the skill", () => {
    expect(
      renderTeamChatSection({
        untriaged: 3,
        partial: false,
        proposal: 2,
        awaitingRelease: 1,
      }),
    ).toEqual([
      "## Team chat",
      "- untriaged messages: 3 · proposal (owner): 2 · awaiting-release: 1 — `triage-team-chat` skill",
    ]);
    expect(
      renderTeamChatSection({
        untriaged: 0,
        partial: true,
        proposal: 0,
        awaitingRelease: 0,
      })[1],
    ).toContain("untriaged messages: ≥0");
  });

  it("prints nothing at all when the desk could not be read", () => {
    expect(renderTeamChatSection(null)).toEqual([]);
  });
});
