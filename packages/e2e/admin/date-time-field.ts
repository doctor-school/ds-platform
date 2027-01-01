import { expect, type Locator } from "@playwright/test";

/**
 * The date-time fields of the admin (007 EARS-26, EARS-27): «Начало», «Окончание» and
 * the start of a copy. They read `дд.мм.гггг чч:мм` in every browser language, while a
 * spec computes and compares `YYYY-MM-DDTHH:mm`; this is the one place that turns one
 * into the other.
 */
function shown(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/u.exec(value);
  if (!match) throw new Error(`not YYYY-MM-DDTHH:mm: ${value}`);
  const [, year, month, day, time] = match;
  return `${day}.${month}.${year} ${time}`;
}

/** Types `YYYY-MM-DDTHH:mm` into the field the way an operator reads it. */
export async function fillDateTime(
  field: Locator,
  value: string,
): Promise<void> {
  await field.fill(shown(value));
}

/** The field shows this `YYYY-MM-DDTHH:mm`. */
export async function expectDateTime(
  field: Locator,
  value: string,
): Promise<void> {
  await expect(field).toHaveValue(shown(value));
}

/** What the field shows, as `YYYY-MM-DDTHH:mm`. */
export async function readDateTime(field: Locator): Promise<string> {
  const text = await field.inputValue();
  const match = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}:\d{2})$/u.exec(text);
  if (!match) throw new Error(`the field holds no date and time: "${text}"`);
  const [, day, month, year, time] = match;
  return `${year}-${month}-${day}T${time}`;
}
