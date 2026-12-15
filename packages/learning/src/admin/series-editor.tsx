"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Input,
  Label,
} from "@ds/design-system";
import { Combobox, FormFieldGroup } from "@ds/design-system/blocks";
import {
  LEARNING_SERIES_OPTIONS_MAX,
  LEARNING_SERIES_OPTIONS_MIN,
  LearningSeriesPayloadStoredSchema,
  expertInitials,
  type LearningStepAdmin,
  type LearningStepRead,
  type SetLearningSeriesPartSourceRequest,
  type StreamProvider,
} from "@ds/schemas";

import { LEARNING_COPY_RU } from "../copy/learning-copy-ru";
import { SeriesBody } from "../ui/series-step";
import { ADMIN_COPY as C, SERIES_ADMIN_COPY as SC } from "./admin-copy";
import { ProviderSourceForm } from "./source-form";
import { VideoUploadField, type VideoUploadPort } from "./video-upload";
import type {
  LearningAdminTransport,
  LearningExpertCard,
  LearningExpertChoice,
} from "./transport";

// 024 EARS-42 (#4517) — the `interactive-series` editor of the lesson
// composition screen, built from `@ds/design-system` (no canvas): the choice
// heading and prompt, two to four options each with an expert picked from the
// 012 registry search and its approach, and — once saved — every part's 006
// video source with its media length. The step stores only the expert's id; the
// name and photo shown are the registry record's. The bounds and the removal
// rule of EARS-35 are unavailable controls with their reason; the preview is
// the doctor's own series component (`SeriesBody`), recording nothing.

type ExpertPort = Pick<LearningAdminTransport, "experts" | "expert">;

export interface SeriesOptionDraft {
  /** A stable React key; a saved option's key is its part id. */
  key: string;
  partId?: string;
  expertId: string | null;
  approach: string;
}

export interface SeriesDraft {
  introPartId?: string;
  heading: string;
  prompt: string;
  options: SeriesOptionDraft[];
}

let draftKey = 0;
const newOption = (): SeriesOptionDraft => ({
  key: `new-${(draftKey += 1)}`,
  expertId: null,
  approach: "",
});

export const emptySeriesDraft = (): SeriesDraft => ({
  heading: "",
  prompt: "",
  options: [newOption(), newOption()],
});

const storedSeries = (step: Pick<LearningStepAdmin, "payload">) => {
  const parsed = LearningSeriesPayloadStoredSchema.safeParse(step.payload);
  return parsed.success ? parsed.data : null;
};

/** A saved series step as the editor's draft. */
export function seriesDraftOf(step: LearningStepAdmin): SeriesDraft {
  const stored = storedSeries(step);
  if (!stored) return emptySeriesDraft();
  return {
    introPartId: stored.intro.partId,
    heading: stored.choice.heading,
    prompt: stored.choice.prompt,
    options: stored.options.map((o) => ({
      key: o.partId,
      partId: o.partId,
      expertId: o.expertId,
      approach: o.approach,
    })),
  };
}

/** EARS-35 — the write payload: per part only its id (a new one comes without), per option its expert and approach. */
export function seriesPayloadOf(d: SeriesDraft) {
  return {
    intro: d.introPartId ? { partId: d.introPartId } : {},
    choice: { heading: d.heading, prompt: d.prompt },
    options: d.options.map((o) => ({
      ...(o.partId ? { partId: o.partId } : {}),
      expertId: o.expertId ?? "",
      approach: o.approach,
    })),
  };
}

/** The registry records of the picked experts, read once each. */
function useExpertCards(
  port: ExpertPort,
  ids: readonly (string | null)[],
): Record<string, LearningExpertCard | "failed"> {
  const [cards, setCards] = useState<Record<string, LearningExpertCard | "failed">>({});
  const asked = useRef(new Set<string>());
  // The ids as one string: a new array of the same ids asks nothing again.
  const key = ids.filter(Boolean).join(",");
  useEffect(() => {
    for (const id of key ? key.split(",") : []) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      port
        .expert(id)
        .then((card) => setCards((c) => ({ ...c, [id]: card })))
        .catch(() => setCards((c) => ({ ...c, [id]: "failed" })));
    }
  }, [key, port]);
  return cards;
}

/** EARS-42 — an option's expert, picked through the 012 registry search. */
function ExpertPicker({
  id,
  n,
  port,
  value,
  card,
  disabled,
  onChange,
}: {
  id: string;
  n: number;
  port: ExpertPort;
  value: string | null;
  card: LearningExpertCard | "failed" | undefined;
  disabled: boolean;
  onChange: (expertId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<LearningExpertChoice[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    let live = true;
    setState("loading");
    const timer = setTimeout(() => {
      port
        .experts(query)
        .then((rows) => {
          if (!live) return;
          setFound(rows);
          setState("ready");
        })
        .catch(() => live && setState("failed"));
    }, query ? 250 : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [port, query]);
  const options = found.map((e) => ({ value: e.id, label: e.name ?? SC.expertRemoved }));
  if (value && !found.some((e) => e.id === value) && card && card !== "failed")
    options.unshift({ value, label: card.name ?? SC.expertRemoved });
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <Label htmlFor={id}>{SC.expert(n)}</Label>
      <Combobox
        id={id}
        aria-label={SC.expert(n)}
        options={options}
        value={value}
        onValueChange={onChange}
        onSearchChange={setQuery}
        placeholder={SC.expertPlaceholder}
        searchLabel={SC.expertSearch}
        searchPlaceholder={SC.expertSearchHint}
        emptyLabel={
          state === "loading"
            ? SC.expertsLoading
            : state === "failed"
              ? SC.expertsFailed
              : SC.expertsEmpty
        }
        showSearch
        disabled={disabled}
      />
    </div>
  );
}

/** The picked expert as the registry holds it: photo (or initials) and name. */
function ExpertCardLine({ card }: { card: LearningExpertCard | "failed" | undefined }) {
  if (!card || card === "failed") return null;
  return (
    <div className="flex min-w-0 items-center gap-3" data-testid="series-expert">
      {card.photoUrl ? (
        <img
          src={card.photoUrl}
          alt={card.name ?? ""}
          className="size-10 flex-none object-cover"
        />
      ) : (
        <Avatar variant="tint" aria-hidden="true" className="flex-none">
          {card.initials || expertInitials(card.name)}
        </Avatar>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <p className="min-w-0 break-words text-sm font-bold text-foreground">
          {card.name ?? SC.expertRemoved}
        </p>
        {card.photoUrl ? null : (
          <div>
            <Badge variant="label">{SC.noPhoto}</Badge>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * EARS-42 — the heading, the prompt and the options of a series, shared by the
 * new-step form and a saved step's editor. `published` and `played` carry the
 * removal rule of EARS-35.
 */
export function SeriesFields({
  idPrefix,
  draft,
  port,
  published = false,
  played = [],
  onChange,
}: {
  idPrefix: string;
  draft: SeriesDraft;
  port: ExpertPort;
  published?: boolean;
  played?: readonly string[];
  onChange: (next: SeriesDraft) => void;
}) {
  const cards = useExpertCards(
    port,
    draft.options.map((o) => o.expertId),
  );
  const n = draft.options.length;
  const atMost = n >= LEARNING_SERIES_OPTIONS_MAX;
  const atLeast = n <= LEARNING_SERIES_OPTIONS_MIN;
  const setOption = (i: number, patch: Partial<SeriesOptionDraft>) =>
    onChange({
      ...draft,
      options: draft.options.map((o, j) => (j === i ? { ...o, ...patch } : o)),
    });
  const move = (i: number, delta: number) => {
    const options = [...draft.options];
    const [moved] = options.splice(i, 1);
    options.splice(i + delta, 0, moved!);
    onChange({ ...draft, options });
  };
  return (
    <div className="flex flex-col gap-4">
      <FormFieldGroup>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-heading`}>{SC.choiceHeading}</Label>
          <Input
            id={`${idPrefix}-heading`}
            value={draft.heading}
            maxLength={80}
            required
            onChange={(e) => onChange({ ...draft, heading: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idPrefix}-prompt`}>{SC.prompt}</Label>
          <Input
            id={`${idPrefix}-prompt`}
            value={draft.prompt}
            maxLength={200}
            required
            onChange={(e) => onChange({ ...draft, prompt: e.target.value })}
          />
        </div>
      </FormFieldGroup>
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="text-sm font-bold text-foreground">{SC.optionsLegend}</legend>
        <p className="m-0 text-sm text-muted-foreground">{SC.optionsHint}</p>
        <ol className="flex flex-col gap-3">
          {draft.options.map((o, i) => {
            const no = i + 1;
            const wasPlayed = o.partId !== undefined && played.includes(o.partId);
            const card = o.expertId ? cards[o.expertId] : undefined;
            return (
              <li
                key={o.key}
                data-testid={`series-option-${no}`}
                className="flex flex-col gap-3 border-2 border-border p-3"
              >
                <p className="m-0 text-sm font-bold text-foreground">{SC.option(no)}</p>
                <ExpertPicker
                  id={`${idPrefix}-option-${o.key}-expert`}
                  n={no}
                  port={port}
                  value={o.expertId}
                  card={card}
                  disabled={false}
                  onChange={(expertId) => setOption(i, { expertId })}
                />
                <ExpertCardLine card={card} />
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor={`${idPrefix}-option-${o.key}-approach`}>
                    {SC.approach(no)}
                  </Label>
                  <Input
                    id={`${idPrefix}-option-${o.key}-approach`}
                    value={o.approach}
                    maxLength={120}
                    required
                    onChange={(e) => setOption(i, { approach: e.target.value })}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={SC.optionUp(no)}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    {C.up}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={SC.optionDown(no)}
                    disabled={i === n - 1}
                    onClick={() => move(i, 1)}
                  >
                    {C.down}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    aria-label={SC.removeOption(no)}
                    disabled={atLeast || published || wasPlayed}
                    onClick={() =>
                      onChange({
                        ...draft,
                        options: draft.options.filter((_, j) => j !== i),
                      })
                    }
                  >
                    {C.remove}
                  </Button>
                </div>
                {wasPlayed && !published ? (
                  <p className="m-0 text-sm text-muted-foreground">{SC.played}</p>
                ) : null}
              </li>
            );
          })}
        </ol>
        <div className="flex flex-col items-start gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={atMost || published}
            onClick={() =>
              onChange({ ...draft, options: [...draft.options, newOption()] })
            }
          >
            {SC.addOption}
          </Button>
          {published ? (
            <p className="m-0 text-sm text-muted-foreground">{SC.published}</p>
          ) : atMost ? (
            <p className="m-0 text-sm text-muted-foreground">{SC.atMost}</p>
          ) : atLeast ? (
            <p className="m-0 text-sm text-muted-foreground">{SC.atLeast}</p>
          ) : null}
        </div>
      </fieldset>
    </div>
  );
}

type SeriesBodyRead = Extract<LearningStepRead["body"], { type: "interactive-series" }>;

/** EARS-42 — the saved series as the doctor's step read (no progress), or null while a part has no source. */
function previewBodyOf(
  step: LearningStepAdmin,
  cards: Record<string, LearningExpertCard | "failed">,
): SeriesBodyRead | null {
  const stored = storedSeries(step);
  if (!stored) return null;
  const parts = [stored.intro, ...stored.options];
  if (parts.some((p) => !p.provider || !p.embedRef || !p.durationSec)) return null;
  const read = (p: (typeof parts)[number]) => ({
    partId: p.partId,
    provider: p.provider!,
    embedRef: p.embedRef!,
    durationSec: p.durationSec!,
    positionSec: 0,
    watchedPercent: 0,
    // The staff preview records nothing and is issued no viewer token: a
    // Kinescope part plays in it only from an unencrypted project.
    drmAuthToken: null,
  });
  return {
    type: "interactive-series",
    intro: read(stored.intro),
    choice: stored.choice,
    options: stored.options.map((o) => {
      const card = cards[o.expertId];
      const known = card && card !== "failed" ? card : null;
      return {
        ...read(o),
        approach: o.approach,
        chosen: false,
        expert: {
          id: o.expertId,
          name: known?.name ?? null,
          photo:
            known?.photoUrl && known.name
              ? { url: known.photoUrl, alt: known.name }
              : null,
        },
      };
    }),
    firstChosenPartId: null,
    done: false,
  };
}

/**
 * EARS-42 — a saved series step: its options editor, every part's video
 * source and the preview. On a published lesson the options stay editable
 * (approach, expert, order) and sources settable; adding and removing an
 * option are not (EARS-35).
 */
export function SeriesStepEditor({
  step,
  no,
  lessonNo,
  stepCount,
  published,
  busy,
  port,
  providerLabels,
  watchedPercent,
  onSave,
  onPartSource,
  onReload,
}: {
  step: LearningStepAdmin;
  no: number;
  lessonNo: number;
  stepCount: number;
  published: boolean;
  busy: boolean;
  port: ExpertPort & VideoUploadPort;
  providerLabels: Record<StreamProvider, string>;
  /** The lesson's resolved `viewed.video.percent`, for the preview's completion sentence. */
  watchedPercent: number;
  onSave: (payload: ReturnType<typeof seriesPayloadOf>) => void;
  onPartSource: (partId: string, body: SetLearningSeriesPartSourceRequest) => void;
  /** Re-read the lesson (a part's video upload state, EARS-46). */
  onReload: () => Promise<void> | void;
}) {
  const [draft, setDraft] = useState<SeriesDraft>(() => seriesDraftOf(step));
  const [previewing, setPreviewing] = useState(false);
  const stored = storedSeries(step);
  const cards = useExpertCards(
    port,
    stored ? stored.options.map((o) => o.expertId) : [],
  );
  const body = useMemo(() => previewBodyOf(step, cards), [step, cards]);
  const id = `step-${step.id}-series`;
  const sourceLine = (p: { provider: StreamProvider | null; embedRef: string | null; durationSec: number | null }) =>
    p.provider && p.embedRef && p.durationSec
      ? SC.partSource(providerLabels[p.provider], p.embedRef, p.durationSec)
      : SC.partNoSource;
  return (
    <div className="flex flex-col gap-4" data-testid={`series-editor-${step.id}`}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(seriesPayloadOf(draft));
        }}
      >
        <SeriesFields
          idPrefix={id}
          draft={draft}
          port={port}
          published={published}
          played={step.playedPartIds ?? []}
          onChange={setDraft}
        />
        <div>
          <Button type="submit" disabled={busy}>
            {SC.save}
          </Button>
        </div>
      </form>

      {stored ? (
        <section className="flex flex-col gap-3" aria-labelledby={`${id}-sources`}>
          <h3 id={`${id}-sources`} className="text-base font-bold text-foreground">
            {SC.sources}
          </h3>
          <p className="m-0 text-sm text-muted-foreground">{SC.sourcesHint}</p>
          {[
            { testId: "series-part-intro", label: SC.intro, part: stored.intro },
            ...stored.options.map((o, i) => ({
              testId: `series-part-${i + 1}`,
              label: SC.branch(i + 1),
              part: o,
            })),
          ].map(({ testId, label, part }) => (
            <div key={part.partId} data-testid={testId} className="flex flex-col gap-2">
              <p className="m-0 text-sm font-bold text-foreground">{label}</p>
              <p className="m-0 text-sm text-muted-foreground">{sourceLine(part)}</p>
              <VideoUploadField
                id={`${id}-${part.partId}`}
                stepId={step.id}
                partId={part.partId}
                upload={step.partVideoUploads?.[part.partId] ?? null}
                // EARS-35 — a part's source stays settable on a published lesson.
                editable
                busy={busy}
                port={port}
                onChanged={onReload}
              />
              <ProviderSourceForm
                id={`${id}-${part.partId}`}
                initial={part}
                busy={busy}
                providerLabels={providerLabels}
                withDuration
                onSave={(b) =>
                  onPartSource(part.partId, {
                    provider: b.provider,
                    embedRef: b.embedRef,
                    durationSec: b.durationSec ?? 0,
                  })
                }
              />
            </div>
          ))}
        </section>
      ) : null}

      <div className="flex flex-col items-start gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!body}
          aria-expanded={previewing && body !== null}
          onClick={() => setPreviewing((v) => !v)}
        >
          {previewing && body ? SC.hidePreview : SC.preview}
        </Button>
        {body ? null : (
          <p className="m-0 text-sm text-muted-foreground">{SC.previewUnavailable}</p>
        )}
      </div>
      {previewing && body ? (
        <div data-testid="series-preview" className="flex flex-col gap-3">
          <Alert variant="info">{SC.previewHint}</Alert>
          <SeriesBody
            step={{
              step: {
                id: step.id,
                title: step.title,
                completionSentence: `${LEARNING_COPY_RU.sentencePrefix.step} ${LEARNING_COPY_RU.phrase.seriesWatched(watchedPercent)}`,
              },
            }}
            reader={undefined}
            body={body}
            onChanged={() => undefined}
            lessonNo={lessonNo}
            stepNo={no}
            stepCount={stepCount}
            nextHref={null}
            pathHref=""
            preview
          />
        </div>
      ) : null}
    </div>
  );
}
