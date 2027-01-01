import {
  KINESCOPE_BROADCAST_NOT_READY,
  KINESCOPE_NOT_CONFIGURED,
  type EventAdminDetail,
  type EventLifecycleState,
} from "@ds/schemas";
import type { TaxonomyHttpError } from "@/providers/data-provider";
import { stateLabelKey } from "./lifecycle";

/**
 * The versioned save of the event card (007 EARS-25, #1719).
 *
 * A form sends the version it was RENDERED from, never the newest one the page
 * holds: the page re-reads the event under an open form, and a save on the
 * re-read version would overwrite the other administrator's change the operator
 * never saw. Two things may move that version forward: the form showing exactly
 * the re-read event ({@link showsFields}), and this tab's own applied writes
 * ({@link versionToSend}).
 */

/** This tab's applied writes of one event: the version sent → the one written. */
export type OwnWrites = ReadonlyMap<number, number>;

/**
 * The version a form rendered at `rendered` may be saved from. Each own write was
 * a compare-and-set, so nothing foreign stands between the two versions of a
 * step: following the steps skips own changes only and stops at the first
 * foreign one.
 */
export function versionToSend(rendered: number, own: OwnWrites): number {
  let version = rendered;
  for (;;) {
    const next = own.get(version);
    if (next === undefined || next <= version) return version;
    version = next;
  }
}

/** The newer of the page's read and the last answer to an own write. */
export function newerDetail(
  read: EventAdminDetail | undefined,
  written: EventAdminDetail | undefined,
): EventAdminDetail | undefined {
  if (!read || !written || read.id !== written.id) return read;
  return written.version > read.version ? written : read;
}

/** Does the form show exactly these server values, i.e. hold no edit of them? */
export function showsFields(
  shown: Record<string, unknown>,
  server: Record<string, unknown>,
): boolean {
  return Object.entries(server).every(
    ([name, value]) => comparable(shown[name]) === comparable(value),
  );
}

/** A number box answers a string, and nested values compare by content. */
function comparable(value: unknown): string {
  return typeof value === "object"
    ? JSON.stringify(value, sortedKeys)
    : String(value);
}

/** A row the form built has the keys of a stored one, not their order. */
function sortedKeys(_key: string, value: unknown): unknown {
  return value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)),
      )
    : value;
}

/**
 * Does a form's `dirtyFields` mark any field? A list field is marked by row and
 * key, and a row typed back leaves its marks behind as `false` or empty.
 */
export function marksAnEdit(dirty: unknown): boolean {
  return typeof dirty === "object" && dirty !== null
    ? Object.values(dirty).some(marksAnEdit)
    : dirty === true;
}

/** What a form of the event card says about a refused save. */
export interface EventSaveRefusal {
  readonly messageKey: string;
  /** The catalog key of the state the sentence names, if it names one. */
  readonly stateKey?: string;
  /** The form is behind the event: only the current data gets it further. */
  readonly outdated: boolean;
}

/**
 * Read a refused save. 412 and 428 say the form is behind the event — 428 also,
 * because a form that sent no version cannot know what it overwrites. A 409 with
 * a `state` says the event no longer allows this edit, whatever the version.
 */
export function eventSaveRefusal(
  error: unknown,
  keys: { closed: string; fallback: string },
): EventSaveRefusal {
  const refusal = error as TaxonomyHttpError | undefined;
  switch (refusal?.errorCode) {
    case "PRECONDITION_FAILED":
    case "PRECONDITION_REQUIRED":
      return { messageKey: "events.errors.saveStale", outdated: true };
    case "RESOURCE_BUSY":
      return { messageKey: "events.errors.busy", outdated: false };
    case KINESCOPE_NOT_CONFIGURED:
      return {
        messageKey: "events.errors.kinescopeNotConfigured",
        outdated: false,
      };
    case KINESCOPE_BROADCAST_NOT_READY:
      return { messageKey: "events.errors.kinescopeNotReady", outdated: false };
  }
  if (refusal?.statusCode === 409 && refusal.eventState) {
    return {
      messageKey: keys.closed,
      stateKey: stateLabelKey(refusal.eventState as EventLifecycleState),
      outdated: true,
    };
  }
  return { messageKey: keys.fallback, outdated: false };
}
