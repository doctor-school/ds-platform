import {
  ORGANISATION_ROLE_IN_USE_PATH_PREFIX,
  OUTPUT_KIND_IN_USE_PATH_PREFIX,
} from "@ds/schemas";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/** The per-event entries of a refused narrowing (`allowedFormats.events.<id>`). */
const NARROW_EVENT_PATH = "allowedFormats.events.";
/** The total of blocking events of a refused narrowing. */
const NARROW_COUNT_PATH = "allowedFormats.eventCount";

export interface NarrowRefusal {
  /** How many events of the kind carry a removed format. */
  total: number;
  /** The few the API names (at most five), each linkable by id. */
  events: { id: string; title: string }[];
  /** Blocking events beyond the named ones. */
  more: number;
}

/**
 * The refused narrowing of an event kind (012 EARS-25), read off its field
 * errors: the API states the total under `allowedFormats.eventCount` and names
 * at most five events under `allowedFormats.events.<id>` (message = title), so
 * the page states the count, links the named few and says how many remain,
 * without parsing the English summary. `null` for any other failure.
 */
export function narrowRefusal(error: unknown): NarrowRefusal | null {
  const fieldErrors = (error as TaxonomyHttpError | undefined)?.fieldErrors;
  const countEntry = fieldErrors?.find((e) => e.path === NARROW_COUNT_PATH);
  const total = Number(countEntry?.message);
  if (!countEntry || !Number.isInteger(total) || total <= 0) return null;
  const events = (fieldErrors ?? [])
    .filter((e) => e.path.startsWith(NARROW_EVENT_PATH))
    .map((e) => ({
      id: e.path.slice(NARROW_EVENT_PATH.length),
      title: e.message,
    }));
  return { total, events, more: Math.max(0, total - events.length) };
}

/**
 * The form fields a `VALIDATION_FAILED` refusal addresses (032 EARS-1, EARS-3),
 * folded to the top-level field (`roleIds.0` → `roleIds`) and listed once each
 * in the server's order — so the form marks the field the operator must fix
 * instead of only a page-level sentence. Any other refusal addresses none.
 */
export function refusedFields(error: unknown): string[] {
  const refusal = error as TaxonomyHttpError | undefined;
  if (refusal?.errorCode !== "VALIDATION_FAILED") return [];
  const fields: string[] = [];
  for (const entry of refusal.fieldErrors ?? []) {
    const field = entry.path.split(".")[0];
    if (field && !fields.includes(field)) fields.push(field);
  }
  return fields;
}

/**
 * The items a refused publish requirement names, each once, in the server's
 * order — for a project (030 EARS-6) `title`, `description`, `results`,
 * `stageNote` and `curator`; for an expert (012 EARS-5) `familyName`,
 * `givenName` and `professionalRole` (the position or the regalia); for an
 * organisation (032 EARS-6) `roleIds` — so the publish panel links each one to the tab that fixes it. Any other refusal
 * names none.
 */
export function publishBlockers(error: unknown): string[] {
  const refusal = error as TaxonomyHttpError | undefined;
  if (refusal?.errorCode !== "PUBLISH_REQUIREMENTS_NOT_MET") return [];
  const items: string[] = [];
  for (const entry of refusal.fieldErrors ?? []) {
    const item = entry.path.split(".")[0];
    if (item && !items.includes(item)) items.push(item);
  }
  return items;
}

/**
 * The projects holding an output kind a retire was refused for (030 EARS-3,
 * `409 OUTPUT_KIND_IN_USE`): one field error per project, `path` =
 * `projects.<id>`, `message` = its title. Any other refusal names none.
 */
export function outputKindHolders(
  error: unknown,
): { id: string; title: string }[] {
  return namedHolders(
    error,
    "OUTPUT_KIND_IN_USE",
    OUTPUT_KIND_IN_USE_PATH_PREFIX,
  );
}

/**
 * The published projects an expert's retire was refused for (012 EARS-13,
 * `409 PUBLISHED_PROJECT_REQUIRES_CURATOR`): each needs another curator first.
 * Any other refusal names none.
 */
export function curatedProjects(
  error: unknown,
): { id: string; title: string }[] {
  return namedHolders(
    error,
    "PUBLISHED_PROJECT_REQUIRES_CURATOR",
    OUTPUT_KIND_IN_USE_PATH_PREFIX,
  );
}

/**
 * The draft and published organisations holding a role a retire was refused for
 * (032 EARS-4, `409 ORGANISATION_ROLE_IN_USE`). Any other refusal names none.
 */
export function organisationRoleHolders(
  error: unknown,
): { id: string; title: string }[] {
  return namedHolders(
    error,
    "ORGANISATION_ROLE_IN_USE",
    ORGANISATION_ROLE_IN_USE_PATH_PREFIX,
  );
}

/** The records a `code` refusal lists: `path` = `<prefix><id>`, `message` = the title. */
function namedHolders(
  error: unknown,
  code: string,
  prefix: string,
): { id: string; title: string }[] {
  const refusal = error as TaxonomyHttpError | undefined;
  if (refusal?.errorCode !== code) return [];
  return (refusal.fieldErrors ?? [])
    .filter((e) => e.path.startsWith(prefix))
    .map((e) => ({
      id: e.path.slice(prefix.length),
      title: e.message,
    }));
}

/**
 * 048 EARS-1 / EARS-4 — the fields a material refusal addresses. A write refused
 * by validation and a publish refused by its requirement set
 * (`409 PUBLISH_REQUIREMENTS_NOT_MET`) both name their fields, and the form shows
 * each reason at its field — so both codes are read here, unlike
 * {@link refusedFields}, whose surfaces show a publish refusal as one sentence.
 */
export function materialRefusedFields(error: unknown): string[] {
  const refusal = error as TaxonomyHttpError | undefined;
  if (refusal?.errorCode === "PUBLISH_REQUIREMENTS_NOT_MET") {
    return refusedFields({ ...refusal, errorCode: "VALIDATION_FAILED" });
  }
  return refusedFields(error);
}

export interface TaxonomyErrorContext {
  /** The command disambiguates a shared wire code without changing fallback truth. */
  action?: "restore-curator" | "restore-primary";
}

/**
 * Map an admin Problem Details failure onto the operator-facing RU catalogue key.
 * Keys off the stable `errorCode`, never the HTTP status or the server's English
 * `detail`: the code is the contract, and each code has one actionable sentence
 * the operator can act on.
 *
 * An unmapped code falls back to the caller's generic key — visible, not silent.
 *
 * The RESOURCE namespace is read off the caller's fallback key (`projects.…`,
 * `experts.…`, …) rather than passed separately: every taxonomy resource owns the
 * same §5.3 code set but says it in its own nouns («этот адрес занят другим
 * проектом» vs «…другим экспертом»), and deriving the prefix keeps one mapping
 * table for all four #1283–#1286 verticals with no call-site ceremony.
 */
export function taxonomyErrorKey(
  error: unknown,
  fallbackKey: string,
  context: TaxonomyErrorContext = {},
): string {
  const ns = fallbackKey.split(".")[0] ?? "projects";
  const code = (error as TaxonomyHttpError | undefined)?.errorCode;

  // ── 014 recordings codes (014-design §11) ────────────────────────────────
  // Scoped to the recordings namespace deliberately: the taxonomy surfaces can
  // never receive these codes, and pointing them at a `projects.errors.*` key
  // that does not exist would trade a wrong sentence for a crashed render.
  if (ns === "recordings") {
    switch (code) {
      case "RECORDING_KIND_OCCUPIED":
        return "recordings.errors.kindOccupied";
      case "EVENT_NOT_FINISHED":
        return "recordings.errors.eventNotFinished";
      case "INVALID_TRANSITION":
        return "recordings.errors.invalidTransition";
      case "RESOURCE_NOT_FOUND":
        return "recordings.errors.notFound";
      case "VALIDATION_FAILED":
        return "recordings.errors.validation";
      // Live authority revalidation (#1304) refused to answer: the mutation was
      // rejected before it touched the row, so the sentence must say "nothing
      // changed, retry" rather than send the operator looking for bad input.
      case "IDP_REVALIDATION_UNAVAILABLE":
        return "recordings.errors.authorityUnavailable";
      default:
        break;
    }
  }

  // ── 012 EARS-7 event↔expert link codes (012-design §5.3, #1289) ──────────
  // Scoped to the link namespace for the same reason the recordings block is:
  // three of these codes exist ONLY on the join surface, and the entity screens
  // can never receive them. `SPEAKER_POSITION_OCCUPIED` in particular is the one
  // refusal whose fix is a different NUMBER, not a different field — the generic
  // «проверьте поля» would send the operator hunting through the whole form.
  if (ns === "eventExperts") {
    switch (code) {
      case "SPEAKER_POSITION_OCCUPIED":
        return "eventExperts.errors.positionOccupied";
      case "RELATIONSHIP_CONFLICT":
        return "eventExperts.errors.relationshipConflict";
      case "CONTENT_REMOVED":
        return "eventExperts.errors.contentRemoved";
      case "INVALID_TRANSITION":
        return "eventExperts.errors.invalidTransition";
      case "RESOURCE_NOT_FOUND":
        return "eventExperts.errors.notFound";
      case "VALIDATION_FAILED":
        return "eventExperts.errors.validation";
      case "IDP_REVALIDATION_UNAVAILABLE":
        return "eventExperts.errors.authorityUnavailable";
      default:
        break;
    }
  }

  // ── 012 EARS-11 event↔direction link codes (#1293) ───────────────────────
  // A duplicate is actionable on this relation surface: the operator must
  // restore the existing row instead of retrying a create mutation.
  if (ns === "eventDirections") {
    switch (code) {
      case "RELATIONSHIP_CONFLICT":
        return "eventDirections.errors.duplicatePair";
      case "INVALID_TRANSITION":
        return "eventDirections.errors.invalidTransition";
      case "RESOURCE_NOT_FOUND":
        return "eventDirections.errors.notFound";
      case "LIFECYCLE_IMPACT_STALE":
        return "eventDirections.errors.impactStale";
      case "LIFECYCLE_IMPACT_REQUIRED":
        return "eventDirections.errors.impactRequired";
      default:
        break;
    }
  }

  // ── The §3.1 impact-gate codes (012-design §3.1/§5.3) ────────────────────
  // Scoped to the namespaces that actually HAVE the gate, for the same reason
  // the recordings block is scoped: a surface without a lifecycle-impact
  // preview can never receive these codes, and pointing its namespace at an
  // `impactStale` key that does not exist would trade a wrong sentence for a
  // crashed render.
  //
  // `directions` joins `eventProjects` here because the direction ENTITY is
  // itself impact-gated (012 EARS-13/14): retiring a direction withdraws every
  // specialty link and adjacency edge hanging off it, so the operator confirms
  // a set they were shown. `RELATIONSHIP_CONFLICT` stays event-project-only —
  // there is no logical pair to collide on the entity surface.
  //
  // `eventKinds` (012 EARS-25/28, #2509) is impact-gated the same way, and its
  // `RELATIONSHIP_CONFLICT` has exactly one meaning: a narrowing of the allowed
  // formats was refused because events of the kind still carry a removed one.
  // The sentence says so; the page lists the named events under it.
  //
  // `projects` (012 EARS-13/14 + 030 EARS-7, #4656) is gated like `directions`:
  // retiring a project withdraws its event, expert and organisation links from
  // the public surface, so the operator confirms the set the preview listed.
  //
  // `experts` (012 EARS-13/14, #1295/#1296) is gated the same way, and only its
  // retire answers `PUBLISHED_PROJECT_REQUIRES_CURATOR`: the page lists the
  // projects under the sentence (`curatedProjects`).
  //
  // `organisations` (032 EARS-7/EARS-8, #3493): a retire takes the name off
  // every public page the preview listed.
  if (
    ns === "eventProjects" ||
    ns === "directions" ||
    ns === "eventKinds" ||
    ns === "projects" ||
    ns === "experts" ||
    ns === "organisations"
  ) {
    switch (code) {
      case "PUBLISHED_PROJECT_REQUIRES_CURATOR":
        if (ns === "experts") return "experts.errors.soleCurator";
        break;
      case "RELATIONSHIP_CONFLICT":
        if (ns === "eventProjects") return "eventProjects.errors.duplicatePair";
        if (ns === "eventKinds") return "eventKinds.errors.narrowRefused";
        break;
      case "INVALID_TRANSITION":
        return `${ns}.errors.invalidTransition`;
      // The one undifferentiated refusal of §3.1: the preview the operator
      // read no longer describes what would happen. The dialog RELOADS the
      // preview on this code — it never retries the confirmation.
      case "LIFECYCLE_IMPACT_STALE":
        return `${ns}.errors.impactStale`;
      case "LIFECYCLE_IMPACT_REQUIRED":
        return `${ns}.errors.impactRequired`;
      case "RESOURCE_NOT_FOUND":
        return `${ns}.errors.notFound`;
      default:
        break;
    }
  }

  // ── 012 EARS-9 project↔expert link codes (012-design §5.3, #1291) ────────
  // `PUBLISHED_PROJECT_REQUIRES_CURATOR` is the refusal this surface exists to
  // explain: the operator did not type anything wrong, they tried to leave a
  // published project without a curator, and the fix is the REPLACE action, not
  // a corrected field. The generic sentence would hide the only way forward.
  if (ns === "projectExperts") {
    switch (code) {
      case "PUBLISHED_PROJECT_REQUIRES_CURATOR":
        return "projectExperts.errors.curatorRequired";
      case "RELATIONSHIP_CONFLICT":
        // A curator RESTORE can race after the occupancy read said "free".
        // The caller marks that action explicitly; in that
        // context the same wire code means the seat was claimed meanwhile, not
        // that the retained pair is a duplicate.
        if (context.action === "restore-curator") {
          return "projectExperts.fields.reverseSeatTakenHint";
        }
        return "projectExperts.errors.relationshipConflict";
      case "CONTENT_REMOVED":
        return "projectExperts.errors.contentRemoved";
      case "INVALID_TRANSITION":
        return "projectExperts.errors.invalidTransition";
      case "RESOURCE_NOT_FOUND":
        return "projectExperts.errors.notFound";
      case "VALIDATION_FAILED":
        return "projectExperts.errors.validation";
      case "IDP_REVALIDATION_UNAVAILABLE":
        return "projectExperts.errors.authorityUnavailable";
      default:
        break;
    }
  }

  // ── 012 EARS-10 project↔partner link codes (012-design §5.3, #1292) ──────
  // The event↔partner links (ADR-0016 design §2.17, #4609) answer the same
  // code set from the same editor, each in its own nouns.
  // `RELATIONSHIP_CONFLICT` is ambiguous here in a way it is not on the other
  // joins: it answers BOTH «эта пара уже есть» and «основной партнёр уже
  // назначен». Which one it is depends on WHICH ACTION was sent, not on the
  // payload, so primary-flag mutations and primary restores carry explicit
  // action context; the unqualified mapping keeps the duplicate-pair reading.
  if (ns === "projectPartners" || ns === "eventPartners") {
    switch (code) {
      case "RELATIONSHIP_CONFLICT":
        // As above, but for a retired row that keeps `isPrimary=true`: a raced
        // restore lost the unique primary flag. Plain link actions still use
        // duplicatePair; only the action context changes this reading.
        if (context.action === "restore-primary") {
          return `${ns}.errors.primaryTaken`;
        }
        return `${ns}.errors.duplicatePair`;
      case "INVALID_TRANSITION":
        return `${ns}.errors.invalidTransition`;
      // The link's retire/restore is §3.1 impact-gated (030 EARS-4, #4656): a
      // stale preview makes the dialog re-read it, never retry the confirm.
      case "LIFECYCLE_IMPACT_STALE":
        return `${ns}.errors.impactStale`;
      case "LIFECYCLE_IMPACT_REQUIRED":
        return `${ns}.errors.impactRequired`;
      case "RESOURCE_NOT_FOUND":
        return `${ns}.errors.notFound`;
      case "VALIDATION_FAILED":
        return `${ns}.errors.validation`;
      case "IDP_REVALIDATION_UNAVAILABLE":
        return `${ns}.errors.authorityUnavailable`;
      default:
        break;
    }
  }

  // ── #1483 direction-relation codes (ADR-0016 §5) ─────────────────────────
  // Both relations answer the SAME code set, so one block serves both
  // namespaces — each still says it in its own nouns («такая связь» vs «такая
  // смежность»), which is the whole reason the namespace is derived rather than
  // shared. Scoped like the blocks above: `RELATIONSHIP_CONFLICT` reaches only a
  // relation surface, and pointing an entity namespace at a `duplicate` key that
  // does not exist would trade a wrong sentence for a crashed render.
  if (ns === "directionSpecialties" || ns === "directionAdjacency") {
    switch (code) {
      case "RELATIONSHIP_CONFLICT":
        return `${ns}.errors.duplicate`;
      case "INVALID_TRANSITION":
        return `${ns}.errors.invalidTransition`;
      case "RESOURCE_NOT_FOUND":
        return `${ns}.errors.notFound`;
      case "VALIDATION_FAILED":
        return `${ns}.errors.validation`;
      default:
        break;
    }
  }

  // ── 030 EARS-3 output-kind book ──────────────────────────────────────────
  // `OUTPUT_KIND_IN_USE` exists only on this surface: the retire was refused
  // because draft or published projects still hold the kind, and the page
  // lists them under the sentence (`outputKindHolders`).
  if (ns === "projectOutputKinds") {
    switch (code) {
      case "OUTPUT_KIND_IN_USE":
        return "projectOutputKinds.errors.inUse";
      case "INVALID_TRANSITION":
        return "projectOutputKinds.errors.invalidTransition";
      case "RESOURCE_NOT_FOUND":
        return "projectOutputKinds.errors.notFound";
      default:
        break;
    }
  }

  // ── 032 EARS-4 organisation-role book ────────────────────────────────────
  // The twin of the output-kind book: the page lists the organisations that
  // hold the role under the sentence (`organisationRoleHolders`).
  if (ns === "organisationRoles") {
    switch (code) {
      case "ORGANISATION_ROLE_IN_USE":
        return "organisationRoles.errors.inUse";
      case "INVALID_TRANSITION":
        return "organisationRoles.errors.invalidTransition";
      case "RESOURCE_NOT_FOUND":
        return "organisationRoles.errors.notFound";
      default:
        break;
    }
  }

  // ── 012 EARS-5 publish refusals on the entity surfaces (#1287) ───────────
  // Scoped like every block above: these codes reach an ENTITY screen only
  // through its publish command, and two of them are the refusals whose fix
  // is somewhere OTHER than the form the operator is looking at — which is
  // exactly why the generic «проверьте поля» would be a wrong sentence:
  //
  // - `SPEAKER_POSITION_OCCUPIED` — publishing this expert would make an event
  //   link visible on a slot a legacy speaker row still holds. The fix is a
  //   different NUMBER on the event, not a corrected expert field.
  // - `CONTENT_REMOVED` — an editorially removed expert is never publishable
  //   and never restorable.
  //
  // `PUBLISH_REQUIREMENTS_NOT_MET` keeps the shared tail mapping: the field-set
  // sentence is already per-kind there: an organisation's one requirement is an
  // active role (032 EARS-6, path `roleIds`). A
  // project's missing curator is one of its items since 030 EARS-6 (path
  // `curator`), so the publish panel lists it with the other missing items and
  // links it to «Эксперты» (`publishBlockers`).
  if (
    ns === "projects" ||
    ns === "experts" ||
    ns === "organisations" ||
    ns === "materials"
  ) {
    switch (code) {
      case "SPEAKER_POSITION_OCCUPIED":
        return "experts.errors.positionOccupied";
      case "CONTENT_REMOVED":
        return "experts.errors.contentRemoved";
      case "INVALID_TRANSITION":
        return `${ns}.errors.invalidTransition`;
      default:
        break;
    }
  }

  switch (code) {
    case "USER_EXPERT_CONFLICT":
      return `${ns}.errors.userConflict`;
    case "SLUG_CONFLICT":
      return `${ns}.errors.slugConflict`;
    case "SLUG_IMMUTABLE":
      return `${ns}.errors.slugImmutable`;
    case "PRECONDITION_FAILED":
    case "PRECONDITION_REQUIRED":
      return `${ns}.errors.stale`;
    case "PUBLISH_REQUIREMENTS_NOT_MET":
      return `${ns}.errors.publishRequirements`;
    case "MEDIA_INVALID":
      return `${ns}.errors.mediaInvalid`;
    case "MEDIA_INPUT_CONFLICT":
      return `${ns}.errors.mediaConflict`;
    case "MEDIA_STORAGE_UNAVAILABLE":
      return `${ns}.errors.storageUnavailable`;
    // The pair an operator meets after a double-submit: the provider sends a
    // fresh Idempotency-Key per call, so a REUSED key means the same key came
    // back with different input (a resubmitted, edited form), and
    // IN_PROGRESS means the first submit is still running. Both need their own
    // sentence — the generic "проверьте поля" would send the operator hunting
    // for a field problem that does not exist.
    case "IDEMPOTENCY_KEY_REUSED":
      return `${ns}.errors.keyReused`;
    case "IDEMPOTENCY_REQUEST_IN_PROGRESS":
      return `${ns}.errors.requestInProgress`;
    default:
      return fallbackKey;
  }
}
