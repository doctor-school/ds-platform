import { taxonomyErrorKey } from "@/lib/taxonomy-errors";
import type { TaxonomyHttpError } from "@/providers/data-provider";

/**
 * 030 EARS-4 — where a refused add / edit of a project's organisation is shown.
 *
 * The approved `project-organisations` states put every refusal the operator
 * can fix ON its field: a role the organisation does not hold on «Роль», a
 * note over 160 characters on «Заметка», an organisation retired meanwhile on
 * «Организация», a second «Инвестор проекта» on the investor checkbox. Only
 * what no field owns — a stale edit, a duplicate pair, a transport failure — is
 * a dialog-level sentence, and a stale edit says to reload instead of retrying.
 */
export type ProjectOrganisationField =
  "organisation" | "role" | "level" | "note" | "investor";

export type ProjectOrganisationRefusal =
  | { field: ProjectOrganisationField; key: string }
  | { field: null; key: string; stale: boolean };

export function projectOrganisationRefusal(
  error: unknown,
  context: {
    action: "create" | "edit";
    /** Whether the refused request asked for the primary («Инвестор проекта» / «Основной партнёр») mark. */
    askedInvestor: boolean;
    /** The catalogue namespace of the link kind (project or event partners). */
    namespace?: "projectPartners" | "eventPartners";
  },
): ProjectOrganisationRefusal {
  const ns = context.namespace ?? "projectPartners";
  const refusal = error as TaxonomyHttpError | undefined;
  switch (refusal?.errorCode) {
    case "VALIDATION_FAILED": {
      const paths = (refusal.fieldErrors ?? []).map(
        (entry) => entry.path.split(".")[0],
      );
      if (paths.includes("roleId")) {
        return { field: "role", key: `${ns}.errors.roleNotHeld` };
      }
      if (paths.includes("partnershipLevelId")) {
        return { field: "level", key: `${ns}.errors.levelGone` };
      }
      if (paths.includes("note")) {
        return { field: "note", key: `${ns}.errors.noteTooLong` };
      }
      break;
    }
    case "RESOURCE_NOT_FOUND":
      // On a create the one endpoint the operator chose is the organisation; an
      // edit names no organisation, so there it is the link itself that is gone.
      if (context.action === "create") {
        return {
          field: "organisation",
          key: `${ns}.errors.organisationGone`,
        };
      }
      break;
    case "RELATIONSHIP_CONFLICT":
      // The same code answers «пара уже есть» and «инвестор уже назначен»; only
      // a request that asked for the mark can have met the second one.
      if (context.askedInvestor) {
        return {
          field: "investor",
          key: `${ns}.errors.investorTaken`,
        };
      }
      return {
        field: null,
        key: `${ns}.errors.duplicatePair`,
        stale: false,
      };
    case "PRECONDITION_FAILED":
    case "PRECONDITION_REQUIRED":
      return {
        field: null,
        key: `${ns}.errors.editStale`,
        stale: true,
      };
    default:
      break;
  }
  return {
    field: null,
    key: taxonomyErrorKey(
      error,
      context.action === "create"
        ? `${ns}.errors.linkFailed`
        : `${ns}.errors.editFailed`,
    ),
    stale: false,
  };
}
