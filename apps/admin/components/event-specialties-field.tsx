"use client";

import { useState } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useTranslations } from "next-intl";
import { Badge, Button } from "@ds/design-system";
import {
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@ds/design-system/form";
import { SpecialtyCombobox } from "@/components/specialty-combobox";
import {
  addEventSpecialty,
  type EventSpecialtyRows,
  makeEventSpecialtyPrimary,
  moveEventSpecialty,
  removeEventSpecialty,
} from "@/lib/event-specialty-rows";
import type { EventFormFields } from "@/lib/form-schemas";

/**
 * «Специальности» of an event for doctors (ADR-0016 design §2.17, #2612): the
 * search over the Минздрав book adds a specialty, the list keeps the order and
 * the one «Основная». The rows are a form value like any other field and are
 * saved with the event.
 */
export function EventSpecialtiesField({
  form,
}: {
  form: UseFormReturn<EventFormFields>;
}) {
  const t = useTranslations("events.specialties");
  const [bookFailed, setBookFailed] = useState(false);

  return (
    <FormField
      control={form.control}
      name="specialtyLinks"
      render={({ field }) => {
        const rows = field.value;
        const change = (next: EventSpecialtyRows) => {
          form.clearErrors("specialtyLinks");
          field.onChange([...next]);
        };
        return (
          <FormItem data-testid="event-specialties">
            <FormLabel htmlFor="event-specialty">{t("label")}</FormLabel>
            {rows.length > 0 ? (
              <ol
                className="flex flex-col border-2 border-hairline bg-card"
                data-testid="event-specialties-rows"
              >
                {rows.map((row, index) => (
                  <li
                    key={row.specialtyId}
                    className="flex flex-col gap-3 border-b-2 border-hairline p-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
                    data-testid={`event-specialty-row-${index}`}
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-bold text-foreground">
                      {row.name}
                      {row.isPrimary ? (
                        <Badge variant="label">{t("primary")}</Badge>
                      ) : null}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {row.isPrimary ? null : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          aria-label={t("makePrimaryOf", { name: row.name })}
                          onClick={() =>
                            change(
                              makeEventSpecialtyPrimary(rows, row.specialtyId),
                            )
                          }
                        >
                          {t("makePrimary")}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={index === 0}
                        aria-label={t("moveUpOf", { name: row.name })}
                        onClick={() =>
                          change(moveEventSpecialty(rows, index, "up"))
                        }
                      >
                        {t("moveUp")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={index === rows.length - 1}
                        aria-label={t("moveDownOf", { name: row.name })}
                        onClick={() =>
                          change(moveEventSpecialty(rows, index, "down"))
                        }
                      >
                        {t("moveDown")}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={t("removeOf", { name: row.name })}
                        onClick={() =>
                          change(removeEventSpecialty(rows, row.specialtyId))
                        }
                      >
                        {t("remove")}
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            ) : null}
            <FormControl>
              <SpecialtyCombobox
                id="event-specialty"
                testId="event-specialty"
                ref={field.ref}
                withoutOther
                // The search only adds: the chosen ones are the rows above.
                value={null}
                onValueChange={(id, name) => {
                  if (!id || !name) return;
                  const next = addEventSpecialty(rows, { id, name });
                  if (next) change(next);
                  else {
                    form.setError("specialtyLinks", {
                      type: "duplicate",
                      message: t("refused.duplicateOf", { name }),
                    });
                  }
                }}
                placeholder={t("placeholder")}
                onBookFailed={setBookFailed}
              />
            </FormControl>
            <FormMessage>
              {bookFailed ? t("bookFailed") : t("hint")}
            </FormMessage>
          </FormItem>
        );
      }}
    />
  );
}
