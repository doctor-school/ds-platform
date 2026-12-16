import { type FormEvent, useCallback, useEffect, useState } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";
import { reveal } from "@ds/design-system";

/**
 * Where a form that refused to submit shows its problems: a control marked
 * invalid, the message of a field whose control carries no such mark, and a
 * refused file (`data-submit-problem` on its message — a file is not a
 * react-hook-form field).
 */
const PROBLEMS =
  '[aria-invalid="true"], [id$="-form-item-message"], [data-submit-problem]';

function firstProblem(form: HTMLFormElement): HTMLElement | null {
  return (
    [...form.querySelectorAll<HTMLElement>(PROBLEMS)].find(
      (element) => element.getClientRects().length > 0,
    ) ?? null
  );
}

/**
 * The submit handler of an admin form (#4718): `form.handleSubmit`, plus the
 * promise that a submit refused on the client leaves the FIRST problem on the
 * screen in view and focused.
 *
 * react-hook-form alone focuses the first invalid field that registered a
 * focusable ref, so it passes over a picker or a radio group, and it knows
 * nothing of a refused file. Here the order is the order on the screen.
 *
 * `blocked` — the form holds a problem its resolver does not see (a refused
 * file): the submit is refused even though every field is valid.
 */
export function useRevealingSubmit<Fields extends FieldValues>(
  form: UseFormReturn<Fields>,
  onValid: (fields: Fields) => void,
  { blocked = false }: { blocked?: boolean } = {},
): (event: FormEvent<HTMLFormElement>) => void {
  const [refused, setRefused] = useState<{ form: HTMLFormElement } | null>(
    null,
  );

  // An effect, so the marks of this very refusal are already in the document.
  useEffect(() => {
    if (!refused) return;
    const problem = firstProblem(refused.form);
    if (problem) reveal(problem);
  }, [refused]);

  return useCallback(
    (event) => {
      const element = event.currentTarget;
      let refusedNow = false;
      const refuse = () => {
        refusedNow = true;
      };
      void form
        .handleSubmit(
          (fields) => (blocked ? refuse() : onValid(fields)),
          refuse,
        )(event)
        .then(() => {
          // react-hook-form re-focuses its own pick in a zero timeout queued
          // before this one; the first problem on the screen has the last word.
          if (refusedNow) setTimeout(() => setRefused({ form: element }));
        });
    },
    [form, onValid, blocked],
  );
}
