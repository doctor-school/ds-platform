import {
  type RecordingAdminDetail,
  TYPED_STREAM_PROVIDERS,
  type UpdateRecordingRequest,
} from "@ds/schemas";
import type { RecordingSourceFields } from "@/lib/form-schemas";

/** The stored recording as the source form shows it; an empty form without one. */
export function recordingSourceFields(
  row: RecordingAdminDetail | null,
): RecordingSourceFields {
  return {
    // A recording is never written with `kinescope` (024 EARS-44), so a
    // stored provider is always one the form offers.
    provider:
      TYPED_STREAM_PROVIDERS.find((p) => p === row?.provider) ??
      TYPED_STREAM_PROVIDERS[0]!,
    embedRef: row?.embedRef ?? "",
    posterRef: row?.posterRef ?? "",
    durationSecText: row?.durationSec == null ? "" : String(row.durationSec),
  };
}

/** The optional boxes of the form as values; an empty box is `null`. */
export function recordingOptionalValues(values: RecordingSourceFields) {
  const posterRef = values.posterRef.trim();
  const duration = values.durationSecText.trim();
  return {
    posterRef: posterRef.length === 0 ? null : posterRef,
    durationSec: duration.length === 0 ? null : Number(duration),
  };
}

/**
 * The edit as the command takes it (014 EARS-20). An empty poster box says
 * nothing about a linked file: only `removePoster` asks for its removal.
 */
export function recordingUpdate(
  values: RecordingSourceFields,
  removePoster: boolean,
): UpdateRecordingRequest {
  return {
    provider: values.provider,
    embedRef: values.embedRef.trim(),
    ...recordingOptionalValues(values),
    ...(removePoster ? { posterAction: "clear" as const } : {}),
  };
}
