import { titleKey } from "../source-values.js";

/** One company the old platform holds under other titles than the one that stays. */
export interface JoinedCompany {
  /** Its name in the report, which never holds a title. */
  readonly key: string;
  /** The title of its organisation in DS. */
  readonly stays: string;
  /** The titles of its old partners; the report names one by its place, from 1. */
  readonly titles: readonly string[];
}

/**
 * #5331 — the closed list, written by hand (lead decision, 2027-01-01). Titles
 * are compared as everywhere in this import, without case; nothing is matched
 * by likeness.
 */
export const JOINED_COMPANIES: readonly JoinedCompany[] = [
  {
    key: "company-1",
    stays: "Верваг Фарма",
    titles: ["Верваг", "Верваг Фарма"],
  },
  {
    key: "company-2",
    stays: "Sun Pharma",
    titles: ["Sun Pharma", "Сан фарма"],
  },
  {
    key: "company-3",
    stays: "Stryker",
    titles: ["Stryker", "Stryker_материалы"],
  },
  // Production publishes it under the title that stays; no old partner has it.
  { key: "company-4", stays: "Нижфарм", titles: ["NIZHPHARM"] },
];

const byTitle = new Map(
  JOINED_COMPANIES.flatMap((c) =>
    [c.stays, ...c.titles].map((title) => [titleKey(title), c] as const),
  ),
);

/** The company of the list a title names, by its `titleKey`. */
export const joinedCompany = (key: string): JoinedCompany | undefined =>
  byTitle.get(key);

/** Old partners with one key are one organisation. */
export const organisationKey = (key: string): string => {
  const company = byTitle.get(key);
  return company === undefined ? key : titleKey(company.stays);
};

/** The title is the one that stays of a company of the list. */
export const isTitleThatStays = (key: string): boolean =>
  byTitle.has(key) && organisationKey(key) === key;

/** The rows of the titles that stay before all others; the order is kept otherwise. */
export const staysFirst = <R>(
  rows: readonly R[],
  titleKeyOf: (row: R) => string | undefined,
): R[] => {
  const stays = (r: R) => isTitleThatStays(titleKeyOf(r) ?? "");
  return [...rows.filter(stays), ...rows.filter((r) => !stays(r))];
};
