"use client";

import { WebinarCard } from "@ds/design-system";
import { useEventCards } from "@ds/events-storefront/event-cards";
import type { LearningLessonEvent } from "@ds/schemas";

import type { LearningHostConfig } from "./host-config";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";

/**
 * 024 EARS-60 — the events of a lesson under its step, per
 * `design-source/doctor-lesson.dc.html`: the events feed's card as it is, and
 * above it what taking part means for the lesson. It comes from the lesson read,
 * so a guest and a locked step have it too; no events — no section.
 */
export function LessonEvents({
  events,
  config,
  registeredSlugs,
}: {
  events: readonly LearningLessonEvent[];
  config: LearningHostConfig;
  registeredSlugs: readonly string[];
}) {
  const cards = useEventCards(
    events.map((e) => e.card),
    { registeredSlugs, routes: config.routes },
  );
  if (events.length === 0) return null;
  return (
    <section aria-labelledby="lesson-events-heading" className="px-gutter pt-section">
      <div className="mx-auto max-w-4xl">
        <div className="mb-3 flex items-baseline gap-4">
          <h2
            id="lesson-events-heading"
            className="m-0 whitespace-nowrap text-2xl font-extrabold leading-display tracking-tight"
          >
            {C.event.heading(events.length)}
          </h2>
          <span aria-hidden="true" className="flex-1 border-t-2 border-border" />
        </div>
        <div className="flex flex-col gap-8">
          {events.map((event) => {
            const card = cards.get(event.card.id);
            return card ? (
              <div key={event.id} data-lesson-event="" className="flex flex-col gap-4">
                {event.participation === "optional" ? (
                  <p className="m-0 text-sm font-semibold leading-prose text-muted-foreground">{C.event.optional}</p>
                ) : null}
                <WebinarCard {...card} />
              </div>
            ) : null;
          })}
        </div>
      </div>
    </section>
  );
}
