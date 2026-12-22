"use client";

import { WebinarCard } from "@ds/design-system";
import { useEventCards } from "@ds/events-storefront/event-cards";
import type { LearningLessonEvent } from "@ds/schemas";

import type { LearningHostConfig } from "./host-config";
import { LEARNING_UI_COPY as C } from "./learning-ui-copy";
import { EventMark, requiredEventView } from "./required-event";

/**
 * 024 EARS-60, EARS-64 — the events of a lesson under its step, per
 * `design-source/doctor-lesson.dc.html`: the events feed's card as it is, and
 * above it what taking part means for the lesson or, when the event is required,
 * for the course, with the doctor's mark. It comes from the lesson read,
 * so a guest and a locked step have it too; no events — no section.
 */
export function LessonEvents({
  events,
  signedIn,
  config,
  registeredSlugs,
}: {
  events: readonly LearningLessonEvent[];
  /** false = a guest. */
  signedIn: boolean;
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
            const { mark, note } = requiredEventView(event, signedIn);
            const text = event.participation === "optional" ? C.event.optional : note && C.event.note[note];
            return card ? (
              <div key={event.id} data-lesson-event="" className="flex flex-col gap-4">
                {text ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {mark ? <EventMark mark={mark} /> : null}
                    <p className="m-0 min-w-0 text-sm font-semibold leading-prose text-muted-foreground">{text}</p>
                  </div>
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
