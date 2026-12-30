"use client";

import type { DataProvider, HttpError } from "@refinedev/core";
import type { components } from "@ds/api-client";
import { adminCsrfHeaders } from "@/lib/admin-auth";
import type { RosterFilterKey } from "@/lib/congress-roster";
import {
  ADMIN_LIST_PAGE_SIZE_MAX,
  EventAdminListSortKeySchema,
  LEARNING_STEP_MEDIA_PART,
  LIFECYCLE_IMPACT_TOKEN_HEADER,
} from "@ds/schemas";
import type {
  TaxonomyLifecycleTransition,
  AttachRecordingRequest,
  ConfigureStreamRequest,
  CreateEventExpertRequest,
  CreateEventRequest,
  LegacyBroadcastCreateBody,
  CreateExpertRequest,
  CreateMaterialRequest,
  CreateOrganisationRequest,
  CreateProjectRequestInput,
  EventAdminDetail,
  EventAdminListItem,
  EventLifecycleState,
  EventParticipationFormat,
  EventExpertAdminList,
  ExpertAdminDetail,
  ExpertAdminListItem,
  MaterialAdminDetail,
  MaterialAdminListItem,
  OrganisationAdminDetail,
  OrganisationAdminListItem,
  OrganisationSimilarQuery,
  ProjectAdminDetail,
  ProjectAdminListItem,
  ProjectOrder,
  ReplaceProjectOrderRequest,
  CreateDirectionRequest,
  RecordingCommand,
  RelationshipStatus,
  TaxonomyStatus,
  DirectionAdminDetail,
  DirectionAdminListItem,
  UpdateEventExpertRequest,
  UpdateEventRequest,
  UpdateExpertRequest,
  UpdateMaterialRequest,
  UpdateOrganisationRequest,
  UpdateProjectRequest,
  UpdateRecordingRequest,
  UpdateDirectionRequest,
  CreateEventKindRequest,
  EventKindAdminDetail,
  EventKindAdminListItem,
  UpdateEventKindRequest,
  CongressRosterSortDir,
  CongressRosterSortKey,
  LearningReviewState,
} from "@ds/schemas";

/**
 * Custom Refine REST data provider over the NestJS admin surface (ADR-0004 §5
 * — Refine + custom REST data provider). Every call hits the RELATIVE `/v1/admin/*`
 * path with `credentials: "include"`, so it rides the admin's own origin and the
 * `__Host-ds_admin_session` cookie the 011 admin tier issued (proxied to the api
 * by `next.config.ts` `rewrites()`). No absolute api URL, no token in JS.
 *
 * **Every state-changing call carries the EARS-10 CSRF double-submit header.**
 * Since 011 an admin route refuses a POST/PATCH/PUT/DELETE whose
 * `x-ds-admin-csrf` header does not match the readable `__Host-ds_admin_csrf`
 * cookie — `SameSite=Strict` already makes a cross-site write hard to reach, and
 * the double-submit is the defence-in-depth ADR-0004 design §3.2.1 asks for on
 * top of it. Reads owe no proof and send none.
 *
 * Two CRUD resources plus one command sub-resource. `recordings` (014) is
 * deliberately NOT a Refine CRUD resource — it hangs off an event, its writes are
 * named §3 commands, and its list body carries event facts a `getList` contract
 * would truncate; it rides `custom`, which also owns its EARS-17 protocol headers.
 *
 *   events   (007)  getList → GET /v1/admin/events; create/update multipart;
 *                   custom  → stream config + the named lifecycle transitions.
 *   legacy-broadcasts (014)  create → POST /v1/admin/legacy-broadcasts (JSON +
 *                   Idempotency-Key). Create-only: a pre-platform эфир has no list,
 *                   no update — once created it is an ordinary event resource.
 *
 *   projects (012)  getList → GET /v1/admin/projects?page&pageSize&q&status&includeRetired
 *                   getOne  → GET /v1/admin/projects/:id (captures the ETag)
 *                   create  → POST  (Idempotency-Key; JSON or multipart+cover)
 *                   update  → PATCH (Idempotency-Key + If-Match)
 *
 *   experts  (012)  the same four calls against /v1/admin/experts, with `photo`
 *                   as the file part instead of `cover` (#1284, EARS-2).
 *
 *   organisations (032)  the same four calls against /v1/admin/organisations, with
 *                   `logo` as the file part (012 #1286, 032 #3492 — the renamed partners);
 *                   the list adds the `roleId` facet.
 *
 *   materials (048)  the same four calls against /v1/admin/materials, with
 *                   `cover` as the file part (the body is the EARS-2 document
 *                   inside `payload`; the list adds the `kind` facet).
 *
 *   directions   (012)  the same four calls against /v1/admin/directions, with NO file
 *                   part at all — a direction is a title plus its address, so every
 *                   write is JSON (#1285, EARS-3).
 *
 * `deleteOne` throws for EVERY resource: 012 has no Delete route anywhere in the
 * taxonomy controller and 007's lifecycle is hide, never destroy. The provider
 * is the last place a stray Refine `useDelete()` could reach, so the refusal
 * lives here rather than relying on no page rendering the control.
 */
const ADMIN_BASE = "/v1/admin";

/**
 * Variables the create form hands the provider — the authored aggregate + an
 * optional PDF. `hideSignUpCount` (007 EARS-12) is optional on the wire: the
 * server defaults it to off, so a create that omits it is a valid request. The
 * same holds for `showPresenceCount` (007 EARS-13).
 */
export type CreateEventVars = Omit<
  CreateEventRequest,
  "hideSignUpCount" | "showPresenceCount"
> &
  Partial<Pick<CreateEventRequest, "hideSignUpCount" | "showPresenceCount">> & {
    programPdf?: File | null;
  };
/** Variables the legacy-эфир create form hands the provider — the 014 EARS-24 JSON body, no file part. */
export type CreateLegacyBroadcastVars = LegacyBroadcastCreateBody;
/** Variables the edit form hands the provider — a partial aggregate + an optional replacement PDF. */
export type UpdateEventVars = UpdateEventRequest & {
  programPdf?: File | null;
  /** The version the form was rendered from — the `If-Match` (007 EARS-25). */
  version: number;
};

/**
 * The 012 taxonomy resources this provider serves, and the multipart file part
 * each one's image rides in (012-design §5.1). The map is the single place a new
 * vertical (#1285/#1286) registers itself: every call below dispatches off it, so
 * a resource cannot be half-wired — listed here means list/detail/create/update
 * all work for it.
 */
const TAXONOMY_MEDIA_PART = {
  projects: "cover",
  experts: "photo",
  // An organisation's image is its LOGO, and the part name is kind-specific by design
  // (012-design §5.1): sending it as `cover`/`photo` is a 400, not a synonym.
  organisations: "logo",
  // A direction carries no image anywhere in the entity (012-design §2.2 / §5.1): it
  // is a title plus its permanent address. `null` registers the resource on this
  // map — so list/detail/create/update all dispatch for it — WITHOUT inventing a
  // file part the API has no route for; its writes are always JSON (#1285).
  directions: null,
  // 012 EARS-25 (#2509) — an event kind is a title plus its allowed formats, no
  // image; registered like a direction, so its writes are always JSON.
  "event-kinds": null,
  // 048 (#3512) — a material's image is its COVER (the 012 media slot); the
  // EARS-2 body stays inside the JSON `payload`.
  materials: "cover",
} as const;
type TaxonomyResource = keyof typeof TAXONOMY_MEDIA_PART;

function isTaxonomyResource(resource: string): resource is TaxonomyResource {
  return Object.hasOwn(TAXONOMY_MEDIA_PART, resource);
}

/** Project create variables: the authored fields plus an optional cover file. */
export type CreateProjectVars = CreateProjectRequestInput & {
  cover?: File | null;
};
/**
 * Project edit variables. `cover` sets/replaces; `mediaAction: "clear"` removes;
 * supplying both is refused by the API with `MEDIA_INPUT_CONFLICT`, so the form
 * must never offer both at once. `version` becomes the `If-Match` precondition.
 */
export type UpdateProjectVars = UpdateProjectRequest & {
  cover?: File | null;
  version: number;
};

/** Expert create variables: the authored fields plus an optional photo file (#1284). */
export type CreateExpertVars = CreateExpertRequest & { photo?: File | null };
/**
 * Expert edit variables. `photo` sets/replaces the stored photo; `mediaAction:
 * "clear"` removes it; supplying both is refused by the API with
 * `MEDIA_INPUT_CONFLICT`, so the form never offers both at once. `version`
 * becomes the `If-Match` precondition.
 */
export type UpdateExpertVars = UpdateExpertRequest & {
  photo?: File | null;
  version: number;
};

export type EligibleExpertUserList =
  components["schemas"]["EligibleExpertUserListDto"];
export type EligibleExpertUserOption = EligibleExpertUserList["data"][number];

/** Organisation create variables: the authored fields plus an optional logo file (032 EARS-1). */
export type CreateOrganisationVars = CreateOrganisationRequest & {
  logo?: File | null;
};
/**
 * Organisation edit variables. `logo` sets/replaces the stored logo; `mediaAction:
 * "clear"` removes it; supplying both is refused by the API with
 * `MEDIA_INPUT_CONFLICT`, so the form never offers both at once. `version`
 * becomes the `If-Match` precondition.
 */
export type UpdateOrganisationVars = UpdateOrganisationRequest & {
  logo?: File | null;
  version: number;
};

/** Direction create variables: the authored fields, and nothing else — no media part (#1285). */
export type CreateDirectionVars = CreateDirectionRequest;
/** Direction edit variables. `version` becomes the `If-Match` precondition. */
export type UpdateDirectionVars = UpdateDirectionRequest & { version: number };

/** Event-kind create variables: title + allowed formats, no media part (012 EARS-25). */
export type CreateEventKindVars = CreateEventKindRequest;
/** Event-kind edit variables. `version` becomes the `If-Match` precondition. */
export type UpdateEventKindVars = UpdateEventKindRequest & { version: number };

/** Material create variables (048 EARS-1): the authored fields plus an optional cover file. */
export type CreateMaterialVars = CreateMaterialRequest & {
  cover?: File | null;
};
/**
 * Material edit variables (048 EARS-1, EARS-5). `cover` sets/replaces the
 * stored cover; `mediaAction: "clear"` removes it — never both. `version`
 * becomes the `If-Match` precondition.
 */
export type UpdateMaterialVars = UpdateMaterialRequest & {
  cover?: File | null;
  version: number;
};

/** The taxonomy detail projections this provider can return. */
type TaxonomyDetail =
  | MaterialAdminDetail
  | ProjectAdminDetail
  | ExpertAdminDetail
  | OrganisationAdminDetail
  | DirectionAdminDetail
  | EventKindAdminDetail;
/** The taxonomy list rows this provider can return. */
type TaxonomyListItem =
  | MaterialAdminListItem
  | ProjectAdminListItem
  | ExpertAdminListItem
  | OrganisationAdminListItem
  | DirectionAdminListItem
  | EventKindAdminListItem;

/**
 * The file part of a taxonomy write, resolved off the resource map. A resource
 * registered with `null` (directions) has no file part at all, so no variable of the
 * write can ever be read as one.
 */
function taxonomyFile(
  resource: TaxonomyResource,
  files: { cover?: File | null; photo?: File | null; logo?: File | null },
): File | null | undefined {
  const part = TAXONOMY_MEDIA_PART[resource];
  return part ? files[part] : null;
}

/** RFC 7807 problem body of the 012 surface — the stable `errorCode` is the contract. */
export interface TaxonomyHttpError extends HttpError {
  errorCode?: string;
  traceId?: string;
  fieldErrors?: { path: string; message: string }[];
  /**
   * The named refusals of the 046 congress surfaces (`{ problems: [{ code }] }`,
   * a 409 / 422 body): carried verbatim, the caller parses them against its
   * own problem schema.
   */
  problems?: unknown[];
  /** The field refusals of the 007 event writes (a Zod-issue-shaped 400). */
  issues?: { path: (string | number)[]; params?: { reason?: string } }[];
  /** A 409 of the event routes: the state that refuses the write (007 EARS-25). */
  eventState?: string;
  /** 052 EARS-3 — with `another-poll-open`: the poll to close first. */
  openPoll?: unknown;
  /**
   * 047 EARS-8 — only on `401 STEP_UP_REQUIRED`: the admin path where the
   * operator re-elevates the current session (ADR-0001 §10). The step-up branch
   * of the calling screen (`lib/step-up.ts`) navigates there.
   */
  stepUpUrl?: string;
}

async function toHttpError(res: Response): Promise<TaxonomyHttpError> {
  let message = `Запрос завершился ошибкой (${res.status})`;
  let errorCode: string | undefined;
  let traceId: string | undefined;
  let fieldErrors: { path: string; message: string }[] | undefined;
  let problems: unknown[] | undefined;
  let issues: TaxonomyHttpError["issues"];
  let eventState: string | undefined;
  let openPoll: unknown;
  let stepUpUrl: string | undefined;
  try {
    const body = (await res.json()) as {
      message?: unknown;
      detail?: unknown;
      title?: unknown;
      errorCode?: unknown;
      code?: unknown;
      traceId?: unknown;
      errors?: unknown;
      problems?: unknown;
      issues?: unknown;
      state?: unknown;
      openPoll?: unknown;
      stepUpUrl?: unknown;
    };
    if (typeof body.message === "string") message = body.message;
    else if (typeof body.detail === "string") message = body.detail;
    else if (typeof body.title === "string") message = body.title;
    // The stable refusal code arrives under TWO names, because the API says it
    // two ways: the 012 taxonomy surface answers `errorCode`, the 007 events
    // surface answers `code` (the envelope deviation recorded at `DEBT.md:79`).
    // Reading only one of them silently collapses every refusal from the other
    // half into the caller's generic fallback sentence — which is exactly what
    // the #1593 stale-412 did on the live stand. `errorCode` wins when a body
    // carries both; this seam widens to the wire, it does not pick a winner for
    // the API.
    if (typeof body.errorCode === "string") errorCode = body.errorCode;
    else if (typeof body.code === "string") errorCode = body.code;
    if (typeof body.traceId === "string") traceId = body.traceId;
    if (Array.isArray(body.errors)) {
      fieldErrors = body.errors as { path: string; message: string }[];
    }
    if (Array.isArray(body.problems)) problems = body.problems;
    if (Array.isArray(body.issues)) {
      issues = body.issues as TaxonomyHttpError["issues"];
    }
    if (typeof body.state === "string") eventState = body.state;
    openPoll = body.openPoll;
    if (typeof body.stepUpUrl === "string") stepUpUrl = body.stepUpUrl;
  } catch {
    // Non-JSON / empty body — keep the generic message.
  }
  return {
    message,
    statusCode: res.status,
    ...(errorCode ? { errorCode } : {}),
    ...(traceId ? { traceId } : {}),
    ...(fieldErrors ? { fieldErrors } : {}),
    ...(problems ? { problems } : {}),
    ...(issues ? { issues } : {}),
    ...(eventState ? { eventState } : {}),
    ...(openPoll ? { openPoll } : {}),
    ...(stepUpUrl ? { stepUpUrl } : {}),
  };
}

/** One bounded server page for the EARS-19 User selector. */
export async function fetchEligibleExpertUsers({
  currentExpertId,
  q = "",
  page = 1,
  pageSize = 25,
}: {
  currentExpertId?: string;
  q?: string;
  page?: number;
  pageSize?: number;
} = {}): Promise<EligibleExpertUserList> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (q.trim()) params.set("q", q.trim());
  if (currentExpertId) params.set("currentExpertId", currentExpertId);
  const res = await fetch(
    `${ADMIN_BASE}/experts/eligible-users?${params.toString()}`,
    { credentials: "include", headers: { accept: "application/json" } },
  );
  if (!res.ok) throw await toHttpError(res);
  return (await res.json()) as EligibleExpertUserList;
}

/** The columns of an endpoint list row a selector reads; each resource has its own. */
export interface RelationshipEndpointOption {
  id: string;
  title?: string;
  name?: string | null;
  /** The endpoint's own publication status, on the resources that have one. */
  status?: string;
  /** An event's start and lifecycle state. */
  startsAt?: string;
  participationFormat?: EventParticipationFormat;
  venueTimeZone?: string | null;
  state?: EventLifecycleState;
}

/**
 * One bounded server page for a relationship endpoint selector (EARS-22/23). It
 * is the same relative, cookie-authenticated GET the Refine `custom` path makes —
 * a read owes no CSRF proof — expressed as a plain promise so the shared
 * `useServerCombobox` owns the paging/debounce state for every selector alike.
 */
export async function fetchRelationshipEndpointOptions({
  resource,
  q = "",
  page = 1,
  pageSize = 20,
}: {
  resource: "events" | "projects" | "experts" | "directions" | "organisations";
  q?: string;
  page?: number;
  pageSize?: number;
}): Promise<{
  data: RelationshipEndpointOption[];
  total: number;
  page: number;
}> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  if (q.trim()) params.set("q", q.trim());
  const res = await fetch(`${ADMIN_BASE}/${resource}?${params.toString()}`, {
    credentials: "include",
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw await toHttpError(res);
  const body = (await res.json()) as {
    data: RelationshipEndpointOption[];
    total: number;
    page?: number;
  };
  return { data: body.data, total: body.total, page: body.page ?? page };
}

/** How long the publish check waits for an answer before it counts as failed. */
const UNPUBLISHED_EXPERTS_TIMEOUT_MS = 10_000;

/**
 * 007 EARS-24 — how many ACTIVE expert links of the event point at an expert who
 * is not published, and so will not be shown on the site. A direct uncached read:
 * it is taken at the press of «Опубликовать», and a list another screen cached a
 * minute ago would name a wrong number. It walks every page, and it is bounded in
 * time, because a read that never answers must not hold the publish back.
 */
export async function countUnpublishedEventExperts(
  eventId: string,
): Promise<number> {
  const signal = AbortSignal.timeout(UNPUBLISHED_EXPERTS_TIMEOUT_MS);
  let unpublished = 0;
  let seen = 0;
  for (let page = 1; ; page += 1) {
    const res = await fetch(
      eventExpertsUrl.collection({
        eventId,
        page,
        pageSize: ADMIN_LIST_PAGE_SIZE_MAX,
      }),
      {
        credentials: "include",
        headers: { accept: "application/json" },
        cache: "no-store",
        signal,
      },
    );
    if (!res.ok) throw await toHttpError(res);
    const { data, total } = (await res.json()) as EventExpertAdminList;
    unpublished += data.filter(
      (row) => row.status === "active" && row.expertStatus !== "published",
    ).length;
    seen += data.length;
    if (data.length === 0 || seen >= total) return unpublished;
  }
}

/** Split the authoring variables into the JSON payload and the file part. */
function toAuthoringForm(
  vars: CreateEventVars | Omit<UpdateEventVars, "version">,
): FormData {
  const { programPdf, ...payload } = vars;
  const form = new FormData();
  form.append("payload", JSON.stringify(payload));
  if (programPdf) form.append("programPdf", programPdf);
  return form;
}

/**
 * A fresh canonical lowercase UUID per mutation (012-design §6). Generated per
 * CALL, not per form mount: a second submit is a second logical request, and
 * reusing the key would replay the first response instead of applying the edit.
 */
function idempotencyKey(): string {
  return crypto.randomUUID();
}

/**
 * The taxonomy write body. JSON is the canonical no-file shape; an image rides
 * `multipart/form-data` with exactly one `payload` part plus one file part named
 * for the resource — `cover` for a project, `photo` for an expert (012-design
 * §5.1). A multipart body with no file is refused with 415, so the shape is
 * chosen by whether a file exists — never "multipart always".
 */
function taxonomyBody(
  resource: TaxonomyResource,
  payload: Record<string, unknown>,
  file: File | null | undefined,
): { body: BodyInit; headers: Record<string, string> } {
  const part = TAXONOMY_MEDIA_PART[resource];
  if (file && part) {
    const form = new FormData();
    form.append("payload", JSON.stringify(payload));
    form.append(part, file);
    // No explicit content-type: the browser sets it WITH the boundary.
    return { body: form, headers: {} };
  }
  return {
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
  };
}

/** The admin list query of a taxonomy resource (012-design §5.1). */
function taxonomyListQuery(params: {
  pagination?: { currentPage?: number; pageSize?: number };
  filters?: readonly { field?: string; value?: unknown }[];
}): string {
  const query = new URLSearchParams();
  query.set("page", String(params.pagination?.currentPage ?? 1));
  query.set("pageSize", String(params.pagination?.pageSize ?? 20));
  for (const filter of params.filters ?? []) {
    const value = filter.value;
    if (filter.field === "q" && typeof value === "string" && value.length > 0) {
      query.set("q", value);
    }
    if (filter.field === "status" && typeof value === "string" && value) {
      query.set("status", value as TaxonomyStatus);
    }
    // 048 EARS-7 — the material kind facet; no other resource sends it.
    if (filter.field === "kind" && typeof value === "string" && value) {
      query.set("kind", value);
    }
    // 032 EARS-9 — the organisation role facet; no other resource sends it.
    if (filter.field === "roleId" && typeof value === "string" && value) {
      query.set("roleId", value);
    }
    if (filter.field === "includeRetired" && value === true) {
      query.set("includeRetired", "true");
    }
  }
  return query.toString();
}

/** The facets `GET /v1/admin/events` takes beside paging (007 EARS-14). */
const EVENT_LIST_FILTER_FIELDS = ["q", "state", "startsFrom", "startsTo"];

/**
 * The admin event list query (007 EARS-14). The route is strict (#1643), so
 * only its own facets are sent, a blank one left out; the first sorter on a
 * sortable column becomes `sort` + `dir`. A caller without a sorter — the
 * reverse-relation and staff-access pickers — sends none and keeps the route's
 * alphabetical title order.
 */
function eventListQuery(params: {
  pagination?: { currentPage?: number; pageSize?: number };
  filters?: readonly { field?: string; value?: unknown }[];
  sorters?: readonly { field: string; order: "asc" | "desc" }[];
}): string {
  const query = new URLSearchParams();
  query.set("page", String(params.pagination?.currentPage ?? 1));
  query.set("pageSize", String(params.pagination?.pageSize ?? 20));
  for (const filter of params.filters ?? []) {
    const value = filter.value;
    if (
      filter.field &&
      EVENT_LIST_FILTER_FIELDS.includes(filter.field) &&
      typeof value === "string" &&
      value.length > 0
    ) {
      query.set(filter.field, value);
    }
  }
  const sorter = params.sorters?.[0];
  const sortKey = EventAdminListSortKeySchema.safeParse(sorter?.field);
  if (sorter && sortKey.success) {
    query.set("sort", sortKey.data);
    query.set("dir", sorter.order);
  }
  return query.toString();
}

export const dataProvider: DataProvider = {
  getApiUrl: () => ADMIN_BASE,

  getList: async ({ resource, pagination, filters, sorters }) => {
    if (isTaxonomyResource(resource)) {
      const res = await fetch(
        `${ADMIN_BASE}/${resource}?${taxonomyListQuery({
          ...(pagination ? { pagination } : {}),
          ...(filters ? { filters } : {}),
        })}`,
        { credentials: "include", headers: { accept: "application/json" } },
      );
      if (!res.ok) throw await toHttpError(res);
      const body = (await res.json()) as {
        data: TaxonomyListItem[];
        total: number;
      };
      return { data: body.data as unknown as never[], total: body.total };
    }
    if (resource !== "events") throw new Error(`unknown resource: ${resource}`);
    const eventQuery = eventListQuery({
      ...(pagination ? { pagination } : {}),
      ...(filters ? { filters } : {}),
      ...(sorters ? { sorters } : {}),
    });
    const res = await fetch(`${ADMIN_BASE}/events?${eventQuery}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw await toHttpError(res);
    const body = (await res.json()) as {
      data: EventAdminListItem[];
      total: number;
    };
    return { data: body.data as unknown as never[], total: body.total };
  },

  getOne: async ({ resource, id }) => {
    if (isTaxonomyResource(resource)) {
      const res = await fetch(`${ADMIN_BASE}/${resource}/${id}`, {
        credentials: "include",
        headers: { accept: "application/json" },
      });
      if (!res.ok) throw await toHttpError(res);
      const data = (await res.json()) as TaxonomyDetail;
      return { data: data as unknown as never };
    }
    if (resource !== "events") throw new Error(`unknown resource: ${resource}`);
    const res = await fetch(`${ADMIN_BASE}/events/${id}`, {
      credentials: "include",
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw await toHttpError(res);
    const data = (await res.json()) as EventAdminDetail;
    return { data: data as unknown as never };
  },

  create: async ({ resource, variables }) => {
    if (isTaxonomyResource(resource)) {
      const { cover, photo, logo, ...payload } =
        variables as CreateProjectVars &
          CreateExpertVars &
          CreateOrganisationVars &
          CreateDirectionVars;
      const { body, headers } = taxonomyBody(
        resource,
        payload as Record<string, unknown>,
        taxonomyFile(resource, { cover, photo, logo }),
      );
      const res = await fetch(`${ADMIN_BASE}/${resource}`, {
        method: "POST",
        credentials: "include",
        headers: {
          ...headers,
          accept: "application/json",
          "idempotency-key": idempotencyKey(),
          ...adminCsrfHeaders(),
        },
        body,
      });
      if (!res.ok) throw await toHttpError(res);
      const data = (await res.json()) as TaxonomyDetail;
      return { data: data as unknown as never };
    }
    if (resource === "legacy-broadcasts") {
      // 014 EARS-24: a pre-platform эфир is authored in the ordinary create form
      // with «Это архивный эфир» checked. Its body is JSON (no PDF, no partner)
      // and the server — not the client — picks origin/state, so neither is sent.
      const res = await fetch(`${ADMIN_BASE}/legacy-broadcasts`, {
        method: "POST",
        credentials: "include",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "idempotency-key": idempotencyKey(),
          ...adminCsrfHeaders(),
        },
        body: JSON.stringify(variables as CreateLegacyBroadcastVars),
      });
      if (!res.ok) throw await toHttpError(res);
      const data = (await res.json()) as EventAdminDetail;
      return { data: data as unknown as never };
    }
    if (resource !== "events") throw new Error(`unknown resource: ${resource}`);
    const res = await fetch(`${ADMIN_BASE}/events`, {
      method: "POST",
      credentials: "include",
      headers: adminCsrfHeaders(),
      body: toAuthoringForm(variables as CreateEventVars),
    });
    if (!res.ok) throw await toHttpError(res);
    const data = (await res.json()) as EventAdminDetail;
    return { data: data as unknown as never };
  },

  update: async ({ resource, id, variables }) => {
    if (isTaxonomyResource(resource)) {
      const { cover, photo, logo, version, ...payload } =
        variables as UpdateProjectVars &
          UpdateExpertVars &
          UpdateOrganisationVars &
          UpdateDirectionVars;
      const { body, headers } = taxonomyBody(
        resource,
        payload as Record<string, unknown>,
        taxonomyFile(resource, { cover, photo, logo }),
      );
      const res = await fetch(`${ADMIN_BASE}/${resource}/${id}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          ...headers,
          accept: "application/json",
          "idempotency-key": idempotencyKey(),
          // The optimistic-concurrency precondition (012-design §6): the version
          // the form was rendered from. A stale one is a 412, never a lost edit.
          "if-match": `W/"${version}"`,
          ...adminCsrfHeaders(),
        },
        body,
      });
      if (!res.ok) throw await toHttpError(res);
      const data = (await res.json()) as TaxonomyDetail;
      return { data: data as unknown as never };
    }
    if (resource !== "events") throw new Error(`unknown resource: ${resource}`);
    const { version, ...fields } = variables as UpdateEventVars;
    const res = await fetch(`${ADMIN_BASE}/events/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "if-match": `W/"${version}"`, ...adminCsrfHeaders() },
      body: toAuthoringForm(fields),
    });
    if (!res.ok) throw await toHttpError(res);
    const data = (await res.json()) as EventAdminDetail;
    return { data: data as unknown as never };
  },

  deleteOne: async ({ resource }) => {
    // 012 exposes no DELETE route anywhere in the taxonomy controller, and 007's
    // lifecycle is hide, never destroy (012-design §5.1, EARS-14).
    throw new Error(`delete is not supported for ${resource}`);
  },

  /**
   * The non-CRUD commands: feature 007's stream-config write (EARS-3) and named
   * lifecycle transitions (EARS-4/5/6), and feature 014's whole recordings
   * sub-resource (`/v1/admin/events/:id/recordings*`, 014-design §10).
   *
   * Recordings are NOT a Refine CRUD resource on purpose. They are a sub-resource
   * of an event with named commands (`publish` / `unpublish` / `retire` /
   * `restore`) and a list response that carries event facts alongside the rows
   * (`eventState`, `recordingExpectedBy`) — a shape `getList` would truncate to
   * `{ data, total }`. So they ride this path, which returns the response body
   * whole.
   *
   * **The 014 EARS-17 protocol headers are OWNED HERE, not at the call site.**
   * Every mutating recordings request must carry a canonical `Idempotency-Key`,
   * and every non-create must carry `If-Match`. Generating the key in the
   * provider is what makes it correct: a fresh key per CALL is the point (a
   * second submit is a second logical request, and a key hoisted into a
   * component would replay the first response instead of applying the edit).
   * The caller supplies only the row `version` it rendered from, via
   * `meta.version`; a stale one comes back as 412, never as a lost edit.
   */
  custom: async ({ url, method, payload, meta }) => {
    const hasBody = payload !== undefined && method !== "get";
    const mutating = method !== "get";
    const { version, impactToken } =
      (meta as { version?: number; impactToken?: string } | undefined) ?? {};
    const res = await fetch(url, {
      method: (method ?? "post").toUpperCase(),
      credentials: "include",
      // A `get` through `custom` is a read and owes no CSRF proof; everything
      // else on this path is a state-changing admin command (EARS-10).
      headers: {
        ...(hasBody
          ? { "content-type": "application/json", accept: "application/json" }
          : { accept: "application/json" }),
        ...(mutating ? { "idempotency-key": idempotencyKey() } : {}),
        ...(mutating && typeof version === "number"
          ? { "if-match": `W/"${version}"` }
          : {}),
        // The §3.1 confirmation envelope. It is NOT generated here (unlike the
        // idempotency key): it is the signed answer to a preview the operator
        // has just READ, so only the dialog that showed the affected rows can
        // supply it. Absent → 428, stale → 412; both are refusals the caller
        // must render, never something this seam papers over.
        ...(mutating && typeof impactToken === "string"
          ? { [LIFECYCLE_IMPACT_TOKEN_HEADER]: impactToken }
          : {}),
        ...(method === "get" ? {} : adminCsrfHeaders()),
      },
      body: hasBody
        ? JSON.stringify(
            payload as
              | ConfigureStreamRequest
              | AttachRecordingRequest
              | UpdateRecordingRequest
              | CreateEventExpertRequest
              | UpdateEventExpertRequest
              | undefined,
          )
        : undefined,
    });
    if (!res.ok) throw await toHttpError(res);
    // 047 EARS-7: the revocation answers `204` — there is no body to read.
    if (res.status === 204) return { data: null as never };
    // 007 transitions answer with an `EventAdminDetail`; the 014 routes answer
    // with a `RecordingAdminList` (GET) or a `RecordingAdminDetail` (writes).
    // The caller types the body it asked for — this seam stays shape-agnostic.
    const data = (await res.json()) as unknown;
    return { data: data as never };
  },
};

/**
 * The recordings endpoints of 014-design §10, built in ONE place so a caller
 * never hand-concatenates a path (and never reaches a DELETE — none exists).
 */
export const recordingsUrl = {
  /**
   * The list route, with the 014 EARS-22 admin list query serialized here rather
   * than by the caller. The `custom` transport above is a plain `fetch` — it has
   * no filter/pagination translation of its own — so the query string is part of
   * the URL, and building it in the one place that owns these paths keeps the
   * panel from hand-concatenating a route.
   *
   * An empty or absent value is OMITTED, never sent as `""`: the list query is
   * `.strict()` on a closed vocabulary, and `status=` would be a 400 rather than
   * «no status filter».
   */
  collection: (
    eventId: string,
    query?: Partial<Record<string, string | number | boolean>>,
  ) => {
    const base = `${ADMIN_BASE}/events/${eventId}/recordings`;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === "") continue;
      params.set(key, String(value));
    }
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  },
  row: (eventId: string, recordingId: string) =>
    `${ADMIN_BASE}/events/${eventId}/recordings/${recordingId}`,
  command: (eventId: string, recordingId: string, command: RecordingCommand) =>
    `${ADMIN_BASE}/events/${eventId}/recordings/${recordingId}/${command}`,
};

/**
 * The 012 EARS-7 event↔expert link endpoints (012-design §5.1, #1289), built in
 * ONE place like the recordings paths so no caller hand-concatenates a route —
 * and so no caller can reach a DELETE, because the join controller exposes none.
 *
 * The links are NOT a Refine CRUD resource: they are always read filtered to one
 * parent event and written with named retire/restore commands, so they ride the
 * `custom` path (which owns the Idempotency-Key + If-Match protocol headers)
 * rather than `getList`/`update`.
 */
export const eventExpertsUrl = {
  collection: (query?: {
    eventId?: string;
    expertId?: string;
    includeRetired?: boolean;
    page?: number;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    if (query?.eventId) params.set("eventId", query.eventId);
    if (query?.expertId) params.set("expertId", query.expertId);
    if (query?.includeRetired) params.set("includeRetired", "true");
    if (query?.page) params.set("page", String(query.page));
    if (query?.pageSize) params.set("pageSize", String(query.pageSize));
    const qs = params.toString();
    return qs
      ? `${ADMIN_BASE}/event-experts?${qs}`
      : `${ADMIN_BASE}/event-experts`;
  },
  row: (linkId: string) => `${ADMIN_BASE}/event-experts/${linkId}`,
  command: (linkId: string, command: "retire" | "restore") =>
    `${ADMIN_BASE}/event-experts/${linkId}/${command}`,
};

/**
 * The `event_projects` relationship endpoints (012-design §5.1, EARS-6 / #1288).
 *
 * One flat collection filtered by EITHER endpoint — that is how the same route
 * serves «проекты этого эфира» on the event detail and «эфиры этого проекта» on
 * the project detail. There is no `PATCH` and no `DELETE` anywhere in the map: an
 * event↔project link is attribute-less, and its lifecycle is the two named
 * commands behind the §3.1 impact gate.
 */
export const eventProjectsUrl = {
  collection: () => `${ADMIN_BASE}/event-projects`,
  list: (query: {
    eventId?: string;
    projectId?: string;
    includeRetired?: boolean;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    if (query.eventId) params.set("eventId", query.eventId);
    if (query.projectId) params.set("projectId", query.projectId);
    if (query.includeRetired) params.set("includeRetired", "true");
    params.set("pageSize", String(query.pageSize ?? ADMIN_LIST_PAGE_SIZE_MAX));
    return `${ADMIN_BASE}/event-projects?${params.toString()}`;
  },
  row: (id: string) => `${ADMIN_BASE}/event-projects/${id}`,
  /** The §3.1 preview. Transition-specific: a token binds exactly one of them. */
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-projects/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-projects/${id}/${transition}`,
};

/**
 * The `event_directions` relationship endpoints (012-design §5.1, EARS-11 / #1293).
 *
 * Same flat-collection shape as `eventProjectsUrl`, filtered by EITHER endpoint,
 * so one route serves «направления этого эфира» on the event detail and «эфиры
 * этого направления» from the direction side. No `PATCH` and no `DELETE`: an
 * event↔direction link is
 * attribute-less, and its lifecycle is the two named commands behind the §3.1
 * impact gate.
 */
export const eventDirectionsUrl = {
  collection: () => `${ADMIN_BASE}/event-directions`,
  list: (query: {
    eventId?: string;
    directionId?: string;
    includeRetired?: boolean;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    if (query.eventId) params.set("eventId", query.eventId);
    if (query.directionId) params.set("directionId", query.directionId);
    if (query.includeRetired) params.set("includeRetired", "true");
    params.set("pageSize", String(query.pageSize ?? ADMIN_LIST_PAGE_SIZE_MAX));
    return `${ADMIN_BASE}/event-directions?${params.toString()}`;
  },
  row: (id: string) => `${ADMIN_BASE}/event-directions/${id}`,
  /** The §3.1 preview. Transition-specific: a token binds exactly one of them. */
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-directions/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-directions/${id}/${transition}`,
};

/**
 * The `project_experts` relationship endpoints (012-design §5.1, EARS-9 / #1291).
 *
 * One flat collection filtered by EITHER endpoint, exactly like `event-projects`:
 * the same route serves «эксперты этого проекта» on the project detail and
 * «проекты этого эксперта» on the expert detail, so the panel is one component
 * with a `mode` rather than two lists that can drift apart.
 *
 * `replaceCurator` hangs off `/projects/:id`, not off a relation, because the
 * invariant it preserves («опубликованный проект имеет ровно одного куратора»)
 * belongs to the PROJECT — so its `If-Match` is the project's version, and the
 * caller must pass `meta.version` from the project it rendered, never from a row.
 */
export const projectExpertsUrl = {
  collection: () => `${ADMIN_BASE}/project-experts`,
  list: (query: {
    projectId?: string;
    expertId?: string;
    role?: "curator" | "member";
    status?: RelationshipStatus;
    includeRetired?: boolean;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    if (query.projectId) params.set("projectId", query.projectId);
    if (query.expertId) params.set("expertId", query.expertId);
    if (query.role) params.set("role", query.role);
    if (query.status) params.set("status", query.status);
    if (query.includeRetired) params.set("includeRetired", "true");
    params.set("pageSize", String(query.pageSize ?? ADMIN_LIST_PAGE_SIZE_MAX));
    return `${ADMIN_BASE}/project-experts?${params.toString()}`;
  },
  row: (id: string) => `${ADMIN_BASE}/project-experts/${id}`,
  command: (id: string, command: "retire" | "restore") =>
    `${ADMIN_BASE}/project-experts/${id}/${command}`,
  replaceCurator: (projectId: string) =>
    `${ADMIN_BASE}/projects/${projectId}/replace-curator`,
};

/**
 * The `project_organisations` relationship endpoints (012-design §5.1, EARS-10 / #1292).
 *
 * Same bidirectional shape as `projectExpertsUrl`. There is no «сделать основным»
 * command URL: `isPrimary` is an ATTRIBUTE of the row and moves through the
 * ordinary `PATCH`, so the operator clears the incumbent and sets the successor
 * as two explicit edits rather than one control that silently rewrites another
 * row (that is what the partial unique refuses with 409 anyway).
 */
export const projectPartnersUrl = {
  collection: () => `${ADMIN_BASE}/project-partners`,
  list: (query: {
    projectId?: string;
    partnerId?: string;
    isPrimary?: boolean;
    status?: RelationshipStatus;
    includeRetired?: boolean;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    if (query.projectId) params.set("projectId", query.projectId);
    if (query.partnerId) params.set("partnerId", query.partnerId);
    if (query.isPrimary !== undefined) {
      params.set("isPrimary", String(query.isPrimary));
    }
    if (query.status) params.set("status", query.status);
    if (query.includeRetired) params.set("includeRetired", "true");
    params.set("pageSize", String(query.pageSize ?? ADMIN_LIST_PAGE_SIZE_MAX));
    return `${ADMIN_BASE}/project-partners?${params.toString()}`;
  },
  row: (id: string) => `${ADMIN_BASE}/project-partners/${id}`,
  /** The §3.1 preview (030 EARS-4 → 012 EARS-13/14). A token binds one transition. */
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/project-partners/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/project-partners/${id}/${transition}`,
};

/**
 * The `event_organisations` relationship endpoints (ADR-0016 design §2.17,
 * #4609) — the same shape as `projectPartnersUrl`, with the event as the owning
 * endpoint. `isPrimary` is an attribute moved through the ordinary `PATCH`.
 */
export const eventPartnersUrl = {
  collection: () => `${ADMIN_BASE}/event-partners`,
  list: (query: {
    eventId?: string;
    partnerId?: string;
    isPrimary?: boolean;
    status?: RelationshipStatus;
    includeRetired?: boolean;
    pageSize?: number;
  }) => {
    const params = new URLSearchParams();
    if (query.eventId) params.set("eventId", query.eventId);
    if (query.partnerId) params.set("partnerId", query.partnerId);
    if (query.isPrimary !== undefined) {
      params.set("isPrimary", String(query.isPrimary));
    }
    if (query.status) params.set("status", query.status);
    if (query.includeRetired) params.set("includeRetired", "true");
    params.set("pageSize", String(query.pageSize ?? ADMIN_LIST_PAGE_SIZE_MAX));
    return `${ADMIN_BASE}/event-partners?${params.toString()}`;
  },
  row: (id: string) => `${ADMIN_BASE}/event-partners/${id}`,
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-partners/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-partners/${id}/${transition}`,
};

/** 052 — the polls of one event, read and written through `custom`. */
export const eventPollsUrl = {
  collection: (eventId: string) => `${ADMIN_BASE}/events/${eventId}/polls`,
  one: (eventId: string, pollId: string) =>
    `${ADMIN_BASE}/events/${eventId}/polls/${pollId}`,
  open: (eventId: string, pollId: string) =>
    `${ADMIN_BASE}/events/${eventId}/polls/${pollId}/open`,
  close: (eventId: string, pollId: string) =>
    `${ADMIN_BASE}/events/${eventId}/polls/${pollId}/close`,
};

/** The partnership level reference book (ADR-0016 design §2.17, #4609). */
export const partnershipLevelsUrl = {
  list: () => `${ADMIN_BASE}/partnership-levels`,
};

/**
 * The direction ENTITY's lifecycle commands (012 EARS-13/14, §3.1; 017 EARS-18).
 *
 * The book itself stays a Refine CRUD resource — the list, the create and the
 * PATCH all go through `directions` — so this map holds ONLY what CRUD has no
 * verb for: `draft → published`, and the two impact-gated transitions. That is
 * the same split `eventProjectsUrl` makes, for the same reason: a command is not
 * an update of a field, and the `custom` path is what owns the
 * Idempotency-Key / If-Match / lifecycle-impact-token protocol headers.
 *
 * There is no `delete` here and there never will be (§3.1): a direction is
 * retired, keeping its id and its slug, so an audit trail and a doctor's
 * bookmark both keep resolving.
 */
export const directionsUrl = {
  row: (id: string) => `${ADMIN_BASE}/directions/${id}`,
  /** `draft → published`. Carries no impact envelope — a publish withdraws nothing. */
  publish: (id: string) => `${ADMIN_BASE}/directions/${id}/publish`,
  /** The §3.1 preview. Transition-specific: a token binds exactly one of them. */
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/directions/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/directions/${id}/${transition}`,
};

/**
 * The event-kind ENTITY's lifecycle commands (012 EARS-25/28, #2509) — the same
 * split as {@link directionsUrl}: CRUD rides the `event-kinds` resource, the
 * publish command and the two impact-gated transitions ride `custom`. No
 * delete: a kind is retired, and the events that carry it keep the reference.
 */
export const eventKindsUrl = {
  publish: (id: string) => `${ADMIN_BASE}/event-kinds/${id}/publish`,
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-kinds/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/event-kinds/${id}/${transition}`,
};

/**
 * The #1483 direction↔specialty link endpoints (ADR-0016 §5; 017-design §5).
 *
 * Built the same way `eventProjectsUrl` is, and NOT registered as a Refine CRUD
 * resource, for the same three reasons: the collection is always read scoped to an
 * endpoint rather than as a flat book, the writes are the two named retire/restore
 * commands rather than a PATCH, and the list query is `.strict()` — it accepts no
 * `q`, so the generic taxonomy `getList` (which always sets `page`/`pageSize` and
 * may set `q`) would build a query the API refuses. The `custom` path is also what
 * owns the Idempotency-Key + If-Match protocol headers, which every write here owes.
 *
 * There is no `PATCH` and no `DELETE` in the map because the API exposes neither:
 * the link is attribute-less, so re-pointing it is retiring one row and authoring
 * another.
 */
export const directionSpecialtiesUrl = {
  collection: () => `${ADMIN_BASE}/direction-specialties`,
  list: (query: {
    directionId?: string;
    specialtyMinzdravId?: string;
    status?: RelationshipStatus;
    includeRetired?: boolean;
    page?: number;
    pageSize?: number;
  }) => `${ADMIN_BASE}/direction-specialties?${relationQuery(query)}`,
  row: (id: string) => `${ADMIN_BASE}/direction-specialties/${id}`,
  transition: (id: string, transition: RelationshipTransition) =>
    `${ADMIN_BASE}/direction-specialties/${id}/${transition}`,
};

/**
 * The #1483 direction adjacency endpoints (ADR-0016 §5; 017-design §5). Same
 * shape as the specialty links above, plus the one route they do not have: an
 * adjacency edge carries `kind` and `weight`, so `PATCH :id` re-labels or
 * re-weights the SAME edge. The endpoints are the edge's identity and are not
 * patchable — moving an edge is retiring one and authoring another — which is why
 * `row()` is the only path a write ever needs.
 */
export const directionAdjacencyUrl = {
  collection: () => `${ADMIN_BASE}/direction-adjacency`,
  list: (query: {
    directionId?: string;
    adjacentDirectionId?: string;
    kind?: string;
    status?: RelationshipStatus;
    includeRetired?: boolean;
    page?: number;
    pageSize?: number;
  }) => `${ADMIN_BASE}/direction-adjacency?${relationQuery(query)}`,
  row: (id: string) => `${ADMIN_BASE}/direction-adjacency/${id}`,
  transition: (id: string, transition: RelationshipTransition) =>
    `${ADMIN_BASE}/direction-adjacency/${id}/${transition}`,
};

/**
 * 044 EARS-21 — the congress roster read (`GET /v1/admin/events/:idOrSlug/roster`,
 * #2311). Not a Refine resource: the roster is one event's read-only desk list,
 * read through `custom` like the other non-CRUD admin reads. The query is the
 * `AdminDataList` baseline the route accepts — search and the server page.
 */
export const congressRosterUrl = {
  list: (
    eventIdOrSlug: string,
    query: {
      q: string;
      page: number;
      pageSize: number;
      // 044 EARS-34 — the presence filter; `present` only with its day.
      attendanceDay?: string;
      present?: "marked" | "unmarked";
      // 044 EARS-22 — the one server sort; `presence` only with its day.
      sort?: CongressRosterSortKey;
      dir?: CongressRosterSortDir;
    } & Partial<Record<RosterFilterKey, string>>, // 044 EARS-23 — the column filters
  ) =>
    `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/roster?${relationQuery(query)}`,
  /**
   * 044 EARS-35 — the desk entry (`POST`), sent through the `custom` transport,
   * which owns the Idempotency-Key and CSRF headers a command owes.
   */
  deskRegistration: (eventIdOrSlug: string) =>
    `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/registrations`,
  /**
   * 044 EARS-36 — one registration's participant card (`GET`), inside the
   * roster's event: the server refuses (404) a registration of another event.
   */
  card: (eventIdOrSlug: string, registrationId: string) =>
    `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/registrations/${encodeURIComponent(registrationId)}`,
};

/**
 * 046 EARS-2 (#2432) — one event's congress intake settings: `GET` reads them
 * (the product defaults with `configured: false` for an event without a row),
 * `PUT` saves the whole set through the `custom` transport, which owns the
 * Idempotency-Key and CSRF headers a command owes. Platform administrator only.
 */
export function congressIntakeSettingsUrl(eventId: string): string {
  return `${ADMIN_BASE}/events/${encodeURIComponent(eventId)}/congress-intake-settings`;
}

/**
 * 046 EARS-27/28/35 (#2437) — one event's congress submissions: the registry
 * (`GET`, server-sorted, -filtered and -paged), the card (`GET`), the
 * committee's status change and the administrator's deadline extension (both
 * `POST` through the `custom` transport, which owns the Idempotency-Key and
 * CSRF headers a command owes). Not Refine resources: one event's committee
 * desk, read and written through `custom` like the roster.
 */
export const congressSubmissionsUrl = {
  list: (
    eventIdOrSlug: string,
    query: {
      q?: string;
      submitter?: string;
      kind?: string;
      status?: string;
      sentFrom?: string;
      sentTo?: string;
      sort: string;
      order: "asc" | "desc";
      page: number;
      pageSize: number;
    },
  ) =>
    `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/congress-submissions?${relationQuery(query)}`,
  card: (eventIdOrSlug: string, submissionId: string) =>
    `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/congress-submissions/${encodeURIComponent(submissionId)}`,
  status: (eventIdOrSlug: string, submissionId: string) =>
    `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/congress-submissions/${encodeURIComponent(submissionId)}/status`,
  revisionDeadline: (eventIdOrSlug: string, submissionId: string) =>
    `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/congress-submissions/${encodeURIComponent(submissionId)}/revision-deadline`,
};

/** 044 EARS-34 — one registration's presence mark for one event day. */
export function congressAttendanceUrl(
  eventIdOrSlug: string,
  registrationId: string,
  day: string,
): string {
  return `${ADMIN_BASE}/events/${encodeURIComponent(eventIdOrSlug)}/registrations/${encodeURIComponent(registrationId)}/attendance/${day}`;
}

/**
 * 044 EARS-34 — the ONE write behind the roster's attendance boxes:
 * `PUT …/attendance/:day { present }` (idempotent; the server re-checks the
 * registrar's grant live, EARS-38). Resolves `{ ok: true }` or the refusal's
 * HTTP status (`0` when no answer arrived) — the caller classifies it.
 */
export async function putCongressAttendance(
  eventIdOrSlug: string,
  registrationId: string,
  day: string,
  present: boolean,
): Promise<{ ok: true } | { ok: false; status: number }> {
  try {
    const res = await fetch(
      congressAttendanceUrl(eventIdOrSlug, registrationId, day),
      {
        method: "PUT",
        credentials: "include",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey(),
          ...adminCsrfHeaders(),
        },
        body: JSON.stringify({ present }),
      },
    );
    return res.ok ? { ok: true } : { ok: false, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

/**
 * The publish command of the three remaining taxonomy entities (012 EARS-5,
 * #1287). Built the same way `directionsUrl.publish` is, for the same reason:
 * each stays a Refine CRUD resource for its list / create / PATCH, and this map
 * holds ONLY what CRUD has no verb for — `draft → published`. The `custom` path
 * is what owns the Idempotency-Key / If-Match protocol headers a command owes.
 *
 * A project's `retire` / `restore` are impact-gated (012 EARS-13/14, 030 EARS-7,
 * #4656), and so are an expert's (#1295): `impact` reads the §3.1 preview,
 * `transition` confirms it, and an organisation's likewise (032 EARS-7/EARS-8).
 * There will never be a `delete` (§3.1).
 */
export const projectsUrl = {
  detail: (id: string) => `${ADMIN_BASE}/projects/${id}`,
  publish: (id: string) => `${ADMIN_BASE}/projects/${id}/publish`,
  /** The §3.1 preview. Transition-specific: a token binds exactly one of them. */
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/projects/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/projects/${id}/${transition}`,
  /**
   * 030 EARS-2 — the project's ordered results: `GET` reads the set and the
   * project version, `PUT` replaces the whole set under that version.
   */
  results: (id: string) => `${ADMIN_BASE}/projects/${id}/results`,
  /** 030 EARS-5 — «Порядок показа»: every non-retired project, in display order. */
  order: () => `${ADMIN_BASE}/projects/order`,
};

/** 030 EARS-5 — the display order plus the `ETag` the next save must echo. */
export interface ProjectOrderRead {
  order: ProjectOrder;
  etag: string;
}

/**
 * 030 EARS-5 — `GET /v1/admin/projects/order`. Not the Refine `custom` path:
 * the order's version is an OPAQUE `ETag` (not a row `version` number), and
 * `custom` returns the body only — so this read keeps the header it needs.
 */
export async function fetchProjectOrder(): Promise<ProjectOrderRead> {
  const res = await fetch(projectsUrl.order(), {
    credentials: "include",
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw await toHttpError(res);
  return readProjectOrder(res);
}

/**
 * 030 EARS-5 — `PUT /v1/admin/projects/order`: the WHOLE order under the
 * `ETag` it was read at, with a fresh `Idempotency-Key` and the CSRF proof. A
 * refusal throws the problem body (`412` when the order moved since the read).
 */
export async function saveProjectOrder(
  ids: string[],
  etag: string,
): Promise<ProjectOrderRead> {
  const body: ReplaceProjectOrderRequest = { ids };
  const res = await fetch(projectsUrl.order(), {
    method: "PUT",
    credentials: "include",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "idempotency-key": idempotencyKey(),
      "if-match": etag,
      ...adminCsrfHeaders(),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await toHttpError(res);
  return readProjectOrder(res);
}

async function readProjectOrder(res: Response): Promise<ProjectOrderRead> {
  const etag = res.headers.get("etag");
  if (!etag) {
    // Without the version the next save cannot be made under `If-Match`; a
    // silent empty precondition would be a 428 later, so the read fails now.
    throw {
      message: "Ответ без версии порядка",
      statusCode: res.status,
    } satisfies TaxonomyHttpError;
  }
  return { order: (await res.json()) as ProjectOrder, etag };
}

/**
 * 030 EARS-3 — the output-kind reference book («Виды результатов»). Like the
 * organisation-role book its list is the whole book (only an optional
 * `status`) and there is no `GET :id`, so it rides the `custom` transport,
 * which owns the Idempotency-Key, If-Match and CSRF headers every write owes.
 * Retire and restore are plain commands under `If-Match`: a retire withdraws
 * nothing public (a held kind is refused, `409 OUTPUT_KIND_IN_USE`).
 */
export const projectOutputKindsUrl = {
  collection: (status?: "active") =>
    `${ADMIN_BASE}/project-output-kinds${status ? `?status=${status}` : ""}`,
  row: (id: string) => `${ADMIN_BASE}/project-output-kinds/${id}`,
  transition: (id: string, verb: "retire" | "restore") =>
    `${ADMIN_BASE}/project-output-kinds/${id}/${verb}`,
};

export const expertsUrl = {
  publish: (id: string) => `${ADMIN_BASE}/experts/${id}/publish`,
  /** The §3.1 preview. Transition-specific: a token binds exactly one of them. */
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/experts/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/experts/${id}/${transition}`,
  /** 024 EARS-42 — the registry search a series option's expert is picked from: published experts only. */
  published: (q: string) =>
    `${ADMIN_BASE}/experts?status=published&pageSize=20${q ? `&q=${encodeURIComponent(q)}` : ""}`,
  one: (id: string) => `${ADMIN_BASE}/experts/${encodeURIComponent(id)}`,
};

export const organisationsUrl = {
  detail: (id: string) => `${ADMIN_BASE}/organisations/${id}`,
  /** 032 EARS-10 — the look-alikes of what the create form holds. */
  similar: (query: OrganisationSimilarQuery) =>
    `${ADMIN_BASE}/organisations/similar?${new URLSearchParams(query).toString()}`,
  publish: (id: string) => `${ADMIN_BASE}/organisations/${id}/publish`,
  /** The §3.1 preview. Transition-specific: a token binds exactly one of them. */
  impact: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/organisations/${id}/lifecycle-impact?transition=${transition}`,
  transition: (id: string, transition: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/organisations/${id}/${transition}`,
};

/** 048 EARS-4 / EARS-6 — the two named lifecycle commands of a material. */
export const materialsUrl = {
  publish: (id: string) => `${ADMIN_BASE}/materials/${id}/publish`,
  unpublish: (id: string) => `${ADMIN_BASE}/materials/${id}/unpublish`,
};

/**
 * 048 EARS-20…EARS-22 (#3993) — «Источники». The list is answered WHOLE (no
 * page, no `q`) and there is no `GET :id` — a row's `version` comes from the
 * list — so the page rides the `custom` transport, which owns the
 * Idempotency-Key, If-Match and CSRF headers every write owes.
 */
export const feedSourcesUrl = {
  collection: () => `${ADMIN_BASE}/feed-sources`,
  row: (id: string) => `${ADMIN_BASE}/feed-sources/${id}`,
  command: (id: string, command: "disable" | "enable") =>
    `${ADMIN_BASE}/feed-sources/${id}/${command}`,
  /** 048 EARS-32 — one page of «Публикации»; the `custom` path takes no query. */
  entries: (id: string, page: { limit: number; cursor?: string }) =>
    `${ADMIN_BASE}/feed-sources/${id}/entries?${new URLSearchParams({
      limit: String(page.limit),
      ...(page.cursor ? { cursor: page.cursor } : {}),
    }).toString()}`,
  /** 048 EARS-32 — «Скрыть из ленты» / «Вернуть в ленту». */
  entryCommand: (entryId: string, command: "hide" | "unhide") =>
    `${ADMIN_BASE}/feed-entries/${entryId}/${command}`,
};

/**
 * 032 EARS-3 — the organisation-role reference book. Not a taxonomy resource:
 * its list is the whole book (no page, no `q`; `OrganisationRoleAdminListQuerySchema`
 * is `.strict()` and takes only `status`) and there is no `GET :id`, so it rides
 * the `custom` transport, which owns the Idempotency-Key, If-Match and CSRF
 * headers every write owes.
 */
export const organisationRolesUrl = {
  collection: () => `${ADMIN_BASE}/organisation-roles`,
  row: (id: string) => `${ADMIN_BASE}/organisation-roles/${id}`,
  /** 032 EARS-4 — plain commands under `If-Match`; a held role is refused. */
  transition: (id: string, verb: TaxonomyLifecycleTransition) =>
    `${ADMIN_BASE}/organisation-roles/${id}/${verb}`,
};

/** The two named lifecycle commands a relationship row answers to. */
export type RelationshipTransition = "retire" | "restore";

/**
 * The query string of a direction-relation list. Both list schemas are
 * `.strict()`, so an empty-string or `undefined` value is OMITTED rather than
 * serialized: `?directionId=` is a validation failure, not "no filter".
 */
function relationQuery(query: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === "" || value === false) continue;
    params.set(key, String(value));
  }
  return params.toString();
}

/**
 * 024 (#4011) — the learning admin endpoints (`/v1/admin/learning`, 024-design
 * §7), built in ONE place. Every JSON command rides `custom`, which owns the
 * CSRF, `Idempotency-Key` and `If-Match` (`meta.version`) headers; the one
 * multipart write is {@link putLearningStepMedia}.
 */
const LEARNING_BASE = `${ADMIN_BASE}/learning`;
export const learningUrl = {
  // 023 EARS-26, EARS-27 (#4018) — the school and course structure editor.
  schools: () => `${LEARNING_BASE}/schools`,
  school: (id: string) => `${LEARNING_BASE}/schools/${encodeURIComponent(id)}`,
  schoolState: (id: string, verb: "publish" | "unpublish") =>
    `${LEARNING_BASE}/schools/${encodeURIComponent(id)}/${verb}`,
  courseOrder: (schoolId: string) =>
    `${LEARNING_BASE}/schools/${encodeURIComponent(schoolId)}/course-order`,
  schoolCourses: (schoolId: string) =>
    `${LEARNING_BASE}/courses?schoolId=${encodeURIComponent(schoolId)}`,
  courseState: (id: string, verb: "publish" | "unpublish") =>
    `${LEARNING_BASE}/courses/${encodeURIComponent(id)}/${verb}`,
  moduleOrder: (courseId: string) =>
    `${LEARNING_BASE}/courses/${encodeURIComponent(courseId)}/module-order`,
  module: (id: string) => `${LEARNING_BASE}/modules/${encodeURIComponent(id)}`,
  // 023 EARS-16 (#4022) — who asked the school for a mentor.
  mentoringRequests: (schoolId: string, page: number) =>
    `${LEARNING_BASE}/schools/${encodeURIComponent(schoolId)}/mentoring-requests?page=${page}`,
  // 023 EARS-19 (#4021) — the graduate reviews in a state.
  reviews: (state: LearningReviewState, page: number) =>
    `${LEARNING_BASE}/reviews?state=${state}&page=${page}`,
  reviewDecision: (id: string, verb: "publish" | "reject") =>
    `${LEARNING_BASE}/reviews/${encodeURIComponent(id)}/${verb}`,
  // 024
  courses: () => `${LEARNING_BASE}/courses`,
  course: (id: string) => `${LEARNING_BASE}/courses/${encodeURIComponent(id)}`,
  modules: () => `${LEARNING_BASE}/modules`,
  lessons: () => `${LEARNING_BASE}/lessons`,
  lesson: (id: string) => `${LEARNING_BASE}/lessons/${encodeURIComponent(id)}`,
  lessonState: (id: string, verb: "publish" | "unpublish") =>
    `${LEARNING_BASE}/lessons/${encodeURIComponent(id)}/${verb}`,
  /** 024 EARS-28 — one page of the lesson's feedback, newest first. */
  lessonFeedback: (lessonId: string, page: number) =>
    `${LEARNING_BASE}/lessons/${encodeURIComponent(lessonId)}/feedback?page=${page}`,
  stepOrder: (lessonId: string) =>
    `${LEARNING_BASE}/lessons/${encodeURIComponent(lessonId)}/step-order`,
  /** 024 EARS-20 — the lesson's test-out test. */
  testOut: (lessonId: string) =>
    `${LEARNING_BASE}/lessons/${encodeURIComponent(lessonId)}/test-out`,
  lessonEvents: (lessonId: string) =>
    `${LEARNING_BASE}/lessons/${encodeURIComponent(lessonId)}/events`,
  lessonEventOrder: (lessonId: string) =>
    `${LEARNING_BASE}/lessons/${encodeURIComponent(lessonId)}/event-order`,
  lessonEventsPreview: (lessonId: string) =>
    `${LEARNING_BASE}/lessons/${encodeURIComponent(lessonId)}/events/preview`,
  lessonEvent: (id: string) =>
    `${LEARNING_BASE}/lesson-events/${encodeURIComponent(id)}`,
  lessonEventRemoval: (id: string, earnedProgress: string) =>
    `${LEARNING_BASE}/lesson-events/${encodeURIComponent(id)}?earnedProgress=${encodeURIComponent(earnedProgress)}`,
  lessonEventMarks: (id: string) =>
    `${LEARNING_BASE}/lesson-events/${encodeURIComponent(id)}/marks`,
  steps: () => `${LEARNING_BASE}/steps`,
  step: (id: string) => `${LEARNING_BASE}/steps/${encodeURIComponent(id)}`,
  stepSource: (id: string) =>
    `${LEARNING_BASE}/steps/${encodeURIComponent(id)}/source`,
  seriesPartSource: (id: string, partId: string) =>
    `${LEARNING_BASE}/steps/${encodeURIComponent(id)}/parts/${encodeURIComponent(partId)}/source`,
  stepMedia: (id: string) =>
    `${LEARNING_BASE}/steps/${encodeURIComponent(id)}/media`,
  cardImage: (id: string, cardId: string) =>
    `${LEARNING_BASE}/steps/${encodeURIComponent(id)}/cards/${encodeURIComponent(cardId)}/image`,
  // 024 EARS-45 / EARS-46 — the lesson video upload and its resend.
  videoUploads: (stepId: string) =>
    `${LEARNING_BASE}/steps/${encodeURIComponent(stepId)}/video-uploads`,
  videoUpload: (uploadId: string, verb: "complete" | "resend") =>
    `${LEARNING_BASE}/video-uploads/${encodeURIComponent(uploadId)}/${verb}`,
  questionMedia: (id: string) =>
    `${LEARNING_BASE}/questions/${encodeURIComponent(id)}/media`,
  presets: () => `${LEARNING_BASE}/presets`,
  preset: (id: string) => `${LEARNING_BASE}/presets/${encodeURIComponent(id)}`,
  rulesPreview: (scopeKind: string, scopeId: string) =>
    `${LEARNING_BASE}/rules/${encodeURIComponent(scopeKind)}/${encodeURIComponent(scopeId)}/preview`,
  rules: (scopeKind: string, scopeId: string) =>
    `${LEARNING_BASE}/rules/${encodeURIComponent(scopeKind)}/${encodeURIComponent(scopeId)}`,
  applyPreset: (scopeKind: string, scopeId: string) =>
    `${LEARNING_BASE}/rules/${encodeURIComponent(scopeKind)}/${encodeURIComponent(scopeId)}/apply-preset`,
};

/**
 * 024 EARS-28 — a `download` step's file through the 012 upload pipeline:
 * multipart with the one `file` part, under the step's `If-Match`, with a fresh
 * `Idempotency-Key` and the CSRF proof. A refusal is the same problem body
 * every other write throws.
 */
export function putLearningStepMedia<T>(
  stepId: string,
  file: File,
  version: number,
): Promise<T> {
  const form = new FormData();
  form.append(LEARNING_STEP_MEDIA_PART, file);
  return putLearningMultipart<T>(learningUrl.stepMedia(stepId), form, version);
}

/**
 * 024 EARS-2 / EARS-32 — a card's or an image-choice question's image and its
 * alt text, the same multipart pipeline as a step file: a `file` and an `alt`
 * part, under the owning step's `If-Match`.
 */
export function putLearningImage<T>(
  url: string,
  file: File,
  alt: string,
  version: number,
): Promise<T> {
  const form = new FormData();
  form.append(LEARNING_STEP_MEDIA_PART, file);
  form.append("alt", alt);
  return putLearningMultipart<T>(url, form, version);
}

async function putLearningMultipart<T>(
  url: string,
  form: FormData,
  version: number,
): Promise<T> {
  const res = await fetch(url, {
    method: "PUT",
    credentials: "include",
    headers: {
      accept: "application/json",
      "idempotency-key": idempotencyKey(),
      "if-match": `W/"${version}"`,
      ...adminCsrfHeaders(),
    },
    body: form,
  });
  if (!res.ok) throw await toHttpError(res);
  return (await res.json()) as T;
}
