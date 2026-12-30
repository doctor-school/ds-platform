import {
  accountMatcher,
  type AccountRows,
} from "../../src/old-platform-migration/account-match.js";
import {
  buildRegistrations,
  type RawBeats,
  type RawRegistrations,
} from "../../src/old-platform-migration/registrations/registration-records.js";
import {
  planRegistrations,
  type DsEvent,
  type DsOutcome,
  type DsRegistration,
  type DsState,
} from "../../src/old-platform-migration/registrations/registrations-plan.js";
import { registrationsReport } from "../../src/old-platform-migration/registrations/registrations-report.js";
import { START, START_AT } from "./events-fixtures.js";
import { CHANGED, CHANGED_AT, CREATED, id } from "./projects-fixtures.js";

/** #4491 — synthetic builders of the registrations import specs; every value is made up. */

type Cells = Record<string, string>;

/** A row of `user_events`; the export of the fixtures renders zone +07. */
export const registration = (
  name: string,
  user: string,
  event: string,
  over: Cells = {},
) => ({
  "unique id": id(name),
  user,
  event: event === "" ? "" : id(event),
  статус: "Зарегистрирован",
  "Creation Date": CREATED,
  "Modified Date": CHANGED,
  ...over,
});
/** A row of `userevent`; its id is not one of Bubble. */
export const directualRegistration = (
  name: string,
  user: string,
  event: string,
  over: Cells = {},
) => ({
  id: name,
  user,
  event: event === "" ? "" : id(event),
  status: "Зарегистрирован",
  "@dateCreated": "Wed Jun 05 09:00:00 UTC 2024",
  "@dateChanged": "Thu Jun 06 09:00:00 UTC 2024",
  ...over,
});
export const oldEvent = (name: string, over: Cells = {}) => ({
  "unique id": id(name),
  title: "Эфир",
  start_date: START,
  "Creation Date": CREATED,
  ...over,
});
export const beats = (
  user: string,
  event: string,
  minutes: number,
  over: Partial<RawBeats> = {},
): RawBeats => ({
  userId: user,
  eventId: id(event),
  beats: minutes,
  minutes,
  firstAt: START_AT,
  lastAt: new Date(START_AT.getTime() + minutes * 60_000),
  ...over,
});

export const raw = (
  over: Partial<RawRegistrations> = {},
): RawRegistrations => ({
  registrations: [],
  directualRegistrations: [],
  bubbleUsers: [
    { "unique id": "u1", email: "One@x.example" },
    { "unique id": "u2", email: "two@x.example" },
    { "unique id": "u-gone", email: "gone@x.example" },
    // The account of this user is closed; another person has the address now.
    { "unique id": "u-closed", email: "three@x.example" },
    { "unique id": "u-new", email: "contact@x.example" },
  ],
  events: [oldEvent("a"), oldEvent("b")],
  beats: [],
  ...over,
});

const ROWS: Omit<AccountRows, "sources"> = {
  users: [
    { id: "acc-1", email: "one@x.example", open: true },
    { id: "acc-2", email: null, open: true },
    { id: "acc-3", email: "three@x.example", open: true },
    { id: "acc-gone", email: "gone@x.example", open: false },
  ],
  contacts: [
    { userId: "acc-3", value: "contact@x.example" },
    { userId: "acc-1", value: "shared@x.example" },
    { userId: "acc-2", value: "shared@x.example" },
  ],
  survivor: (user) => (user === "acc-merged" ? "acc-1" : user),
};

const wrote = { made: true, edited: new Set<string>() };
export const dsEvent = (key: string, over: Partial<DsEvent> = {}): DsEvent => ({
  id: key,
  startsAt: START_AT,
  durationMin: 120,
  state: "in_archive",
  retired: false,
  ...over,
});
export const dsRegistration = (
  key: string,
  userId: string,
  eventId: string,
  over: Partial<DsRegistration> = {},
): DsRegistration => ({
  ...wrote,
  id: key,
  userId,
  eventId,
  registeredAt: new Date("2023-03-28T08:47:00Z"),
  retired: false,
  ...over,
});
export const dsOutcome = (
  registrationId: string,
  over: Partial<DsOutcome> = {},
): DsOutcome => ({
  ...wrote,
  id: `o-${registrationId}`,
  registrationId,
  attended: false,
  completed: false,
  minutes: null,
  basis: "migrated",
  ...over,
});
/** An earlier run made this DS row of the old one. */
export const carried = (
  key: string,
  targetId: string,
  modifiedAt = CHANGED_AT,
) => [key, { targetId, modifiedAt }] as const;
export const bubbleKey = (name: string) => `bubble:user_events:${id(name)}`;

export const state = (over: Partial<DsState> = {}): DsState => ({
  events: [dsEvent("ds-a"), dsEvent("ds-b", { state: "hidden" })],
  registrations: [],
  outcomes: [],
  accounts: {
    bubble: accountMatcher({
      ...ROWS,
      sources: new Map([
        ["u1", "acc-merged"],
        ["u2", "acc-2"],
        ["u-gone", "acc-gone"],
        ["u-closed", "acc-gone"],
      ]),
    }),
    directual: accountMatcher({
      ...ROWS,
      sources: new Map([
        ["w1", "acc-1"],
        ["w2", "acc-2"],
      ]),
    }),
  },
  oldUsers: { bubble: 3, directual: 2 },
  ...over,
  carried: {
    events: new Map([
      carried(`bubble:events:${id("a")}`, "ds-a"),
      carried(`bubble:events:${id("b")}`, "ds-b"),
      carried(`directual:event:${id("d")}`, "ds-b"),
    ]),
    registrations: new Map(),
    ...over.carried,
  },
});

export const plan = (
  over: Partial<RawRegistrations> = {},
  ds: Partial<DsState> = {},
) => planRegistrations(buildRegistrations(raw(over)), state(ds));
export const report = (
  over: Partial<RawRegistrations> = {},
  ds: Partial<DsState> = {},
) => registrationsReport(plan(over, ds), false);
