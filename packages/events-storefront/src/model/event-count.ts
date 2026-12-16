import { type PluralNoun, formatCount } from "@ds/listing/model";

/** The host's event noun in its three count forms (wave-2 entry gate §4.4 `copy.eventNoun`). */
export type { PluralNoun };

/** The default event noun; a host overrides it through `copy.eventNoun` (the Academy: «эфир»). */
export const DEFAULT_EVENT_NOUN: PluralNoun = {
  one: "событие",
  few: "события",
  many: "событий",
};

/** «1 событие», «2 события», «5 событий» — the list module's plural rule with the host's noun. */
export function formatEventCount(
  count: number,
  noun: PluralNoun = DEFAULT_EVENT_NOUN,
): string {
  return formatCount(count, noun);
}
