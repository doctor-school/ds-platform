import type { PublicProjectCatalog, PublicProjectScale } from "@ds/schemas";

/*
 * The count lines of the Academy (029 EARS-3 / EARS-5, 030 EARS-10) — pure
 * formatting over already-read values, apart from the server reads in
 * `academy-home-counts.ts`, so the client catalog imports no fetch code.
 */

/**
 * The number of public projects at the stage `running` — the option of the
 * facet «Стадия», which an answer of any length carries for the whole list; no
 * such option is no such project. `null` when the read failed.
 */
export function runningProjectCount(
  catalog: PublicProjectCatalog | null,
): number | null {
  if (catalog === null) return null;
  return (
    catalog.facets.stage.find(({ value }) => value === "running")?.count ?? 0
  );
}

type PluralForms = readonly [one: string, few: string, many: string];

/** The Russian plural form of `n`: one / few / many by its last two digits. */
export function pluralRu(n: number, [one, few, many]: PluralForms): string {
  const lastTwo = Math.abs(n) % 100;
  const last = lastTwo % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

const PROJECT_FORMS = ["проект", "проекта", "проектов"] as const;
const EXPERT_FORMS = ["эксперт", "эксперта", "экспертов"] as const;
const PARTNER_FORMS = ["партнёр", "партнёра", "партнёров"] as const;
const BROADCAST_FORMS = ["эфир", "эфира", "эфиров"] as const;

function counted(n: number | null): n is number {
  return n !== null && n > 0;
}

/**
 * 029 EARS-3 — «N <проект> в производстве · M <эксперт>»; a zero or failed
 * segment is left out with its separator, and no line (`null`) is left when
 * both segments drop.
 */
export function expertCountLine({
  running,
  experts,
}: {
  running: number | null;
  experts: number | null;
}): string | null {
  const segments: string[] = [];
  if (counted(running)) {
    segments.push(
      `${running} ${pluralRu(running, PROJECT_FORMS)} в производстве`,
    );
  }
  if (counted(experts)) {
    segments.push(`${experts} ${pluralRu(experts, EXPERT_FORMS)}`);
  }
  return segments.length > 0 ? segments.join(" · ") : null;
}

/**
 * 029 EARS-5 — «K <партнёр> · прозрачная модель»; «Прозрачная модель» alone
 * when the count is zero or its read failed.
 */
export function partnerCountLine(partners: number | null): string {
  if (!counted(partners)) return "Прозрачная модель";
  return `${partners} ${pluralRu(partners, PARTNER_FORMS)} · прозрачная модель`;
}

/**
 * 030 EARS-10 — the catalog's scale line: «N проектов · M партнёров» and,
 * only when `broadcasts` is above zero, «K эфиров с <год> года».
 */
export function projectScaleLine(scale: PublicProjectScale): {
  main: string;
  broadcasts: string | null;
} {
  const { projects, partners, broadcasts, firstBroadcastYear } = scale;
  return {
    main: `${projects} ${pluralRu(projects, PROJECT_FORMS)} · ${partners} ${pluralRu(partners, PARTNER_FORMS)}`,
    broadcasts:
      broadcasts > 0 && firstBroadcastYear !== null
        ? `${broadcasts} ${pluralRu(broadcasts, BROADCAST_FORMS)} с ${firstBroadcastYear} года`
        : null,
  };
}
