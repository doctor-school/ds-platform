import { describe, expect, it } from "vitest";
import { ADMIN_COPY, ruleInWords, settingValueInWords } from "../admin/admin-copy.js";
import { LEARNING_UI_COPY, statusReasonText, testMetaParts } from "../ui/learning-ui-copy.js";
import { LEARNING_COPY_RU } from "./learning-copy-ru.js";

// A percent never breaks from its number: «50 %» is joined by a no-break space
// in every learning copy string that formats one (threshold, score, viewed share).

const NBSP = "\u00a0";

describe("024 EARS-18: a percent keeps its number on one line", () => {
  it("024 EARS-18: every formatted percent is «N\u00a0%», never «N %»", () => {
    const P = LEARNING_COPY_RU.phrase;
    const strings = [
      P.videoWatched(90),
      P.videoWatchedAtLeast(90),
      P.podcastListenedAtLeast(90),
      P.testPassed(50),
      testMetaParts(6, 50)[1]!,
      LEARNING_UI_COPY.watched(40),
      LEARNING_UI_COPY.passed(90, 50),
      LEARNING_UI_COPY.failed(30, 50),
      LEARNING_UI_COPY.rejudged(75, 80),
      ADMIN_COPY.testLine(3, 70),
      settingValueInWords("test.threshold", 70),
      ruleInWords({ condition: "video-viewed", percent: 80 } as never),
      statusReasonText(
        { changed: [{ key: "test.threshold", after: 80, before: 70 }], needed: { status: "done" } } as never,
        [],
      ).body,
    ];
    for (const s of strings) {
      expect(s, s).toContain(`0${NBSP}%`);
      expect(s, s).not.toMatch(/\d %/);
    }
  });
});
