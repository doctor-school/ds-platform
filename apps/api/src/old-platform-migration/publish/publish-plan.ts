import { expertDisplayName } from "@ds/schemas";

import {
  publishRequirementBlockers,
  type ExpertPublishFields,
} from "../../taxonomy/expert-publication.js";
import { holdsActiveRole } from "../../taxonomy/organisation-publication.js";

interface Row {
  readonly id: string;
  readonly version: number;
  readonly status: "draft" | "published" | "retired";
  /** It has a first publication date. */
  readonly publishedBefore: boolean;
  /** The migration inserted it. */
  readonly made: boolean;
  /** Somebody else has changed its status. */
  readonly statusEdited: boolean;
}
export interface ExpertRow extends Row, ExpertPublishFields {
  readonly patronymic: string | null;
  /** The person asked to be taken off the site. */
  readonly contentRemoved: boolean;
}
export interface OrganisationRow extends Row {
  readonly roles: readonly { readonly status: "active" | "retired" }[];
}

export interface PublishState {
  /** All experts of DS. */
  readonly experts: readonly ExpertRow[];
  /** The experts old speakers became. */
  readonly carriedExperts: ReadonlySet<string>;
  /** The experts of the pairs of possible doubles nobody has decided yet. */
  readonly undecided: ReadonlySet<string>;
  readonly organisations: readonly OrganisationRow[];
  /** The organisations old partners became. */
  readonly carriedOrganisations: ReadonlySet<string>;
}

/** A draft an editor has to decide on, first reason first. */
export const EXPERT_LEFT = [
  "published-or-retired-before",
  "content-removed",
  "no-name",
  "no-role-or-regalia",
  "undecided-double",
  "same-name-published",
] as const;
export const ORGANISATION_LEFT = [
  "published-or-retired-before",
  "no-active-role",
] as const;

export const SETTLED = [
  "publish",
  "already-published",
  "retired",
  /** The import reused it; it did not make it. */
  "in-ds-before",
] as const;
type Settled = (typeof SETTLED)[number];
export type ExpertOutcome = Settled | (typeof EXPERT_LEFT)[number];
export type OrganisationOutcome = Settled | (typeof ORGANISATION_LEFT)[number];

export interface PublishPlan {
  readonly experts: ReadonlyMap<ExpertRow, ExpertOutcome>;
  readonly organisations: ReadonlyMap<OrganisationRow, OrganisationOutcome>;
}

const nameKey = (e: ExpertRow) =>
  expertDisplayName({
    familyName: e.familyName?.trim() ?? null,
    givenName: e.givenName?.trim() ?? null,
    patronymic: e.patronymic?.trim() ?? null,
  })?.toLowerCase();

/** What the lifecycle of a record says; undefined: a draft nobody else has moved. */
function settledOutcome(
  row: Row,
): Settled | "published-or-retired-before" | undefined {
  if (!row.made) return "in-ds-before";
  if (row.status === "published") return "already-published";
  if (row.status === "retired") return "retired";
  if (row.publishedBefore || row.statusEdited)
    return "published-or-retired-before";
  return undefined;
}

/** Pure: which of the records the import carried or made are published, and why the others are not. */
export function planPublish(state: PublishState): PublishPlan {
  const publishedNames = new Set(
    state.experts.filter((e) => e.status === "published").map(nameKey),
  );
  const expertOutcome = (e: ExpertRow): ExpertOutcome => {
    const settled = settledOutcome(e);
    if (settled !== undefined) return settled;
    if (e.contentRemoved) return "content-removed";
    const lacks = publishRequirementBlockers(e);
    if (lacks.length > 0)
      return lacks[0]!.path === "professionalRole"
        ? "no-role-or-regalia"
        : "no-name";
    if (state.undecided.has(e.id)) return "undecided-double";
    if (publishedNames.has(nameKey(e))) return "same-name-published";
    return "publish";
  };
  return {
    // A draft made for a person of a programme has no crosswalk row.
    experts: new Map(
      state.experts
        .filter((e) => e.made || state.carriedExperts.has(e.id))
        .map((e) => [e, expertOutcome(e)]),
    ),
    organisations: new Map(
      state.organisations
        .filter((o) => state.carriedOrganisations.has(o.id))
        .map((o) => [
          o,
          settledOutcome(o) ??
            (holdsActiveRole(o.roles) ? "publish" : "no-active-role"),
        ]),
    ),
  };
}

/** The records to publish, in the order of their ids: the order of the locks. */
export const toPublish = <R extends Row>(
  outcomes: ReadonlyMap<R, string>,
): R[] =>
  [...outcomes]
    .filter(([, outcome]) => outcome === "publish")
    .map(([row]) => row)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
