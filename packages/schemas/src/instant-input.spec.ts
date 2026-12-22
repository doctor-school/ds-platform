import { describe, expect, it } from "vitest";
import { CopyEventRequestSchema } from "./events/events.schema.js";
import { LearningUnlockSchema } from "./learning/settings.js";
import { RecordLearningFactRequestSchema } from "./learning/doctor.js";
import { PublishPointsRuleVersionRequestSchema } from "./points/rules.js";
import { RunPointsStarterBonusRequestSchema } from "./points/starter-bonus.js";

describe("ISO instant inputs", () => {
  it("preserves minute precision and offset for replay fingerprints", () => {
    const short = "2028-02-29T19:00+03:00";
    expect(CopyEventRequestSchema.parse({ startsAt: short }).startsAt).toBe(
      short,
    );
    expect(
      PublishPointsRuleVersionRequestSchema.parse({
        parameters: {},
        effectiveFrom: short,
      }).effectiveFrom,
    ).toBe(short);
    expect(
      RunPointsStarterBonusRequestSchema.parse({
        registeredBefore: short,
        reason: "cutover",
      }).registeredBefore,
    ).toBe(short);
  });

  it("accepts UTC minutes in learning but still rejects offsets", () => {
    const instant = "2028-02-29T19:00Z";
    const unlock = { kind: "from-date", instant };
    expect(LearningUnlockSchema.parse(unlock)).toEqual(unlock);
    expect(
      LearningUnlockSchema.safeParse({
        ...unlock,
        instant: "2028-02-29T19:00+03:00",
      }).success,
    ).toBe(false);
    expect(
      RecordLearningFactRequestSchema.parse({
        eventId: "event-id",
        stepId: "bd5f919e-6714-402e-b27c-bc58f5bae893",
        source: "web",
        kind: "position",
        data: { positionSec: 15 },
        clientOccurredAt: instant,
      }).clientOccurredAt,
    ).toBe(instant);
  });

  it("keeps fractional seconds and rejects invalid dates, times and zones", () => {
    const precise = "2028-02-29T19:00:12.123456-05:30";
    expect(CopyEventRequestSchema.parse({ startsAt: precise }).startsAt).toBe(
      precise,
    );
    for (const startsAt of [
      "2027-02-29T19:00Z",
      "2028-02-29T24:00Z",
      "2028-02-29T19:00",
      "2028-02-29T19:00+24:00",
    ]) {
      expect(CopyEventRequestSchema.safeParse({ startsAt }).success).toBe(
        false,
      );
    }
  });
});
