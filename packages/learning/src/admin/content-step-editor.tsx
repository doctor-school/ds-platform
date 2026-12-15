"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Badge, Button } from "@ds/design-system";
import type {
  LearningElementType,
  LearningStepAdmin,
  LearningStepRead,
  UpdateLearningStepRequest,
} from "@ds/schemas";

import { caseStages, videoDurationSec } from "../catalog/step-content";
import { CardsBody } from "../ui/cards-step";
import { CaseBody } from "../ui/case-step";
import { ADMIN_COPY as C } from "./admin-copy";
import {
  CardImageField,
  CardsFields,
  cardsDraftOf,
  cardsOf,
  cardsPayloadOf,
  type CardDraft,
  type PictureDraft,
} from "./cards-form";
import {
  CaseFields,
  caseDraftOf,
  casePayloadOf,
  type StageDraft,
} from "./case-form";
import { CONTENT_COPY as CC, type ContentErrors } from "./content-copy";
import {
  AudioUploadProgress,
  PodcastFields,
  audioTooLarge,
  podcastDraftOf,
  type PodcastDraft,
} from "./podcast-form";

// 024 EARS-28 — a saved card, case or podcast step on the lesson composition
// screen: its size, its form and its preview. A form holds a draft only while
// it differs from the step: a save drops the draft, a refusal, a failed save or
// another write of the same step (a card's image, a newer version) leaves it. A
// draft keeps the version it was started from, so a version another window made
// since is named in the form before a save replaces it.

const CONTENT_TYPES: readonly LearningElementType[] = [
  "microlearning",
  "clinical-case",
  "podcast",
];
export const isContentStep = (step: Pick<LearningStepAdmin, "type">): boolean =>
  CONTENT_TYPES.includes(step.type);

export interface ContentStepPort {
  step: LearningStepAdmin;
  busy: boolean;
  editable: boolean;
  /** The last refused write's errors on this step's form. */
  errors: ContentErrors;
  /** The same of one card's image. */
  cardErrors: (cardId: string) => ContentErrors;
  onShift: () => void;
  /** The version this screen's own writes have made of `version`, itself when none. */
  ownVersionAfter: (version: number) => number;
  /**
   * Every write resolves `true` once it is saved. A draft's save names the
   * version the draft was started from (`base`).
   */
  onSave: (body: UpdateLearningStepRequest, base: number) => Promise<boolean>;
  onCardImage: (
    cardId: string,
    no: number,
    image: { file: File; alt: string } | null,
  ) => Promise<boolean>;
  onPodcast: (
    changes: UpdateLearningStepRequest | null,
    file: File | null,
    base: number,
  ) => Promise<boolean>;
  /** The share of this step's audio file sent so far; null = no upload runs. */
  uploadPercent: number | null;
  /** The audio file a new step was saved without: its upload failed. */
  keptFile: File | null;
}

export function ContentStepEditor(props: ContentStepPort) {
  switch (props.step.type) {
    case "microlearning":
      return <CardsEditor {...props} />;
    case "clinical-case":
      return <CaseEditor {...props} />;
    case "podcast":
      return <PodcastEditor {...props} />;
    default:
      return null;
  }
}

const SizeLine = ({ children }: { children: ReactNode }) => (
  <p data-testid="step-size" className="m-0 text-sm text-muted-foreground">
    {children}
  </p>
);

/** A form's unsaved content with the step version it was started from; null = none. */
interface Held<T> {
  value: T;
  base: number;
}

function useStepDraft<T>(
  { step, ownVersionAfter }: ContentStepPort,
  stored: T,
) {
  const [held, setHeld] = useState<Held<T> | null>(null);
  return {
    held,
    /** Another window made a newer version than the draft was started from. */
    stale: held !== null && step.version > ownVersionAfter(held.base),
    /** `next` answers null once nothing unsaved is left. */
    change: (next: (now: T) => T | null) =>
      setHeld((now) => {
        const value = next(now ? now.value : stored);
        return value === null
          ? null
          : { value, base: now ? now.base : step.version };
      }),
    drop: () => setHeld(null),
    /** A save stored `sent`; what was typed since it was sent stays. */
    saved: (sent: T, rest: (now: T) => T = (now) => now) =>
      setHeld((now) =>
        !now || now.value === sent ? null : { ...now, value: rest(now.value) },
      ),
    /** What the draft replaces stays unseen, whatever this screen writes of the step next. */
    keepStale: () => setHeld((now) => now && { ...now, base: 0 }),
  };
}

function EditorForm({
  stepId,
  saveLabel,
  busy,
  blocked = false,
  dirty,
  pending = dirty,
  stale,
  onRevert,
  onSubmit,
  children,
}: {
  stepId: string;
  saveLabel: string;
  busy: boolean;
  blocked?: boolean;
  /** The form's own save has something to send. */
  dirty: boolean;
  /** Anything in the form is unsaved, a part with its own save button included. */
  pending?: boolean;
  /** The draft's save would replace another window's change. */
  stale: boolean;
  onRevert: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="flex flex-col gap-4"
      data-testid={`content-form-${stepId}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !blocked && !busy) onSubmit();
      }}
    >
      {children}
      {stale ? (
        <Alert variant="warn" data-testid="draft-stale">
          {CC.staleDraft}
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || blocked || !dirty}>
          {saveLabel}
        </Button>
        {pending ? (
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={onRevert}
            >
              {CC.revert}
            </Button>
            <span className="text-sm text-muted-foreground">{CC.unsaved}</span>
          </>
        ) : null}
      </div>
    </form>
  );
}

/** The doctor's own step component over the saved step, recording nothing. */
function Preview({
  stepId,
  note,
  children,
}: {
  stepId: string;
  note?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div>
        <Button
          type="button"
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? CC.hidePreview : CC.preview}
        </Button>
      </div>
      {open ? (
        <div
          data-testid={`content-preview-${stepId}`}
          className="flex flex-col gap-3"
        >
          <Alert variant="info">
            {CC.previewHint}
            {note ? ` ${note}` : null}
          </Alert>
          {children}
        </div>
      ) : null}
    </>
  );
}

const nothingRecorded = () => undefined;

type Body<T extends LearningStepRead["body"]["type"]> = Extract<
  LearningStepRead["body"],
  { type: T }
>;

/** The cards' unsent pictures by card id: each goes with its own button, not with the form's save. */
type Pictures = Readonly<Record<string, PictureDraft>>;
const NO_PICTURES: Pictures = {};

function CardsEditor(port: ContentStepPort) {
  const { step, busy, editable, errors, onShift, onSave } = port;
  const { cardErrors, onCardImage } = port;
  const stored = useMemo(() => cardsDraftOf(step), [step]);
  const draft = useStepDraft<CardDraft[]>(port, stored);
  const cards = cardsOf(step);
  const pictures = useStepDraft<Pictures>(port, NO_PICTURES);
  const unsent = pictures.held?.value ?? NO_PICTURES;
  // A picture of a card another window removed has no field to be sent from.
  const picked = cards.some((c) => unsent[c.cardId]);
  const setPicture = (
    cardId: string,
    next: (now: PictureDraft | undefined) => PictureDraft | null,
  ) =>
    pictures.change(({ [cardId]: now, ...rest }) => {
      const picture = next(now);
      if (picture) return { ...rest, [cardId]: picture };
      return Object.keys(rest).length > 0 ? rest : null;
    });
  const sendPicture = async (
    cardId: string,
    no: number,
    file: File,
    alt: string,
  ) => {
    const sent = unsent[cardId];
    if (await onCardImage(cardId, no, { file, alt }))
      // What was picked or typed while it was being sent stays.
      setPicture(cardId, (now) =>
        !now || now === sent
          ? null
          : { ...now, file: now.file === file ? null : now.file },
      );
  };
  const body: Body<"microlearning"> = {
    type: "microlearning",
    // Every card reads as viewed, so the component reports none.
    cards: cards.map((c) => ({ ...c, image: null, viewed: true })),
  };
  const save = async () => {
    const sent = draft.held;
    if (!sent) return;
    const payload = cardsPayloadOf(sent.value, step);
    if (!(await onSave({ payload }, sent.base))) return;
    draft.saved(sent.value);
    // The save replaced the texts: another window's picture is still to be replaced.
    if (pictures.stale) pictures.keepStale();
  };
  return (
    <div className="flex flex-col gap-4">
      <SizeLine>{CC.cardsSize(cards.length)}</SizeLine>
      {editable ? (
        <EditorForm
          stepId={step.id}
          saveLabel={CC.saveCards}
          busy={busy}
          dirty={draft.held !== null}
          pending={draft.held !== null || picked}
          stale={draft.stale || (picked && pictures.stale)}
          onRevert={() => {
            onShift();
            draft.drop();
            pictures.drop();
          }}
          onSubmit={() => void save()}
        >
          <CardsFields
            idPrefix={`step-${step.id}`}
            draft={draft.held?.value ?? stored}
            errors={errors}
            onChange={(next) => draft.change(() => next)}
            onShift={onShift}
            extra={({ cardId }, no) => {
              const card = cards.find((c) => c.cardId === cardId);
              return card ? (
                <CardImageField
                  id={`card-${card.cardId}-image`}
                  no={no}
                  image={card.image}
                  draft={unsent[card.cardId] ?? null}
                  busy={busy}
                  errors={cardErrors(card.cardId)}
                  onChange={(next) => setPicture(card.cardId, () => next)}
                  onUpload={(file, alt) =>
                    void sendPicture(card.cardId, no, file, alt)
                  }
                  onRemove={() => void onCardImage(card.cardId, no, null)}
                />
              ) : (
                <p className="m-0 text-sm text-muted-foreground">
                  {CC.cardImageAfterSave}
                </p>
              );
            }}
          />
        </EditorForm>
      ) : null}
      {cards.length > 0 ? (
        <Preview
          stepId={step.id}
          {...(cards.some((c) => c.image) ? { note: CC.previewNoImages } : {})}
        >
          <CardsBody
            key={step.version}
            stepId={step.id}
            reader={undefined}
            body={body}
            onChanged={nothingRecorded}
          />
        </Preview>
      ) : null}
    </div>
  );
}

function CaseEditor(port: ContentStepPort) {
  const { step, busy, editable, errors, onShift, onSave } = port;
  const stored = useMemo(() => caseDraftOf(step), [step]);
  const draft = useStepDraft<StageDraft[]>(port, stored);
  const body = useMemo<Body<"clinical-case">>(
    () => ({
      type: "clinical-case",
      stages: caseStages(step).map((s) => ({
        ...s,
        question: s.question && { ...s.question, answerOptionId: null },
      })),
      ended: false,
    }),
    [step],
  );
  const save = async () => {
    const sent = draft.held;
    if (!sent) return;
    const payload = casePayloadOf(sent.value, step);
    if (await onSave({ payload }, sent.base)) draft.saved(sent.value);
  };
  return (
    <div className="flex flex-col gap-4">
      <SizeLine>{CC.caseSize(body.stages.length)}</SizeLine>
      {editable ? (
        <EditorForm
          stepId={step.id}
          saveLabel={CC.saveCase}
          busy={busy}
          dirty={draft.held !== null}
          stale={draft.stale}
          onRevert={() => {
            onShift();
            draft.drop();
          }}
          onSubmit={() => void save()}
        >
          <CaseFields
            idPrefix={`step-${step.id}`}
            draft={draft.held?.value ?? stored}
            errors={errors}
            onChange={(next) => draft.change(() => next)}
            onShift={onShift}
          />
        </EditorForm>
      ) : null}
      {body.stages.length > 0 ? (
        <Preview stepId={step.id}>
          <CaseBody
            key={step.version}
            stepId={step.id}
            reader={undefined}
            body={body}
            onChanged={nothingRecorded}
            preview
          />
        </Preview>
      ) : null}
    </div>
  );
}

function PodcastEditor(port: ContentStepPort) {
  const { step, busy, editable, errors, onShift } = port;
  const { onPodcast, uploadPercent, keptFile } = port;
  const stored = useMemo(() => podcastDraftOf(step), [step]);
  const draft = useStepDraft<PodcastDraft>(port, stored);
  useEffect(() => {
    if (keptFile) draft.change((now) => ({ ...now, file: keptFile }));
    // Only a newly kept file is taken: a later save of the step does not bring it back.
  }, [keptFile]);
  const save = async () => {
    if (!draft.held) return;
    const { value: sent, base } = draft.held;
    const changes: UpdateLearningStepRequest = {
      ...(sent.lengthSec === stored.lengthSec
        ? {}
        : { payload: { durationSec: Number(sent.lengthSec) } }),
      ...(sent.companion === stored.companion
        ? {}
        : { companion: sent.companion }),
    };
    const saved = await onPodcast(
      Object.keys(changes).length > 0 ? changes : null,
      sent.file,
      base,
    );
    if (saved)
      draft.saved(sent, (now) => ({
        ...now,
        file: now.file === sent.file ? null : now.file,
      }));
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <SizeLine>{CC.podcastSize(videoDurationSec(step))}</SizeLine>
        {step.companion ? (
          <Badge variant="success" data-testid="step-companion">
            {CC.companion}
          </Badge>
        ) : null}
        {step.media ? null : <Badge variant="label">{C.noFile}</Badge>}
      </div>
      {uploadPercent === null ? null : (
        <AudioUploadProgress percent={uploadPercent} />
      )}
      {editable ? (
        <EditorForm
          stepId={step.id}
          saveLabel={CC.savePodcast}
          busy={busy}
          blocked={audioTooLarge(draft.held?.value.file ?? null)}
          dirty={draft.held !== null}
          stale={draft.stale}
          onRevert={() => {
            onShift();
            draft.drop();
          }}
          onSubmit={() => void save()}
        >
          <PodcastFields
            idPrefix={`step-${step.id}`}
            draft={draft.held?.value ?? stored}
            errors={errors}
            onChange={(patch) => draft.change((now) => ({ ...now, ...patch }))}
          />
        </EditorForm>
      ) : null}
    </div>
  );
}
