import type pg from "pg";

import {
  accountMatcher,
  readAccountRows,
  readOldUsers,
} from "../account-match.js";
import { readAuthorships, readCarriedTo } from "../row-history.js";
import type {
  DsEvent,
  DsOutcome,
  DsRegistration,
  DsState,
} from "./registrations-plan.js";

/** The columns the plan compares, by their field names in it. */
const FIELDS = {
  registrations: { registered_at: "registeredAt" },
  participation_outcomes: {
    attended: "attended",
    completed: "completed",
    minutes: "minutes",
    basis: "basis",
  },
} as const;

/** The stored rows the plan reads and what earlier runs carried. */
export async function readDsState(client: pg.ClientBase): Promise<DsState> {
  const wrote = await readAuthorships(client, FIELDS);
  const { rows: events } = await client.query<DsEvent>(
    `SELECT id, starts_at AS "startsAt", duration_min AS "durationMin", state,
            record_status = 'retired' AS retired
       FROM events`,
  );
  const { rows: registrations } = await client.query<
    Omit<DsRegistration, "made" | "edited">
  >(
    `SELECT id, user_id AS "userId", event_id AS "eventId",
            registered_at AS "registeredAt", record_status = 'retired' AS retired
       FROM registrations`,
  );
  const { rows: outcomes } = await client.query<
    Omit<DsOutcome, "made" | "edited">
  >(
    `SELECT id, registration_id AS "registrationId", attended, completed, minutes, basis
       FROM participation_outcomes`,
  );
  const accounts = await readAccountRows(client);
  const bubble = await readOldUsers(client, {
    system: "bubble",
    entity: "users",
  });
  const directual = await readOldUsers(client, {
    system: "directual",
    entity: "webuser",
  });
  return {
    events,
    registrations: registrations.map((r) => ({
      ...r,
      ...wrote("registrations", r.id),
    })),
    outcomes: outcomes.map((o) => ({
      ...o,
      ...wrote("participation_outcomes", o.id),
    })),
    accounts: {
      bubble: accountMatcher({ ...accounts, sources: bubble }),
      directual: accountMatcher({ ...accounts, sources: directual }),
    },
    oldUsers: { bubble: bubble.size, directual: directual.size },
    carried: {
      events: await readCarriedTo(client, "events", events),
      registrations: await readCarriedTo(
        client,
        "registrations",
        registrations,
      ),
    },
  };
}
