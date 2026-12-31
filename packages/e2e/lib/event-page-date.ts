/**
 * The date the event page must print — «16 июля 2027», the year always stated
 * (020 EARS-2, #5214), in the zone the date is shown in. Worked out here and not
 * taken from the product code, so a step's expectation stays independent of what
 * it checks.
 */
export function expectedEventPageDate(instant: Date, zone: string): string {
  const dayAndMonth = new Intl.DateTimeFormat("ru-RU", {
    timeZone: zone,
    day: "numeric",
    month: "long",
  }).format(instant);
  const year = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
  }).format(instant);
  return `${dayAndMonth} ${year}`;
}
