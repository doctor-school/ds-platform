/**
 * The zone label an event time must carry — 004 EARS-12 under «Amendment —
 * 2026-12-29»: the shown zone's difference from Moscow time at the start of the
 * event. Worked out here from the two wall clocks, not taken from the product
 * formatter, so a step's expectation stays independent of the code it checks.
 */
const MOSCOW = "Europe/Moscow";

/** The wall clock of `zone` at `instant`, read as if it were UTC, in minutes. */
function wallClockMinutes(instant: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)!.value);
  return (
    Date.UTC(
      read("year"),
      read("month") - 1,
      read("day"),
      read("hour"),
      read("minute"),
    ) / 60_000
  );
}

/** «МСК», «МСК+7», «МСК−1» (U+2212), «МСК+2:30». */
export function expectedZoneLabel(instant: Date, zone: string): string {
  const difference =
    wallClockMinutes(instant, zone) - wallClockMinutes(instant, MOSCOW);
  if (difference === 0) return "МСК";
  const size = Math.abs(difference);
  const minutes = size % 60;
  return [
    "МСК",
    difference > 0 ? "+" : "\u2212",
    Math.floor(size / 60),
    minutes === 0 ? "" : `:${String(minutes).padStart(2, "0")}`,
  ].join("");
}

/**
 * Matches `label` as a whole label: «МСК» opens every other label, so a plain
 * substring check would take «МСК+2» for Moscow time. A digit may follow: the
 * card's text runs the label straight into the date («МСК16 июля»).
 */
export function wholeZoneLabel(label: string): RegExp {
  return new RegExp(`${label.replace("+", String.raw`\+`)}(?![+\u2212:])`, "u");
}
