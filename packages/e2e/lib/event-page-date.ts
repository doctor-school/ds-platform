/**
 * The date the event page must print — 020 EARS-2 (#5214): «16 июля» in the
 * current year, «16 июля 2027» in any other. Both years are those of the zone the
 * date is shown in. Worked out here and not taken from the product code, so a
 * step's expectation stays independent of what it checks. The golden seed is
 * relative to today, so an upcoming event can fall into the next year.
 */
export function expectedEventPageDate(
  instant: Date,
  zone: string,
  now: Date = new Date(),
): string {
  const yearOf = (value: Date) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
    }).format(value);
  const dayAndMonth = new Intl.DateTimeFormat("ru-RU", {
    timeZone: zone,
    day: "numeric",
    month: "long",
  }).format(instant);
  return yearOf(instant) === yearOf(now)
    ? dayAndMonth
    : `${dayAndMonth} ${yearOf(instant)}`;
}
