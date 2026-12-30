import type { RecordingAdminDetail } from "@ds/schemas";
import { describe, expect, it } from "vitest";

import { recordingSourceFields, recordingUpdate } from "./recording-source";

const EMBED_REF = "0123456789abcdef0123456789abcdef";

/** A recording of the old platform: a linked poster file, no typed address. */
const row: RecordingAdminDetail = {
  id: "0f6b1c5e-6f0e-4c1e-9a53-1f6f4b1f0a01",
  eventId: "0f6b1c5e-6f0e-4c1e-9a53-1f6f4b1f0a02",
  kind: "edited",
  provider: "rutube",
  embedRef: EMBED_REF,
  posterRef: null,
  posterFileUrl: "https://s3.example.test/poster.webp?signature=1",
  durationSec: 3600,
  status: "published",
  firstPublishedAt: "2026-12-01T10:00:00.000Z",
  deletedAt: null,
  version: 3,
  validCommands: ["unpublish", "retire"],
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

describe("014 EARS-20: the recording dialog and a linked poster", () => {
  it("014 EARS-20: a form saved untouched shall send the stored values and no removal", () => {
    expect(recordingUpdate(recordingSourceFields(row), false)).toEqual({
      provider: "rutube",
      embedRef: EMBED_REF,
      posterRef: null,
      durationSec: 3600,
    });
  });

  it("014 EARS-20: the form shall never offer the signed address as the typed one", () => {
    expect(recordingSourceFields(row).posterRef).toBe("");
  });

  it("014 EARS-20: a requested removal shall travel as posterAction, beside a new typed address too", () => {
    const fields = recordingSourceFields(row);
    expect(recordingUpdate(fields, true)).toMatchObject({
      posterRef: null,
      posterAction: "clear",
    });
    const posterRef = "https://example.test/new.jpg";
    expect(
      recordingUpdate({ ...fields, posterRef: ` ${posterRef} ` }, true),
    ).toMatchObject({ posterRef, posterAction: "clear" });
  });
});
