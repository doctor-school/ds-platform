"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Badge, Button } from "@ds/design-system";
import type {
  LearningElementType,
  LearningStepAdmin,
  LearningStepRead,
  UpdateLearningStepRequest,
} from "@ds/schemas";

import { caseStages, videoDurationSec } from "../catalog/element-types";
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
// another write of the same step (a card's image, a newer version) leaves it.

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
  /** Every write resolves `true` once it is saved. */
  onSave: (body: UpdateLearningStepRequest) => Promise<boolean>;
  onCardImage: (
    cardId: string,
    no: number,
    image: { file: File; alt: string } | null,
  ) => Promise<boolean>;
  onPodcast: (
    changes: UpdateLearningStepRequest | null,
    file: File | null,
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

function EditorForm({
  stepId,
  saveLabel,
  busy,
  blocked = false,
  dirty,
  onRevert,
  onSubmit,
  children,
}: {
  stepId: string;
  saveLabel: string;
  busy: boolean;
  blocked?: boolean;
  dirty: boolean;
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
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || blocked || !dirty}>
          {saveLabel}
        </Button>
        {dirty ? (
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

function CardsEditor({
  step,
  busy,
  editable,
  errors,
  cardErrors,
  onShift,
  onSave,
  onCardImage,
}: ContentStepPort) {
  const [draft, setDraft] = useState<CardDraft[] | null>(null);
  const stored = useMemo(() => cardsDraftOf(step), [step]);
  const cards = cardsOf(step);
  const body: Body<"microlearning"> = {
    type: "microlearning",
    // Every card reads as viewed, so the component reports none.
    cards: cards.map((c) => ({ ...c, image: null, viewed: true })),
  };
  const save = async () => {
    const sent = draft;
    if (sent && (await onSave({ payload: cardsPayloadOf(sent, step) })))
      setDraft((now) => (now === sent ? null : now));
  };
  return (
    <div className="flex flex-col gap-4">
      <SizeLine>{CC.cardsSize(cards.length)}</SizeLine>
      {editable ? (
        <EditorForm
          stepId={step.id}
          saveLabel={CC.saveCards}
          busy={busy}
          dirty={draft !== null}
          onRevert={() => {
            onShift();
            setDraft(null);
          }}
          onSubmit={() => void save()}
        >
          <CardsFields
            idPrefix={`step-${step.id}`}
            draft={draft ?? stored}
            errors={errors}
            onChange={setDraft}
            onShift={onShift}
            extra={({ cardId }, no) => {
              const card = cards.find((c) => c.cardId === cardId);
              return card ? (
                <CardImageField
                  id={`card-${card.cardId}-image`}
                  no={no}
                  image={card.image}
                  busy={busy}
                  errors={cardErrors(card.cardId)}
                  onUpload={(file, alt) =>
                    onCardImage(card.cardId, no, { file, alt })
                  }
                  onRemove={() => onCardImage(card.cardId, no, null)}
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
            body={body}
            onChanged={nothingRecorded}
          />
        </Preview>
      ) : null}
    </div>
  );
}

function CaseEditor({
  step,
  busy,
  editable,
  errors,
  onShift,
  onSave,
}: ContentStepPort) {
  const [draft, setDraft] = useState<StageDraft[] | null>(null);
  const stored = useMemo(() => caseDraftOf(step), [step]);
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
    const sent = draft;
    if (sent && (await onSave({ payload: casePayloadOf(sent, step) })))
      setDraft((now) => (now === sent ? null : now));
  };
  return (
    <div className="flex flex-col gap-4">
      <SizeLine>{CC.caseSize(body.stages.length)}</SizeLine>
      {editable ? (
        <EditorForm
          stepId={step.id}
          saveLabel={CC.saveCase}
          busy={busy}
          dirty={draft !== null}
          onRevert={() => {
            onShift();
            setDraft(null);
          }}
          onSubmit={() => void save()}
        >
          <CaseFields
            idPrefix={`step-${step.id}`}
            draft={draft ?? stored}
            errors={errors}
            onChange={setDraft}
            onShift={onShift}
          />
        </EditorForm>
      ) : null}
      {body.stages.length > 0 ? (
        <Preview stepId={step.id}>
          <CaseBody
            key={step.version}
            stepId={step.id}
            body={body}
            onChanged={nothingRecorded}
            preview
          />
        </Preview>
      ) : null}
    </div>
  );
}

function PodcastEditor({
  step,
  busy,
  editable,
  errors,
  onShift,
  onPodcast,
  uploadPercent,
  keptFile,
}: ContentStepPort) {
  const [draft, setDraft] = useState<PodcastDraft | null>(null);
  const stored = useMemo(() => podcastDraftOf(step), [step]);
  useEffect(() => {
    if (keptFile)
      setDraft((now) => ({ ...(now ?? stored), file: keptFile }));
    // Only a newly kept file is taken: a later save of the step does not bring it back.
  }, [keptFile]);
  const save = async () => {
    const sent = draft;
    if (!sent) return;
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
    );
    if (saved)
      setDraft((now) =>
        now === sent || !now
          ? null
          : { ...now, file: now.file === sent.file ? null : now.file },
      );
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
          blocked={audioTooLarge(draft?.file ?? null)}
          dirty={draft !== null}
          onRevert={() => {
            onShift();
            setDraft(null);
          }}
          onSubmit={() => void save()}
        >
          <PodcastFields
            idPrefix={`step-${step.id}`}
            draft={draft ?? stored}
            errors={errors}
            onChange={(patch) =>
              setDraft((now) => ({ ...(now ?? stored), ...patch }))
            }
          />
        </EditorForm>
      ) : null}
    </div>
  );
}
