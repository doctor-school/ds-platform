import {
  comparisonKey,
  emailKey,
  patronymicIn,
} from "../cleansing/value-rules.js";
import type { RegionalOrganisation } from "../cleansing/reference-level.js";
import type { PersonPlan } from "./people-plan.js";
import type { PersonGender, SocialLinks } from "./source-fields.js";
import { byCodeUnit, type SourceRecord } from "./source-records.js";

/**
 * #4490 — what to change in one account: a person's plan + the account as it
 * stands → the change set. Pure: the dry run counts the same sets the run
 * writes, and a set over its own result is empty. Only empty fields are filled,
 * and the import's own links, of a settlement, a workplace and an association
 * mark, are kept in step with the crosswalk (ADR-0016 design §2.20).
 */

/** The account as stored; what the import never writes (e-mail, phone, role, verification) is only read. */
export interface AccountState {
  readonly id: string;
  readonly email: string | null;
  readonly displayName: string | null;
  readonly surname: string | null;
  readonly firstName: string | null;
  readonly patronymic: string | null;
  readonly birthDate: string | null;
  readonly gender: PersonGender | null;
  readonly settlementId: string | null;
  readonly settlementSourceText: string | null;
  /** The region of `settlementId`. */
  readonly settlementRegionId: string | null;
  readonly socialLinks: SocialLinks | null;
  /** Deactivated at the IdP or retired: nothing is written to it. */
  readonly closed: boolean;
  readonly contacts: readonly ContactRow[];
  /** Every `doctor_specialties` row, retired ones included. */
  readonly specialties: readonly SpecialtyRow[];
  /** Every `doctor_workplaces` row, retired ones and the doctor's own included. */
  readonly workplaces: readonly WorkplaceRow[];
  /** Every `memberships` row of an association member, revoked ones and the doctor's own included; no staff row. */
  readonly associations: readonly AssociationRow[];
  /** The `old_platform_people` row. */
  readonly moved: { readonly registeredAt: Date | null } | null;
}
export interface ContactRow {
  readonly kind: "email" | "phone";
  readonly value: string;
  readonly isPrimary: boolean;
}
export interface SpecialtyRow {
  readonly specialtyId: string;
  readonly role: "primary" | "additional";
}

/** A stored `doctor_workplaces` row, as far as the import looks at it. */
export interface WorkplaceRow {
  /** '' for a row of a set that is not written yet. */
  readonly id: string;
  readonly medOrganisationId: string | null;
  readonly sourceText: string | null;
  readonly source: "doctor" | "migration";
  readonly active: boolean;
}
/** A `doctor_workplaces` row to add. */
export interface NewWorkplace {
  readonly sourceText: string | null;
  readonly position: string | null;
  readonly medOrganisationId: string | null;
  readonly isPrimary: boolean;
}
/** A new link of a stored row; `null` clears it. */
export interface WorkplaceLink {
  readonly row: WorkplaceRow;
  readonly medOrganisationId: string | null;
}

/** A stored association-member row of `memberships`, as far as the import looks at it. */
export interface AssociationRow {
  /** '' for a row of a set that is not written yet. */
  readonly id: string;
  readonly organisationId: string | null;
  readonly sourceText: string | null;
  readonly source: "organisation" | "doctor" | "migration";
  /** Not revoked. */
  readonly active: boolean;
}
/** An association-member row to add. */
export interface NewAssociation {
  readonly sourceText: string;
  readonly organisationId: string | null;
}
/** A new link of a stored row; `null` clears it. */
export interface AssociationLink {
  readonly row: AssociationRow;
  readonly organisationId: string | null;
}

/** What DS knows beside the account itself: the same for every person of a run. */
export interface Known {
  /** By source record id. */
  readonly traces: ReadonlyMap<string, Trace>;
  /**
   * The medical organisation of a workplace title and the region it lies in, or
   * for a title the crosswalk leaves queued the one of each region
   * (`medOrganisationByRegion`); `null`: the crosswalk holds the title, but
   * rejected, or queued with none in any region.
   */
  readonly medOrganisations: ReadonlyMap<
    string,
    | { readonly id: string; readonly regionId: string | null }
    | { readonly byRegion: ReadonlyMap<string, RegionalOrganisation> }
    | null
  >;
  /**
   * The organisation of an association title; `null`: the crosswalk holds the
   * title, but does not apply it, or the organisation is retired.
   */
  readonly associations: ReadonlyMap<string, string | null>;
  /** The regions of the settlements the crosswalk links to. */
  readonly settlementRegions: ReadonlyMap<string, string>;
}

/** A `migration_crosswalk` row of a source record: the account it stands for now and the source date. */
export interface Trace {
  readonly userId: string;
  readonly modifiedAt: Date | null;
}

/** An account that does not exist yet, as `createPasswordlessAccount` makes it. */
export const newAccount = (id: string, email: string): AccountState => ({
  id,
  email,
  displayName: null,
  surname: null,
  firstName: null,
  patronymic: null,
  birthDate: null,
  gender: null,
  settlementId: null,
  settlementSourceText: null,
  settlementRegionId: null,
  socialLinks: null,
  closed: false,
  contacts: [],
  specialties: [],
  workplaces: [],
  associations: [],
  moved: null,
});

/** `users` columns by their Drizzle names. */
export interface ProfileChange {
  surname?: string;
  firstName?: string;
  patronymic?: string;
  birthDate?: string;
  gender?: PersonGender;
  /** `null` clears the link. */
  settlementId?: string | null;
  settlementSourceText?: string;
  socialLinks?: SocialLinks;
}

export interface ChangeSet {
  readonly profile: ProfileChange;
  /** `profile.settlementId` replaces a link the account holds. */
  readonly settlementRelinked: boolean;
  /** The held link stands beside the plan's text, of which the crosswalk knows nothing; it stays. */
  readonly settlementUnsupported: boolean;
  /** The region of the account's settlement after this set. */
  readonly settlementRegionId: string | null;
  readonly contacts: readonly ContactRow[];
  readonly specialties: readonly SpecialtyRow[];
  readonly workplaces: readonly NewWorkplace[];
  readonly workplaceLinks: readonly WorkplaceLink[];
  /** Workplaces, new and stored, whose organisation lies in another region than the doctor's settlement. */
  readonly workplaceLinksRefused: number;
  /** The list waits: the crosswalk does not hold one of its positions, or holds it as `queued`. */
  readonly workplacesHeld: boolean;
  readonly associations: readonly NewAssociation[];
  readonly associationLinks: readonly AssociationLink[];
  /** Marks, new and stored, with no link: another active membership of the person holds their organisation. */
  readonly associationLinksTaken: number;
  /** `old_platform_people`: a new row, or only its empty date. */
  readonly moved: "insert" | "date" | null;
  readonly tracesAdded: readonly SourceRecord[];
  /** Traced records the source changed later than the crosswalk knows. */
  readonly tracesUpdated: readonly SourceRecord[];
  /** The other accounts the person's records are traced to; never re-pointed. */
  readonly tracedElsewhere: readonly string[];
  /** The account holds another name: no name part is written. */
  readonly nameConflict: boolean;
}

const NOTHING: ChangeSet = {
  profile: {},
  settlementRelinked: false,
  settlementUnsupported: false,
  settlementRegionId: null,
  contacts: [],
  specialties: [],
  workplaces: [],
  workplaceLinks: [],
  workplaceLinksRefused: 0,
  workplacesHeld: false,
  associations: [],
  associationLinks: [],
  associationLinksTaken: 0,
  moved: null,
  tracesAdded: [],
  tracesUpdated: [],
  tracedElsewhere: [],
  nameConflict: false,
};

const same = (a: string, b: string) =>
  comparisonKey(a).value === comparisonKey(b).value;
const words = (v: string) =>
  comparisonKey(v)
    .value.split(/\s+/)
    .filter((w) => w !== "");
const filled = (v: string | null): v is string => v !== null && v !== "";

type Name = NonNullable<PersonPlan["name"]>;

/**
 * Does the display name hold this surname and given name, in either order? A
 * plan that knows only one of the two agrees only with a display name of that
 * one. Among the words left, a patronymic that differs is another person's; a
 * surname or a given name can itself look like a patronymic, so only those.
 */
function displayAgrees(display: string, name: Name): boolean {
  const left = words(display);
  for (const w of [...words(name.surname), ...words(name.given)]) {
    const i = left.indexOf(w);
    if (i < 0) return false;
    left.splice(i, 1);
  }
  if ((name.surname === "" || name.given === "") && left.length > 0)
    return false;
  const patronymic = patronymicIn(left.join(" "));
  return (
    patronymic === "" ||
    name.patronymic === "" ||
    same(patronymic, name.patronymic)
  );
}

function nameChange(
  name: Name | null,
  a: AccountState,
): { readonly change: ProfileChange; readonly conflict: boolean } {
  if (name === null) return { change: {}, conflict: false };
  const parts = [
    ["surname", a.surname, name.surname],
    ["firstName", a.firstName, name.given],
    ["patronymic", a.patronymic, name.patronymic],
  ] as const;
  const change: ProfileChange = {};
  for (const [column, held, value] of parts)
    if (!filled(held) && value !== "") change[column] = value;
  const differs =
    parts.some(
      ([, held, value]) => filled(held) && value !== "" && !same(held, value),
    ) ||
    (filled(a.displayName) && !displayAgrees(a.displayName, name));
  // A part the account holds and the old platform does not know is no agreement.
  const unproved = parts.some(
    ([, held, value]) => filled(held) && value === "",
  );
  const wanted = Object.keys(change).length > 0;
  if (differs || (unproved && wanted)) return { change: {}, conflict: true };
  return { change, conflict: false };
}

/**
 * The text and the link are one unit: the text marks the link the import made
 * from it, and whoever chooses a settlement later clears the text. So beside the
 * very text of the plan the link follows the crosswalk as it stands now: a
 * missing or a different one is set, and one whose crosswalk row is no longer
 * applied is cleared, the text kept. A text the crosswalk does not hold clears
 * nothing, and a link beside another text, or none, is not the import's and
 * stays.
 */
function settlementChange(p: PersonPlan, a: AccountState): ProfileChange {
  if (p.settlement === null) return {};
  const { text, id, unapplied } = p.settlement;
  if (a.settlementSourceText === text)
    return id === a.settlementId || (id === null && !unapplied)
      ? {}
      : { settlementId: id };
  if (filled(a.settlementSourceText) || a.settlementId !== null) return {};
  return {
    settlementSourceText: text,
    ...(id === null ? {} : { settlementId: id }),
  };
}

/**
 * The workplaces are written once, as a whole list, to an account with no row
 * at all. So a list with a position the crosswalk does not hold waits for the
 * cleansing step: half of it would never be completed. The link of a row the
 * import wrote then follows the crosswalk as the settlement's does, found by the
 * row's own text. A doctor's row, a retired one and one with no text are never
 * touched.
 *
 * The doctor's region refuses a link to an organisation of another region; with
 * one of the two unknown nothing is refused. It also finds the link of a name
 * the crosswalk leaves queued: the one organisation of that name in the region
 * (#4860), a company only for a doctor of its own town; with no region known
 * there is none.
 */
function workplaceChange(
  p: PersonPlan,
  a: AccountState,
  medOrganisations: Known["medOrganisations"],
  doctorRegion: string | null,
  doctorSettlement: string | null,
): Pick<
  ChangeSet,
  "workplaces" | "workplaceLinks" | "workplaceLinksRefused" | "workplacesHeld"
> {
  let refused = 0;
  /** `undefined`: the crosswalk does not hold the text. */
  const linkOf = (text: string | null): string | null | undefined => {
    const found = text === null ? undefined : medOrganisations.get(text);
    if (found === undefined || found === null) return found;
    if ("byRegion" in found) {
      const local =
        doctorRegion === null ? undefined : found.byRegion.get(doctorRegion);
      return local === undefined ||
        (local.onlyIn !== null && local.onlyIn !== doctorSettlement)
        ? null
        : local.id;
    }
    if (
      doctorRegion !== null &&
      found.regionId !== null &&
      found.regionId !== doctorRegion
    ) {
      refused++;
      return null;
    }
    return found.id;
  };
  const workplaceLinks = a.workplaces.flatMap((row): WorkplaceLink[] => {
    if (row.source !== "migration" || !row.active) return [];
    const medOrganisationId = linkOf(row.sourceText);
    return medOrganisationId === undefined ||
      medOrganisationId === row.medOrganisationId
      ? []
      : [{ row, medOrganisationId }];
  });
  const missing = a.workplaces.length === 0;
  const workplacesHeld =
    missing && p.workplaces.some((w) => w.undecided === true);
  const first = p.workplaces.findIndex((w) => w.text !== null);
  const workplaces =
    !missing || workplacesHeld
      ? []
      : p.workplaces.map((w, i) => ({
          sourceText: w.text,
          position: w.position,
          medOrganisationId: linkOf(w.text) ?? null,
          isPrimary: i === first,
        }));
  return {
    workplaces,
    workplaceLinks,
    workplaceLinksRefused: refused,
    workplacesHeld,
  };
}

/**
 * The marks are written once, as a whole list, to an account with no
 * association-member row at all. The link of a row the import wrote then follows
 * the crosswalk by the row's own text. A doctor's or an organisation's row and a
 * revoked one are never touched.
 *
 * The database allows one active membership per person, organisation and role.
 * An organisation that a row outside the crosswalk's reach holds is taken; of
 * the marks the crosswalk gives one organisation, the one that holds it keeps
 * it, else the first gets it: by the order of a new list, by text among stored
 * rows. The others stand with their text alone and are counted.
 */
function associationChange(
  p: PersonPlan,
  a: AccountState,
  organisations: Known["associations"],
): Pick<
  ChangeSet,
  "associations" | "associationLinks" | "associationLinksTaken"
> {
  /** The organisations of the active rows that do not move. */
  const taken = new Set<string>();
  let associationLinksTaken = 0;
  /** The organisation a mark gets: the crosswalk's, unless it is taken. */
  const take = (to: string | null): string | null => {
    if (to === null) return null;
    if (taken.has(to)) {
      associationLinksTaken++;
      return null;
    }
    taken.add(to);
    return to;
  };

  if (a.associations.length === 0) {
    const associations = p.associations.map((sourceText) => ({
      sourceText,
      organisationId: take(organisations.get(sourceText) ?? null),
    }));
    return { associations, associationLinks: [], associationLinksTaken };
  }

  const following: { row: AssociationRow; text: string; to: string | null }[] =
    [];
  for (const row of a.associations) {
    if (!row.active) continue;
    const text = row.source === "migration" ? row.sourceText : null;
    const to = text === null ? undefined : organisations.get(text);
    if (text !== null && to !== undefined) following.push({ row, text, to });
    else if (row.organisationId !== null) taken.add(row.organisationId);
  }
  const holds = (f: (typeof following)[number]) =>
    f.to !== null && f.row.organisationId === f.to ? 0 : 1;
  following.sort(
    (x, y) =>
      holds(x) - holds(y) ||
      byCodeUnit(x.text, y.text) ||
      byCodeUnit(x.row.id, y.row.id),
  );
  const associationLinks = following.flatMap(({ row, to }) => {
    const organisationId = take(to);
    return organisationId === row.organisationId
      ? []
      : [{ row, organisationId }];
  });
  return { associations: [], associationLinks, associationLinksTaken };
}

export function changesOf(
  p: PersonPlan,
  a: AccountState,
  { traces, medOrganisations, associations, settlementRegions }: Known,
  /** The account was made by this very call: its display name is the plan's own. */
  fresh = false,
): ChangeSet {
  if (a.closed) return NOTHING;
  const name = nameChange(p.name, fresh ? { ...a, displayName: null } : a);
  const profile: ProfileChange = { ...name.change, ...settlementChange(p, a) };
  if (a.birthDate === null && p.birthDate !== null)
    profile.birthDate = p.birthDate;
  if (a.gender === null && p.gender !== null) profile.gender = p.gender;
  const social = { ...p.social, ...a.socialLinks };
  if (Object.keys(social).length > Object.keys(a.socialLinks ?? {}).length)
    profile.socialLinks = social;

  const own = a.email === null ? "" : emailKey(a.email);
  const planned: ContactRow[] = [...p.contacts];
  // An account the IdP found under another main address keeps its own.
  if (
    p.email !== null &&
    !planned.some((c) => c.kind === "email" && c.value === emailKey(p.email!))
  )
    planned.unshift({
      kind: "email",
      value: emailKey(p.email),
      isPrimary: false,
    });
  const hasPrimaryPhone = a.contacts.some(
    (c) => c.kind === "phone" && c.isPrimary,
  );
  const contacts = planned
    .filter(
      (c) =>
        !(c.kind === "email" && c.value === own) &&
        !a.contacts.some((h) => h.kind === c.kind && h.value === c.value),
    )
    .map((c) => ({
      kind: c.kind,
      value: c.value,
      isPrimary: c.isPrimary && !hasPrimaryPhone,
    }));

  const hadPrimary = a.specialties.some((s) => s.role === "primary");
  const specialties = p.specialtyIds.flatMap(
    (specialtyId, i): SpecialtyRow[] =>
      a.specialties.some((s) => s.specialtyId === specialtyId)
        ? []
        : [
            {
              specialtyId,
              role: i === 0 && !hadPrimary ? "primary" : "additional",
            },
          ],
  );

  const settlementRegionId =
    profile.settlementId === undefined
      ? a.settlementRegionId
      : (settlementRegions.get(profile.settlementId ?? "") ?? null);

  const tracesAdded: SourceRecord[] = [];
  const tracesUpdated: SourceRecord[] = [];
  const tracedElsewhere: string[] = [];
  for (const r of p.records) {
    const t = traces.get(r.id);
    if (t === undefined) tracesAdded.push(r);
    else if (t.userId !== a.id) tracedElsewhere.push(t.userId);
    else if (
      r.modifiedAt !== null &&
      r.modifiedAt.getTime() > (t.modifiedAt?.getTime() ?? -Infinity)
    )
      tracesUpdated.push(r);
  }
  return {
    profile,
    settlementRelinked:
      typeof profile.settlementId === "string" && a.settlementId !== null,
    settlementUnsupported:
      p.settlement !== null &&
      p.settlement.id === null &&
      !p.settlement.unapplied &&
      a.settlementId !== null &&
      a.settlementSourceText === p.settlement.text,
    settlementRegionId,
    contacts,
    specialties,
    ...workplaceChange(
      p,
      a,
      medOrganisations,
      settlementRegionId,
      profile.settlementId === undefined
        ? a.settlementId
        : profile.settlementId,
    ),
    ...associationChange(p, a, associations),
    moved:
      a.moved === null
        ? "insert"
        : a.moved.registeredAt === null && p.registeredAt !== null
          ? "date"
          : null,
    tracesAdded,
    tracesUpdated,
    tracedElsewhere,
    nameConflict: name.conflict,
  };
}

/** The account after the set: the next person of the same account is computed over it. */
export function applied(
  a: AccountState,
  p: PersonPlan,
  c: ChangeSet,
): AccountState {
  const links = new Map(c.workplaceLinks.map((l) => [l.row, l]));
  const marks = new Map(c.associationLinks.map((l) => [l.row, l]));
  return {
    ...a,
    ...c.profile,
    settlementRegionId: c.settlementRegionId,
    contacts: [...a.contacts, ...c.contacts],
    specialties: [...a.specialties, ...c.specialties],
    workplaces: [
      ...a.workplaces.map((row) => {
        const link = links.get(row);
        return link === undefined
          ? row
          : { ...row, medOrganisationId: link.medOrganisationId };
      }),
      ...c.workplaces.map(
        ({ sourceText, medOrganisationId }): WorkplaceRow => ({
          id: "",
          sourceText,
          medOrganisationId,
          source: "migration",
          active: true,
        }),
      ),
    ],
    associations: [
      ...a.associations.map((row) => {
        const link = marks.get(row);
        return link === undefined
          ? row
          : { ...row, organisationId: link.organisationId };
      }),
      ...c.associations.map((mark): AssociationRow => ({
        ...mark,
        id: "",
        source: "migration",
        active: true,
      })),
    ],
    moved: c.moved === null ? a.moved : { registeredAt: p.registeredAt },
  };
}

// ── counts ────────────────────────────────────────────────────────────────────

/** Everything the import writes to an account, one count per kind. */
export const WRITE_KINDS = [
  "surname",
  "firstName",
  "patronymic",
  "birthDate",
  "gender",
  "settlementText",
  "settlementLink",
  "settlementRelinked",
  "settlementUnlinked",
  "socialLinks",
  "contactEmail",
  "contactPhone",
  "specialtyPrimary",
  "specialtyAdditional",
  "workplaceAdded",
  "workplaceAddedLinked",
  "workplaceLink",
  "workplaceRelinked",
  "workplaceUnlinked",
  "workplacePosition",
  "workplacePositionOnly",
  "membershipAdded",
  "membershipAddedLinked",
  "membershipLink",
  "membershipRelinked",
  "membershipUnlinked",
  "oldPlatformPerson",
  "oldRegisteredAt",
  "crosswalkAdded",
  "crosswalkUpdated",
] as const;
export type WriteKind = (typeof WRITE_KINDS)[number];
export type WriteCounts = Record<WriteKind, number>;

export const noWrites = (): WriteCounts =>
  Object.fromEntries(WRITE_KINDS.map((k) => [k, 0])) as WriteCounts;

export function writesOf(c: ChangeSet): WriteCounts {
  const has = (v: unknown) => (v === undefined ? 0 : 1);
  const contacts = (kind: ContactRow["kind"]) =>
    c.contacts.filter((x) => x.kind === kind).length;
  const specialties = (role: SpecialtyRow["role"]) =>
    c.specialties.filter((x) => x.role === role).length;
  const workplaces = (pick: (w: NewWorkplace) => boolean) =>
    c.workplaces.filter(pick).length;
  const links = (pick: (l: WorkplaceLink) => boolean) =>
    c.workplaceLinks.filter(pick).length;
  const marks = (pick: (l: AssociationLink) => boolean) =>
    c.associationLinks.filter(pick).length;
  return {
    surname: has(c.profile.surname),
    firstName: has(c.profile.firstName),
    patronymic: has(c.profile.patronymic),
    birthDate: has(c.profile.birthDate),
    gender: has(c.profile.gender),
    settlementText: has(c.profile.settlementSourceText),
    settlementLink:
      c.settlementRelinked || c.profile.settlementId === null
        ? 0
        : has(c.profile.settlementId),
    settlementRelinked: c.settlementRelinked ? 1 : 0,
    settlementUnlinked: c.profile.settlementId === null ? 1 : 0,
    socialLinks: has(c.profile.socialLinks),
    contactEmail: contacts("email"),
    contactPhone: contacts("phone"),
    specialtyPrimary: specialties("primary"),
    specialtyAdditional: specialties("additional"),
    workplaceAdded: c.workplaces.length,
    workplaceAddedLinked: workplaces((w) => w.medOrganisationId !== null),
    workplaceLink: links((l) => l.row.medOrganisationId === null),
    workplaceRelinked: links(
      (l) => l.row.medOrganisationId !== null && l.medOrganisationId !== null,
    ),
    workplaceUnlinked: links((l) => l.medOrganisationId === null),
    workplacePosition: workplaces(
      (w) => w.position !== null && w.sourceText !== null,
    ),
    workplacePositionOnly: workplaces((w) => w.sourceText === null),
    membershipAdded: c.associations.length,
    membershipAddedLinked: c.associations.filter(
      (m) => m.organisationId !== null,
    ).length,
    membershipLink: marks((l) => l.row.organisationId === null),
    membershipRelinked: marks(
      (l) => l.row.organisationId !== null && l.organisationId !== null,
    ),
    membershipUnlinked: marks((l) => l.organisationId === null),
    oldPlatformPerson: c.moved === "insert" ? 1 : 0,
    oldRegisteredAt: c.moved === "date" ? 1 : 0,
    crosswalkAdded: c.tracesAdded.length,
    crosswalkUpdated: c.tracesUpdated.length,
  };
}

export function addWrites(total: WriteCounts, more: WriteCounts): void {
  for (const k of WRITE_KINDS) total[k] += more[k];
}

export const isEmpty = (c: ChangeSet) =>
  Object.values(writesOf(c)).every((n) => n === 0);
