"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Badge, Button, Input, Label } from "@ds/design-system";
import {
  LEARNING_CARDS_MAX,
  type LearningMicrolearningCardAdmin,
  type LearningMicrolearningPayloadInput,
  type LearningStepAdmin,
} from "@ds/schemas";

import { QUESTION_IMAGE } from "../catalog/question-formats";
import {
  CONTENT_COPY as CC,
  contentErrorsOf,
  type ContentErrors,
} from "./content-copy";
import {
  AddItem,
  ItemButtons,
  TextField,
  moved,
  newKey,
  patched,
  without,
} from "./list-editor";
import { FieldError } from "./question-editor";

// 024 EARS-2 / EARS-28 — a `microlearning` step's cards: the list is written
// whole with the step, a card's illustration through its own endpoint once the
// card is saved.

export interface CardDraft {
  /** A stable React key; a saved card's key is its id. */
  key: string;
  cardId?: string;
  title: string;
  text: string;
}

const newCard = (): CardDraft => ({ key: newKey(), title: "", text: "" });
export const emptyCards = (): CardDraft[] => [newCard()];

/** The cards as the step read carries them, each illustration by its alt text. */
export const cardsOf = (
  step: Pick<LearningStepAdmin, "payload">,
): LearningMicrolearningCardAdmin[] =>
  (step.payload["cards"] ?? []) as LearningMicrolearningCardAdmin[];

export const cardsDraftOf = (step: LearningStepAdmin): CardDraft[] =>
  cardsOf(step).map(({ cardId, title, text }) => ({
    key: cardId,
    cardId,
    title,
    text,
  }));

/** A card the step no longer holds (removed in another window) is written as a new one. */
export function cardsPayloadOf(
  draft: readonly CardDraft[],
  step?: LearningStepAdmin,
): LearningMicrolearningPayloadInput {
  const stored = new Set(step ? cardsOf(step).map((c) => c.cardId) : []);
  return {
    cards: draft.map(({ cardId, title, text }) => ({
      ...(cardId && stored.has(cardId) ? { cardId } : {}),
      title,
      text,
    })),
  };
}

export function CardsFields({
  idPrefix,
  draft,
  errors,
  extra,
  onChange,
  onShift,
}: {
  idPrefix: string;
  draft: readonly CardDraft[];
  errors: ContentErrors;
  /** What a card carries besides its text: its illustration, or why there is none yet. */
  extra: (card: CardDraft, no: number) => ReactNode;
  onChange: (next: CardDraft[]) => void;
  /** The positions changed: the errors keyed by them are stale. */
  onShift: () => void;
}) {
  const shift = (next: CardDraft[]) => {
    onShift();
    onChange(next);
  };
  const n = draft.length;
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="text-sm font-bold text-foreground">
        {CC.cardsLegend}
      </legend>
      <p className="m-0 text-sm text-muted-foreground">{CC.cardsHint}</p>
      <FieldError
        id={`${idPrefix}-cards-error`}
        text={errors["payload.cards"]}
      />
      <ol className="flex flex-col gap-3">
        {draft.map((card, i) => {
          const no = i + 1;
          const id = `${idPrefix}-${card.key}`;
          const at = `payload.cards.${i}`;
          return (
            <li
              key={card.key}
              data-testid={`card-${no}`}
              className="flex flex-col gap-3 border-2 border-border p-3"
            >
              <p className="m-0 text-sm font-bold text-foreground">
                {CC.card(no)}
              </p>
              <FieldError id={`${id}-id-error`} text={errors[`${at}.cardId`]} />
              <TextField
                id={`${id}-title`}
                label={CC.cardTitle(no)}
                value={card.title}
                max={200}
                error={errors[`${at}.title`]}
                onChange={(title) => onChange(patched(draft, i, { title }))}
              />
              <TextField
                id={`${id}-text`}
                label={CC.cardText(no)}
                value={card.text}
                max={2000}
                multiline
                error={errors[`${at}.text`]}
                onChange={(text) => onChange(patched(draft, i, { text }))}
              />
              {extra(card, no)}
              <ItemButtons
                index={i}
                count={n}
                labels={{
                  up: CC.cardUp(no),
                  down: CC.cardDown(no),
                  remove: CC.removeCard(no),
                }}
                onMove={(delta) => shift(moved(draft, i, delta))}
                onRemove={() => shift(without(draft, i))}
              />
            </li>
          );
        })}
      </ol>
      <AddItem
        label={CC.addCard}
        disabled={n >= LEARNING_CARDS_MAX}
        bound={
          n >= LEARNING_CARDS_MAX
            ? CC.cardsAtMost
            : n === 1
              ? CC.cardsAtLeast
              : null
        }
        onAdd={() => onChange([...draft, newCard()])}
      />
    </fieldset>
  );
}

/** A card's picture not sent yet: the picked file and the typed alt text. */
export interface PictureDraft {
  file: File | null;
  alt: string;
}

/**
 * EARS-2 — a saved card's optional illustration with its alt text (012 media
 * contract). It sits inside the cards form, so its own buttons do the writes.
 */
export function CardImageField({
  id,
  no,
  image,
  draft,
  busy,
  errors,
  onChange,
  onUpload,
  onRemove,
}: {
  id: string;
  no: number;
  image: LearningMicrolearningCardAdmin["image"];
  /** null = nothing unsent. */
  draft: PictureDraft | null;
  busy: boolean;
  errors: ContentErrors;
  onChange: (next: PictureDraft | null) => void;
  onUpload: (file: File, alt: string) => void;
  onRemove: () => void;
}) {
  const storedAlt = image?.alt ?? "";
  const { file, alt } = draft ?? { file: null, alt: storedAlt };
  const change = (patch: Partial<PictureDraft>) => {
    const next = { file, alt, ...patch };
    onChange(next.file || next.alt !== storedAlt ? next : null);
  };
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!file && input.current) input.current.value = "";
  }, [file]);
  const tooLarge = file !== null && file.size > QUESTION_IMAGE.maxBytes;
  const fileError = tooLarge
    ? contentErrorsOf([{ path: "file" }], { cardNo: no })["file"]
    : errors["file"];
  const altError = errors["alt"];
  return (
    <div className="flex flex-col gap-3" data-testid={`card-image-${no}`}>
      <div>
        <Badge variant={image ? "success" : "label"}>
          {image ? CC.cardImageSet(image.alt) : CC.cardImageNone}
        </Badge>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-file`}>{CC.cardImageFile(no)}</Label>
          <Input
            ref={input}
            id={`${id}-file`}
            type="file"
            accept={QUESTION_IMAGE.contentTypes.join(",")}
            aria-invalid={fileError ? true : undefined}
            aria-describedby={fileError ? `${id}-file-error` : undefined}
            onChange={(e) => change({ file: e.target.files?.[0] ?? null })}
          />
          <FieldError id={`${id}-file-error`} text={fileError} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-alt`}>{CC.cardImageAlt(no)}</Label>
          <Input
            id={`${id}-alt`}
            value={alt}
            maxLength={500}
            aria-invalid={altError ? true : undefined}
            aria-describedby={altError ? `${id}-alt-error` : undefined}
            onChange={(e) => change({ alt: e.target.value })}
          />
          <FieldError id={`${id}-alt-error`} text={altError} />
        </div>
      </div>
      <p className="m-0 text-sm text-muted-foreground">{CC.cardImageAltHint}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={
            image ? CC.cardImageReplaceLabel(no) : CC.cardImageUploadLabel(no)
          }
          disabled={busy || !file || tooLarge || !alt.trim()}
          onClick={() => {
            if (file) onUpload(file, alt);
          }}
        >
          {image ? CC.cardImageReplace : CC.cardImageUpload}
        </Button>
        {image ? (
          <Button
            type="button"
            size="sm"
            variant="destructive"
            aria-label={CC.cardImageRemoveLabel(no)}
            disabled={busy}
            onClick={onRemove}
          >
            {CC.cardImageRemove}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
