"use client";

import { useEffect, useRef, useState } from "react";
import { Checkbox, Input, Label } from "@ds/design-system";
import { LEARNING_STEP_INPUTS, type LearningStepAdmin } from "@ds/schemas";

import { videoDurationSec } from "../catalog/step-content";
import { readAudioLength } from "./audio-length";
import {
  CONTENT_COPY as CC,
  contentErrorsOf,
  type ContentErrors,
} from "./content-copy";
import { FieldError } from "./question-editor";

// 024 EARS-2 / EARS-28 — a `podcast` step's inputs: the audio file, its length
// (prefilled from the file, editable) and the companion mark.

const AUDIO = LEARNING_STEP_INPUTS.podcast.media!;

export interface PodcastDraft {
  file: File | null;
  lengthSec: string;
  companion: boolean;
}

export const emptyPodcast = (): PodcastDraft => ({
  file: null,
  lengthSec: "",
  companion: false,
});

export const podcastDraftOf = (step: LearningStepAdmin): PodcastDraft => ({
  file: null,
  lengthSec: String(videoDurationSec(step) || ""),
  companion: step.companion,
});

/** A file over the size cap never leaves the browser. */
export const audioTooLarge = (file: File | null): boolean =>
  file !== null && file.size > AUDIO.maxBytes;

export function PodcastFields({
  idPrefix,
  draft,
  errors,
  onChange,
}: {
  idPrefix: string;
  draft: PodcastDraft;
  errors: ContentErrors;
  /** Applied over the draft of the moment: the length arrives after the file. */
  onChange: (patch: Partial<PodcastDraft>) => void;
}) {
  const [unread, setUnread] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  // Only the last picked file's length is taken.
  const picked = useRef<File | null>(null);
  // A file taken out of the draft (sent, reverted) leaves the form whole: a
  // length still being read is not its length any more.
  useEffect(() => {
    if (draft.file) return;
    if (input.current) input.current.value = "";
    picked.current = null;
    setUnread(false);
  }, [draft.file]);
  const pick = async (file: File | null) => {
    picked.current = file;
    setUnread(false);
    onChange({ file });
    if (!file || audioTooLarge(file)) return;
    const length = await readAudioLength(file);
    if (picked.current !== file) return;
    if (length === null) setUnread(true);
    else onChange({ lengthSec: String(length) });
  };
  const fileError = audioTooLarge(draft.file)
    ? contentErrorsOf([{ path: "file" }], "podcast")["file"]
    : errors["file"];
  const lengthError = errors["payload.durationSec"];
  const companionError = errors["companion"];
  const ids = {
    file: `${idPrefix}-audio`,
    length: `${idPrefix}-length`,
    companion: `${idPrefix}-companion`,
  };
  const described = (id: string, error: string | undefined) =>
    error
      ? {
          "aria-invalid": true as const,
          "aria-describedby": `${id}-hint ${id}-error`,
        }
      : { "aria-describedby": `${id}-hint` };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={ids.file}>{CC.podcastFile}</Label>
        <Input
          ref={input}
          id={ids.file}
          type="file"
          accept={[...AUDIO.contentTypes, ".mp3", ".m4a"].join(",")}
          {...described(ids.file, fileError)}
          onChange={(e) => void pick(e.target.files?.[0] ?? null)}
        />
        {draft.file ? (
          <p className="m-0 break-words text-sm text-foreground">
            {CC.podcastPicked(draft.file.name, draft.file.size)}
          </p>
        ) : null}
        <p
          id={`${ids.file}-hint`}
          className="m-0 text-sm text-muted-foreground"
        >
          {CC.podcastFileHint}
        </p>
        <FieldError id={`${ids.file}-error`} text={fileError} />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={ids.length}>{CC.podcastLength}</Label>
        <Input
          id={ids.length}
          type="number"
          min={1}
          inputMode="numeric"
          value={draft.lengthSec}
          required
          {...described(ids.length, lengthError)}
          onChange={(e) => onChange({ lengthSec: e.target.value })}
        />
        <p
          id={`${ids.length}-hint`}
          role="status"
          className="m-0 text-sm text-muted-foreground"
        >
          {unread ? CC.podcastLengthUnread : CC.podcastLengthHint}
        </p>
        <FieldError id={`${ids.length}-error`} text={lengthError} />
      </div>
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <Checkbox
          checked={draft.companion}
          {...described(ids.companion, companionError)}
          onChange={(e) => onChange({ companion: e.target.checked })}
        >
          {CC.companion}
        </Checkbox>
        <p
          id={`${ids.companion}-hint`}
          className="m-0 text-sm text-muted-foreground"
        >
          {CC.companionHint}
        </p>
        <FieldError id={`${ids.companion}-error`} text={companionError} />
      </div>
    </div>
  );
}

/** The share of the audio file sent so far. */
export function AudioUploadProgress({ percent }: { percent: number }) {
  return (
    <div
      data-testid="audio-upload"
      className="flex items-center gap-3 text-xs font-bold tabular-nums"
    >
      <span>{CC.uploading}</span>
      <span
        role="progressbar"
        aria-label={CC.uploading}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1 flex-1 bg-muted"
      >
        <span
          className="block h-full bg-primary-action"
          style={{ width: `${percent}%` }}
        />
      </span>
      <span>{CC.uploaded(percent)}</span>
    </div>
  );
}
