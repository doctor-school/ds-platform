import type { Ref } from "react";

import { Button } from "@ds/design-system/button";
import { Card } from "@ds/design-system/card";

import { PAGE_COPY, SWITCH_COPY } from "../copy";
import {
  SWITCH_CHOICES,
  switchChoice,
  type SwitchChoice,
  type View,
} from "../model/view";
import styles from "./model-stage.module.css";

export interface ViewSwitcherProps {
  readonly view: View;
  readonly onChoose: (choice: SwitchChoice) => void;
  readonly ref?: Ref<HTMLDivElement>;
}

/** The three ways to look, a group of plain buttons (053 design §3). */
export function ViewSwitcher({ view, onChoose, ref }: ViewSwitcherProps) {
  const current = switchChoice(view);
  return (
    <Card
      ref={ref}
      role="group"
      aria-label={PAGE_COPY.switchLabel}
      className={`${styles.switch} p-1`}
    >
      {SWITCH_CHOICES.map((choice) => (
        <Button
          key={choice}
          type="button"
          variant="ghost"
          data-choice={choice}
          aria-pressed={choice === current}
          onClick={() => onChoose(choice)}
          className={`${styles.segment} aria-pressed:bg-primary-action aria-pressed:font-extrabold aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary-hover`}
        >
          {SWITCH_COPY[choice]}
        </Button>
      ))}
    </Card>
  );
}
