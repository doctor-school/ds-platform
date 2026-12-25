import { Container } from "@ds/design-system/container";

import { POSTER_FILE, POSTER_TALL_FILE } from "../assets";
import { PAGE_COPY, STEPS, type StepCopy } from "../copy";
import styles from "./model-stage.module.css";

/**
 * The page without 3D (053 EARS-2): the poster on the stage and the case as
 * text below it. Both are in the HTML and read the same records as the cards.
 */

/** The tall poster goes to the windows where the scene stands the model up. */
export function ModelPoster({ assetsPath }: { assetsPath: string }) {
  return (
    <picture>
      <source
        media="(max-aspect-ratio: 1/1)"
        srcSet={`${assetsPath}/${POSTER_TALL_FILE}`}
        width={780}
        height={1334}
      />
      <img
        src={`${assetsPath}/${POSTER_FILE}`}
        alt={PAGE_COPY.posterAlt}
        width={1600}
        height={900}
        fetchPriority="high"
        className={styles.poster}
      />
    </picture>
  );
}

interface NumberedStep extends StepCopy {
  readonly number: number;
}

function partsOfTheWay(): readonly (readonly [string, NumberedStep[]])[] {
  const parts = new Map<string, NumberedStep[]>();
  STEPS.forEach((step, index) => {
    const steps = parts.get(step.part) ?? [];
    steps.push({ ...step, number: index + 1 });
    parts.set(step.part, steps);
  });
  return [...parts];
}

export function ModelStory() {
  return (
    <Container className="py-10 layout:py-18">
      {partsOfTheWay().map(([part, steps], index) => (
        <section
          key={part}
          className={
            "flex flex-col gap-5 layout:flex-row layout:gap-12" +
            (index > 0 ? " mt-14 border-t-2 border-border pt-14" : "")
          }
        >
          <h2 className="text-title-lg font-extrabold leading-title tracking-heading layout:w-65 layout:shrink-0 layout:text-2xl">
            {part}
          </h2>
          <ol className="flex flex-col gap-8">
            {steps.map((step) => (
              <li key={step.number} className="flex gap-3">
                <span className="w-11 shrink-0 text-lg font-extrabold leading-tight text-tint-foreground">
                  {step.number}
                </span>
                <div>
                  <h3 className="text-lg font-bold leading-tight">
                    {step.title}
                  </h3>
                  <p className="mt-1.5 max-w-prose text-base leading-prose text-muted-foreground">
                    {step.text}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </Container>
  );
}
