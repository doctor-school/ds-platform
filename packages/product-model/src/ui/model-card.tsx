import type { ReactNode, RefObject } from "react";

import { Button } from "@ds/design-system/button";
import { Card } from "@ds/design-system/card";
import { FilterChip } from "@ds/design-system/filter-chip";

import {
  BUTTON_COPY,
  PEOPLE,
  PLACES,
  QUESTIONS,
  STEPS,
  SWITCH_COPY,
} from "../copy";
import {
  isLastStep,
  PERSON_IDS,
  type PersonId,
  STEP_COUNT,
  type View,
} from "../model/view";
import styles from "./model-stage.module.css";

export interface ModelCardProps {
  readonly view: View;
  readonly card: RefObject<HTMLDivElement | null>;
  readonly title: RefObject<HTMLHeadingElement | null>;
  readonly next: RefObject<HTMLButtonElement | null>;
  readonly onStep: (by: 1 | -1) => void;
  readonly onPerson: (person: PersonId) => void;
  readonly onClose: () => void;
}

/** The card of a step, a person or a place (053 EARS-4…EARS-6). */
export function ModelCard({ view, card, ...parts }: ModelCardProps) {
  if (view.kind === "whole") return null;
  return (
    <Card
      ref={card}
      data-testid="product-model-card"
      className={`${styles.card} px-5 pt-4.5 layout:px-6.5 layout:pt-6.5`}
    >
      {view.kind === "case" ? (
        <StepCard step={view.step} last={isLastStep(view)} {...parts} />
      ) : view.kind === "person" ? (
        <PersonCard person={view.person} {...parts} />
      ) : (
        <>
          <Title title={parts.title}>{PLACES[view.place].name}</Title>
          <Text>{PLACES[view.place].text}</Text>
          <Buttons>
            <Button type="button" variant="outline" onClick={parts.onClose}>
              {BUTTON_COPY.whole}
            </Button>
          </Buttons>
        </>
      )}
    </Card>
  );
}

type Parts = Omit<ModelCardProps, "view" | "card">;

function StepCard({
  step,
  last,
  title,
  next,
  onStep,
}: Parts & { readonly step: number; readonly last: boolean }) {
  const copy = STEPS[step - 1];
  if (!copy) return null;
  return (
    <>
      <div
        role="progressbar"
        aria-label={SWITCH_COPY.case}
        aria-live="off"
        aria-valuemin={1}
        aria-valuemax={STEP_COUNT}
        aria-valuenow={step}
        className="mb-3 flex gap-1.25 layout:mb-4"
      >
        {STEPS.map(({ part }, index) => (
          <span
            key={index}
            className={`h-1.5 flex-1 ${
              index >= step
                ? "bg-hairline"
                : part === PARTNERS
                  ? styles.partners
                  : "bg-primary-action"
            }`}
          />
        ))}
      </div>
      <p className="text-body-compact layout:mb-1 font-semibold text-muted-foreground">
        {copy.part}
      </p>
      <Title title={title}>{copy.title}</Title>
      <Text>{copy.text}</Text>
      <Buttons>
        <Button
          type="button"
          variant="outline"
          disabled={step === 1}
          onClick={() => onStep(-1)}
        >
          {BUTTON_COPY.back}
        </Button>
        <Button ref={next} type="button" onClick={() => onStep(1)}>
          {last ? BUTTON_COPY.whole : BUTTON_COPY.next}
        </Button>
      </Buttons>
    </>
  );
}

/** The part of the way drawn in the orange of the partners. */
const PARTNERS = STEPS[7]?.part;

function PersonCard({
  person,
  onPerson,
}: Parts & { readonly person: PersonId }) {
  return (
    <>
      <div
        role="group"
        aria-label={SWITCH_COPY.people}
        aria-live="off"
        className="grid grid-cols-3 gap-2"
      >
        {PERSON_IDS.map((id) => (
          <FilterChip
            key={id}
            data-person={id}
            selected={id === person}
            onClick={() => onPerson(id)}
            className="min-h-11"
          >
            {PEOPLE[id].name}
          </FilterChip>
        ))}
      </div>
      <dl className={`${styles.answers} pb-6.5`}>
        {QUESTIONS.map((question, index) => (
          <div key={question} className="mt-2 layout:mt-4">
            <dt className="font-bold">{question}</dt>
            <dd>{PEOPLE[person].answers[index]}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** The focus comes to the title when a card opens (053 design §3). */
function Title({
  title,
  children,
}: {
  readonly title: ModelCardProps["title"];
  readonly children: string;
}) {
  return (
    <h2
      ref={title}
      tabIndex={-1}
      className={`${styles.cardTitle} font-extrabold leading-title tracking-heading outline-none`}
    >
      {children}
    </h2>
  );
}

function Text({ children }: { readonly children: string }) {
  return (
    <p className={`${styles.cardText} mt-1.5 leading-normal layout:mt-2.5`}>
      {children}
    </p>
  );
}

/** Always in reach, however long the text above is. */
function Buttons({ children }: { readonly children: ReactNode }) {
  return (
    <div
      aria-live="off"
      className="sticky bottom-0 flex gap-3 bg-card pb-6 pt-3 layout:pb-6.5 layout:pt-5"
    >
      {children}
    </div>
  );
}
