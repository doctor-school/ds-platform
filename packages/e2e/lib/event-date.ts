/**
 * «16 июля 2026» — the full date an event must carry (004 EARS-12, #5311), in
 * the zone it is shown in. Put together here from the date parts, not taken from
 * the product formatter, so a step's expectation stays independent of it.
 */
export function expectedEventDate(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "numeric",
    month: "long",
    year: "numeric",
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)!.value;
  return `${read("day")} ${read("month")} ${read("year")}`;
}
