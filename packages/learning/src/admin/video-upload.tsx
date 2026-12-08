"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Input, Label } from "@ds/design-system";
import type { LearningVideoUpload, LearningVideoUploadState } from "@ds/schemas";

import { VIDEO_UPLOAD_COPY as V } from "./admin-copy";
import { asRefusal, type LearningAdminTransport } from "./transport";
import { type PutVideoPart, VideoPartFailed, uploadVideoParts } from "./video-upload-parts";

// 024 EARS-45 / EARS-46 (design §10.2) — the `VideoUpload` field of a `video`
// step (lesson composition) and of a series part (series editor): pick a file,
// start the upload (the API answers presigned part URLs), send the parts from
// the browser with its own uploaded share, complete, and from then on show the
// state the admin step read carries — `sending`, `processing`, `done`, or
// `error` with its reason and «Отправить заново» when the master is stored.
// Staff surface: `@ds/design-system` primitives only (no canvas, 024 frontmatter).

/** How often a target still in Kinescope's hands is re-read. */
export const VIDEO_UPLOAD_POLL_MS = 20_000;

export type VideoUploadPort = Pick<
  LearningAdminTransport,
  "startVideoUpload" | "completeVideoUpload" | "resendVideoUpload"
>;

type Local =
  | { phase: "idle" }
  | { phase: "uploading"; fileName: string; sizeBytes: number; percent: number }
  | { phase: "failed"; lines: string[] };

export function VideoUploadField({
  id,
  stepId,
  partId,
  upload,
  editable,
  busy,
  port,
  putPart,
  onChanged,
}: {
  /** The field's id prefix (labels, test ids). */
  id: string;
  stepId: string;
  /** A series part's id; absent for a `video` step. */
  partId?: string;
  /** The latest upload of this target, as the admin step read carries it. */
  upload: LearningVideoUpload | null;
  editable: boolean;
  busy: boolean;
  port: VideoUploadPort;
  /** The part PUT — the browser's `XMLHttpRequest` unless a test supplies one. */
  putPart?: PutVideoPart;
  /** Re-read the lesson: the upload's state comes from the step read. */
  onChanged: () => Promise<void> | void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [local, setLocal] = useState<Local>({ phase: "idle" });
  const [sending, setSending] = useState(false);
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  // EARS-46 — `sending` / `processing` end on Kinescope's schedule (the
  // webhook or the sweep, EARS-48/49): the screen re-reads until they do.
  const waiting = upload?.state === "sending" || upload?.state === "processing";
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void onChangedRef.current(), VIDEO_UPLOAD_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  const working = local.phase === "uploading" || sending;

  async function send(picked: File) {
    setLocal({ phase: "uploading", fileName: picked.name, sizeBytes: picked.size, percent: 0 });
    let started;
    try {
      started = await port.startVideoUpload(stepId, {
        ...(partId ? { partId } : {}),
        fileName: picked.name,
        contentType: picked.type || "application/octet-stream",
        sizeBytes: picked.size,
      });
    } catch (error) {
      setLocal({ phase: "failed", lines: refusalLines(error, V.failed.start) });
      return;
    }
    let parts;
    try {
      parts = await uploadVideoParts(
        picked,
        started,
        (percent) =>
          setLocal((s) => (s.phase === "uploading" ? { ...s, percent } : s)),
        putPart,
      );
    } catch (error) {
      setLocal({
        phase: "failed",
        lines: [error instanceof VideoPartFailed ? V.failed.part : V.failed.start],
      });
      return;
    }
    // The upload state holds until the re-read carries this upload: dropping it
    // first would show the stale read (no upload yet) for the read's duration.
    try {
      await port.completeVideoUpload(started.uploadId, { parts });
    } catch (error) {
      await onChanged();
      setLocal({ phase: "failed", lines: refusalLines(error, V.failed.complete) });
      return;
    }
    await onChanged();
    setLocal({ phase: "idle" });
    setFile(null);
  }

  async function resend(uploadId: string) {
    setSending(true);
    setLocal({ phase: "idle" });
    try {
      await port.resendVideoUpload(uploadId);
    } catch (error) {
      setLocal({ phase: "failed", lines: refusalLines(error, V.failed.resend) });
    } finally {
      setSending(false);
    }
    await onChanged();
  }

  return (
    <fieldset data-testid={`${id}-video`} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="mb-2 p-0 text-sm font-bold text-foreground">{V.legend}</legend>
      <VideoUploadStatus id={id} upload={upload} local={local} />
      {local.phase === "failed" ? (
        <Alert variant="danger" data-testid={`${id}-video-failed`}>
          {local.lines.map((line) => (
            <p key={line} className="m-0">
              {line}
            </p>
          ))}
        </Alert>
      ) : null}
      {editable && upload?.resendable && local.phase !== "uploading" ? (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || working}
            onClick={() => void resend(upload.uploadId)}
          >
            {V.resend}
          </Button>
        </div>
      ) : null}
      {editable ? (
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (file) void send(file);
          }}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${id}-video-file`}>{V.pick}</Label>
            <Input
              id={`${id}-video-file`}
              type="file"
              accept="video/*"
              disabled={working}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <Button type="submit" size="field" variant="outline" disabled={busy || working || !file}>
            {V.start}
          </Button>
        </form>
      ) : null}
      {editable ? <p className="m-0 text-sm text-muted-foreground">{V.hint}</p> : null}
    </fieldset>
  );
}

function VideoUploadStatus({
  id,
  upload,
  local,
}: {
  id: string;
  upload: LearningVideoUpload | null;
  local: Local;
}) {
  if (local.phase === "uploading") {
    return (
      <div data-testid={`${id}-video-state`} data-state="uploading" className="flex flex-col gap-2">
        <p className="m-0 text-sm text-foreground">
          {V.state.uploading} · {V.file(local.fileName, local.sizeBytes)}
        </p>
        <div className="flex items-center gap-3 text-xs font-bold tabular-nums">
          <span
            role="progressbar"
            aria-label={V.state.uploading}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={local.percent}
            className="h-1 flex-1 bg-muted"
          >
            <span className="block h-full bg-primary-action" style={{ width: `${local.percent}%` }} />
          </span>
          <span>{V.uploadedShare(local.percent)}</span>
        </div>
      </div>
    );
  }
  if (!upload) {
    return <p className="m-0 text-sm text-muted-foreground">{V.none}</p>;
  }
  return (
    <p data-testid={`${id}-video-state`} data-state={upload.state} className="m-0 text-sm text-foreground">
      {stateLine(upload.state, upload)}
    </p>
  );
}

function stateLine(state: LearningVideoUploadState, upload: LearningVideoUpload): string {
  const file = V.file(upload.fileName, upload.sizeBytes);
  if (state === "error") {
    const reason = upload.errorReason ? V.reason[upload.errorReason] : null;
    return `${V.state.error}${reason ? `: ${reason}` : ""} · ${file}`;
  }
  return `${V.state[state]} · ${file}`;
}

/** A refused upload call in the staff member's words: its field errors, else the fallback. */
function refusalLines(error: unknown, fallback: string): string[] {
  const fields = asRefusal(error).fieldErrors ?? [];
  const lines = fields.map(({ path, message }) => V.field[path.split(".")[0] ?? path] ?? message);
  return lines.length > 0 ? [...new Set(lines)] : [fallback];
}
