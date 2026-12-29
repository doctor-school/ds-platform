# Golden dataset (`ds_golden`)

The deterministic fixture the staging box's regression contour runs against
(Issue #2063; tech spec `apps/docs/content/specs/tech/2026-09-08-staging-previews-and-regression-contour-en.md`
§4, §8 step 3, §9 «Golden seed drift»).

A per-PR preview slot is a **clone** of the `ds_golden` template database, so the
template is the single point where fixture quality is decided. Everything below
exists to keep two builds of that template byte-identical.

## Commands

| Command                            | Effect                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| `pnpm seed:golden`                 | Writes the golden dataset into `DATABASE_URL`, idempotently.                          |
| `pnpm staging:golden-db`           | Rebuilds the `ds_golden` template: create `ds_golden_next` → migrate → seed → rotate. |
| `pnpm staging:golden-db --dry-run` | Prints the SQL and commands without touching the server.                              |
| `pnpm --filter @ds/db test`        | The pure core (pin, identities, dataset, plan).                                       |
| `pnpm test:tools`                  | The template-build seams (`tools/staging/golden-db.test.mjs`).                        |

`DATABASE_URL` is read from the box environment (locally:
`~/.ds-platform/.env.local`). Never hardcode an endpoint.

Production seeds nothing. `pnpm seed:golden` is a staging-only step and is
deliberately not wired into `tools/deploy/prod.mjs`.

## The «now» the dataset is built around

Every timestamp in the dataset is derived from one instant via `shiftFromNow`,
and by default that instant is **the seed run time**. No row relies on a
`defaultNow()` column default — `created_at` / `updated_at` are written
explicitly, all from the same resolved «now», so the whole scenario moves as one
piece.

The run time is the default because the stand's apps read the real clock. A
dataset frozen at a literal date turns «Предстоящий эфир» into a past event the
moment the calendar passes it, and «Расписание эфиров» on the slot renders empty
(#2212). Re-running the seed moves the schedule forward: the upsert refreshes
every date-bearing column of the rows it already wrote (see «Idempotency and the
build»).

Publication instants are the one exception. `first_published_at` is set once by
the `taxonomy_first_published_at_set_once` trigger (migration 0015): an UPDATE
that moves or clears it raises a `check_violation`. A slot database is cloned
from `ds_golden`, so those rows arrive already published — a re-run therefore
keeps the instant of the first build and refreshes every other date. A
from-scratch `ds_golden` build starts from an empty database, so its inserts
write the instants at its own run time.

`GOLDEN_NOW` pins the instant explicitly (strict ISO-8601 UTC with millisecond
precision; a `2026-01-15` or a `+03:00` offset is refused rather than silently
reinterpreted — a malformed pin fails the seed, it never falls back to the
clock). The pin is the reproducibility tool: the unit suite pins it so the
dataset assertions stay deterministic, and the drift check below runs **both**
builds under the same pin.

## Identity-provider accounts

The seed **never creates IdP users**. A seed that invents passwords either
commits them (a leak) or discards them (an account nobody can sign in as). The
accounts are provisioned by the box's `infra/dev-stand/idp` converge; the seed
asserts they exist by requiring their subject ids in the environment and refuses
to run otherwise, naming every missing variable at once.

| Catalogue key           | Username                                        | `users.role`     | Email verified | MFA at IdP | Subject id                                 | Password                                      |
| ----------------------- | ----------------------------------------------- | ---------------- | -------------- | ---------- | ------------------------------------------ | --------------------------------------------- |
| `doctorUnverified`      | `golden.doctor.unverified@example.test`         | `doctor_guest`   | no             | no         | `DS_GOLDEN_SUB_DOCTOR_UNVERIFIED`          | `DS_GOLDEN_PASSWORD_DOCTOR_UNVERIFIED`        |
| `doctorVerified`        | `golden.doctor.verified@example.test`           | `doctor_guest`   | yes            | no         | `DS_GOLDEN_SUB_DOCTOR_VERIFIED`            | `DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED`          |
| `doctorMfa`             | `golden.doctor.mfa@example.test`                | `doctor_guest`   | yes            | yes        | `DS_GOLDEN_SUB_DOCTOR_MFA`                 | `DS_GOLDEN_PASSWORD_DOCTOR_MFA`               |
| `doctorDeleted`         | `golden.doctor.deleted@example.test`            | `doctor_guest`   | yes            | no         | `DS_GOLDEN_SUB_DOCTOR_DELETED`             | `DS_GOLDEN_PASSWORD_DOCTOR_DELETED`           |
| `admin`                 | `golden.admin@example.test`                     | `platform_admin` | yes            | yes        | `DS_GOLDEN_SUB_ADMIN`                      | `DS_GOLDEN_PASSWORD_ADMIN`                    |
| `doctorVerifiedW1`…`W5` | `golden.doctor.verified.w1@example.test` … `w5` | `doctor_guest`   | yes            | no         | `DS_GOLDEN_SUB_DOCTOR_VERIFIED_W1` … `_W5` | `DS_GOLDEN_PASSWORD_DOCTOR_VERIFIED` (shared) |

**Worker pool (#2805).** The regression suite runs on parallel Playwright workers,
and a golden account two workers sign in as at once is shared state (one worker's
logout revokes the other's session; one worker's reset request or sign-in code
lands in the other's inbox read). So the one golden doctor scenarios sign in as,
`doctorVerified`, exists once per worker: worker 0 is the account itself, workers
1–5 are `doctorVerifiedW1`…`W5` (`GOLDEN_WORKER_POOL_SIZE = 6` in `ids.ts`,
`golden.workerPool.verifiedCardiologist[parallelIndex]`). Each copy carries the
original's role, verified state, specialty, consents and five registrations, and
signs in with the SAME password variable — the pool adds subjects, never secrets.
`doctorMfa` and `admin` are not pooled: their second factor is enrolled in the
owner's authenticator, so no automated worker signs in as them.

Values live in the box environment only; nothing here is committed. The seed
reads the subject columns; the password variables are the scenario runner's
input (step 7) and are catalogued here so golden credentials have one home.

`doctorDeleted` has **no live IdP account** — the platform row is soft-deleted.
Its subject id is still declared because `users.zitadel_sub` is `NOT NULL` and
must stay stable across rebuilds; any stable opaque string does.

The `users.role` column above is mirrored at the IdP as a project GRANT, and
`ds-slot reset-identities` converges it alongside the password: a created account
is always granted its catalogue role, a live one only when its role keys drift.
An admin account that exists and signs in but holds no `platform_admin` grant is
a green converge and a failed walkthrough, which is why it is asserted and not
assumed.

MFA has no column. It is an IdP property, so the MFA-enrolled doctor's mirror row
is indistinguishable from a plain verified doctor — a scenario proves MFA by
signing in, not by reading `users`.

## Dataset catalogue

Addressed through the exported `golden` object (`packages/db/src/seed/golden/ids.ts`);
step 7's `route-params.ts` imports it. These names are a published contract.

Import it from the dedicated subpath, `import { golden } from "@ds/db/seed/golden"`.
It is deliberately absent from the `@ds/db` root barrel: the api imports that
barrel for the specialty book seed, and a staging fixture — accounts, events,
consent records — has no business in the production module graph.

| Path                                                 | Row                                                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `golden.doctors.unverified`                          | signed up, address unconfirmed                                                                                                                                           |
| `golden.doctors.verifiedCardiologist`                | the default doctor; primary specialty «Кардиология»                                                                                                                      |
| `golden.doctors.mfaEnrolled`                         | verified + second factor; primary specialty «Неврология»                                                                                                                 |
| `golden.doctors.deleted`                             | `record_status = 'retired'`, `deleted_at` stamped                                                                                                                        |
| `golden.admins.platform`                             | the `platform_admin`                                                                                                                                                     |
| `golden.experts.published` / `.draft`                | published expert (both live rooms, one upcoming, one cancelled, 12 past; curator of the school) / draft expert                                                           |
| `golden.projects.publishedSchool` / `.draft`         | published `school` / draft `media`                                                                                                                                       |
| `golden.projects.publishedNoResults`                 | published, NO result (030 EARS-17): off every public read; the admin mark «Не на сайте: нет результатов»                                                                 |
| `golden.experts.nameOnly`                            | published expert with a name and nothing else (031 EARS-2): no photo, role, text, эфир or project                                                                        |
| `golden.expertPage.cancelled`                        | `cancelled` after its publication, planned for `+10d` (`doctors`), with `golden.experts.published`                                                                       |
| `golden.partnerPage.full`                            | partner page (032 EARS-15): two roles, every field, 14 projects, 12 past эфиры on both storefronts, live, upcoming and cancelled ones, an expert known only from an эфир |
| `golden.partnerPage.volume`                          | 20 projects, 18 past эфиры, 21+ experts: every «Показать ещё» twice                                                                                                      |
| `golden.partnerPage.nameOnly`                        | a name and one role, nothing else                                                                                                                                        |
| `golden.partnerPage.noLogo` / `.logoHidden`          | no logo, one project / a stored logo that its display rule hides                                                                                                         |
| `golden.partnerPage.eventsOnly`                      | 3 past эфиры on both storefronts, no project                                                                                                                             |
| `golden.partnerPage.longName`                        | a name of 160 characters                                                                                                                                                 |
| `golden.partnerPage.nameHidden` / `.catalogueHidden` | no page (404): the name rule is off / «Скрыть из каталога партнёров», still the first partner of a project and an эфир                                                   |
| `golden.events.draft`                                | `draft`                                                                                                                                                                  |
| `golden.events.upcoming`                             | `published`, starts `+14d`, seats left — the registration happy path; a configured congress (046 intake settings, 044 venue)                                             |
| `golden.events.live`                                 | `live`, started `-15m`, `live_at` stamped, `stream_config` attached — the doctor storefront room (`doctors`)                                                             |
| `golden.events.academyLive`                          | same shape — the Academy room (`experts`)                                                                                                                                |
| `golden.events.hidden`                               | `hidden`                                                                                                                                                                 |
| `golden.events.pastWithRecording`                    | `ended` at `-30d`, carries the recordings below                                                                                                                          |
| `golden.events.archived`                             | `in_archive`, `origin = legacy`                                                                                                                                          |
| `golden.recordings.pastEdited`                       | published edited recording (poster + duration)                                                                                                                           |
| `golden.recordings.pastRawDraft`                     | draft raw recording — admin-only                                                                                                                                         |
| `golden.lessonEvents.passedPublished`                | `published` at `-3d`, never opened — a lesson shows it as passed (024 EARS-58)                                                                                           |
| `golden.lessonEvents.cancelled`                      | `cancelled` after its publication, planned for `+10d`, with a public text                                                                                                |
| `golden.lessonEvents.longTitle`                      | `published` offline seminar at `+21d` under a very long title                                                                                                            |
| `golden.lessonEvents.attended`                       | `ended` at `-20d`; the worker-pool doctors are registered and carry its `event-attended` fact (024 EARS-63)                                                              |
| `golden.lessonEvents.replaced`                       | `cancelled` after its publication, planned for `+12d`, with `replacement` marked in its place                                                                            |
| `golden.lessonEvents.replacement`                    | `published` at `+26d`, the replacement of `replaced`                                                                                                                     |
| `golden.registrations.*`                             | verified doctor on upcoming / live / academyLive / past; MFA doctor on live                                                                                              |

Every `golden.events.*` row except `live` is an Academy event (`audience =
experts`, kind «Эфир»): the Academy listing, archive and month view read only
`experts` events (012 EARS-29), and the Academy-host scenarios address these
rows. `golden.events.live` is the doctor storefront's named room (`doctors`,
kind «Вебинар») — its «Идёт сейчас» block (019 EARS-6) reads only `doctors` live
events — and `golden.events.academyLive` is the Academy's. Each carries a named
registrant. The doctor feed's other events are the volume half's `doctors` rows.

Identities are literal (`ids.ts`), never generated: a scenario compiled against
`golden.events.live.id` must address the same row in every slot and every
rebuild. Slugs are `golden-*`.

### The volume half

The named rows above prove that every state _exists_. They do not make a stand
look like the product, and a walk against one row per state cannot see a
pagination defect, an empty cell in a week view, a month view with a single
point, or a list that sorts fine at n=1. Production data never reaches the
staging box (152-ФЗ), so the **shape** of this dataset is the only substitute
for it.

`volume.ts` therefore appends a second half at every rebuild — same builder,
same pin, ordinals ≥ `GOLDEN_VOLUME_ORDINAL_BASE` (1000) in every id group, so
the named catalogue keeps its ids, its offsets and its position in each array.
`isGoldenVolumeUuid(id)` answers «is this a volume row?» from the id alone.

`golden.spec.ts` (#4172) walks every table of the schema and fails one that
holds no volume-half row unless the test's `EXEMPT` map names it with a reason
(reference books owned by migrations, technical and audit records, runtime
projections, records no page reads yet, and the 025 holds that wait for a
priced golden event, #4188).

#### The calendar rule

The dataset is not a list of эфиры with dates attached — it is a **season**, and
the season is what the rest of the numbers fall out of. `gridCells` anchors on
the МСК Monday of the pin's own week and lays down weeks **−28 … +18** around it
(a little over ten months, so the archive has depth and «Расписание» has four
months of future to page through). Inside each week:

| Day      | Эфиры                                                      | Time МСК                                                          |
| -------- | ---------------------------------------------------------- | ----------------------------------------------------------------- |
| Mon–Fri  | 2 or 3, on the running counter `[2, 3, 2, 3, 3, 2, 3]`     | `13:00`/`16:00` + `19:30`, or `11:00`/`13:00` + `18:00` + `19:30` |
| Saturday | 1, **every** week                                          | `11:00`                                                           |
| Sunday   | the «школа» — one week in four, nothing on the other three | `10:00`                                                           |

Seven cadence entries against five weekdays make the pattern drift instead of
stamping «Monday is always a two-эфир day» into the calendar, and the slot set
alternates on the day counter, so two neighbouring days never look like copies
of each other. Saturday is deliberately weekly rather than fortnightly: every
day the owner opens in «Расписание» has to carry something, and a fortnightly
Saturday leaves half of them blank — the defect the Stage-B walk of PR #2216
found.

Seven rows are appended after the grid, in a fixed order so no grid ordinal ever
moves: two `live` rooms (a grid cell is «live» for ninety minutes a week, and the
room happy path has to be reachable at _any_ pin) and one эфир later **today** —
its own schedule state, the badge and the countdown, and the row that keeps «этот
месяц» non-empty on a pin in the last hours of a month. After them come the four
эфиры of the **dense Academy day** (#3229): an expert marathon of `media`-project
(`audience = experts`) эфиры tomorrow at `10:00` · `12:00` · `14:00` · `16:00`
МСК — or later today when today is the month's last day — so the Academy month
view holds a day with more events than its three-pill cap and renders «+N ещё»
at any pin. The day lives in the month of the last seed run only: after the
month rolls over it is absent until the next `seed:golden` upsert (the slot
`main` converge re-seeds for every `main` commit that reaches the stage).

**State is a function of position, never of a quota.** A cell ahead of the pin is
`published` (with one `draft` and one `hidden` per future month, always on the
first slot of a day that carries two or three, so the doctor still sees a
published эфир there); a cell behind it is `ended`, and the oldest 35 % of the
past is `in_archive`. Seven ended эфиры in ten carry a recording; one recorded
эфир in thirteen is still a draft montage, so the доктор sees the same «запись
готовится» plaque either way. For the doctor recording journey (#4119),
`golden-volume-event-151` has two published RuTube cuts from the same broadcast.
When the grid does not generate its raw row, that row is appended so later
recording IDs retain their ordinals.

Every count in the table below is therefore an **output of the rule, not an
input**. Because the grid is anchored on the pin's own Monday, the outputs are
also pin-invariant: 696 событий at `2026-01-15T12:00:00.000Z` and 696 at every
other pin the suite replays, with only the per-state split breathing by a row or
two as the week boundary moves.

| Family                                    | Rows at the pin   | Shape                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `events`                                  | 696               | 261 `published` · 275 `ended` · 142 `in_archive` (`origin = legacy`, a published recording each) · 6 `draft` · 5 `hidden` · 4 `live` · 3 `cancelled`. 670 are volume rows and 26 are named, including the doctor congress for the oral submission journey, the six `golden.lessonEvents` (#4839, #4880) and the 12 of the expert page (#4827, `expert-page.ts`: 11 past on both storefronts, one of them without a recording, and the cancelled one). Volume formats are evenly mixed (225 `online` · 222 `offline` · 223 `hybrid`); 40 of the room-bound ones are sold out (`seats_left = 0`). 93 ended эфиры carry `recording_expected_by` — the dated «запись готовится» plaque — half of them still ahead of the pin, half deliberately overdue                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `files`                                   | 67                | the 34 portraits and the 33 partner logos («Media» below), each linked from its owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `experts`                                 | 35                | 32 volume + the 3 named, all but the draft `published` with `first_published_at`; each but `golden.experts.nameOnly` has a photo (`photo_file_id`, a committed portrait — «Media» below), a 2–3 sentence `bio`, `credentials` (степень / звание / категория), `affiliation` and `professional_role`; `golden-volume-expert-5` has equal role and credentials (031 EARS-2), `golden-volume-expert-1` three public projects and `golden.experts.published` one (031 EARS-7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `projects`                                | 23                | 12 volume + the 3 named + 8 of the partner page (#5006, `partner-page.ts`); `school` and `media` mixed, all published but `golden.projects.draft`, each with a description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `event_experts`                           | 1 923 (2–4/event) | co-prime strides over the expert list, deduped, positions 0…3; `program_role` `moderator` in position 1 with no caption (670 of the 693 events), otherwise `speaker` captioned `Спикер` / `Эксперт` (012 EARS-31) — a panel without a moderator is not the shape the page renders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `event_projects`                          | 1 007 (1–2/event) | co-prime strides over the project list, deduped                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `users`                                   | 423               | 13 volume doctors (8 verified · 3 unverified · 2 retired with `deleted_at` + `deactivated_at`) + the 10 named accounts (the 5 of the catalogue and the #2805 worker pool `doctorVerifiedW1`…`W5`) + 194 #4012 learners (`learning-results.ts`: verified non-login mirror rows holding results on the 30-module path) + 206 #5025 room viewers (`event-polls-volume.ts`: rows of the learners' shape, no result) — all `doctor_guest` except the one `platform_admin`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `registrations`                           | 1 227             | 15 to 40 per verified volume doctor, spread over the WHOLE season (past and future) on a prime stride, so «мои эфиры» paginates and holds a mixed history; the two IdP-backed named doctors hold 12 generated rows each on top of their catalogue ones, short enough to read on one screen, and the worker-pool doctors copy the verified doctor's five catalogue rows (25). 15 more (#4172) register the verified volume doctors the stride left out on the two volume congresses. 6 more (#4880) register the worker-pool doctors on `golden.lessonEvents.attended`. 800 more (#5025, `event-polls-volume.ts`) register the learners and the room viewers on the two poll events. 117 rows (9.5 %) are `retired` + `deleted_at` — the cancellation shape. Slots cover only `published`/`live`/`ended` эфиры (the product refuses a `draft` or `hidden` one), and `registered_at` falls after the HOLDER's own account was created and before both the эфир and «now»                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `event_recordings`                        | 445               | 323 `published` · 76 `draft` · 46 `retired`; 382 `edited` and 63 `raw`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `stream_config`                           | 189               | one per эфир that has a room to configure — the live ones and the recorded ended ones; never on a `legacy` archive row                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `congress_submission_settings`            | 4                 | upcoming Academy event and doctor congress (046 EARS-1), both with the first-author rule off; #4172 adds two offline volume эфиры of the doctor storefront at fixed grid ordinals (`congress-volume.ts`) — one a few days behind the pin, one five to twelve days ahead, so the named doctor congress (+15 days) stays the configured event with the latest start, the doctor's congress section (046 EARS-1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `congress_submission_kind_settings`       | 9                 | oral, poster and abstract windows for the Academy fixture and an open oral window for the doctor congress (046 EARS-9); the past volume congress's oral + poster windows closed, the upcoming one's oral + poster open and abstracts announced (limit 3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `congress_submissions`                    | 12                | #4172, on the volume congresses only: the past one decided (5 `accepted` · 2 `rejected` · 1 `withdrawn`), the upcoming one in every pre-decision state (`submitted` · `in_review`) plus one decided each way; 9 oral · 3 poster                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `registration_attendance`                 | 6                 | #4172: the desk's day marks (044) on the past volume congress's registrations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `consent_records`                         | 1 328             | the same 3 purposes × every consenting doctor, volume, learner, room viewer and named alike, plus one `author-application-personal-data` consent per seeded application (033, captured with it)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `doctor_specialties`                      | 420               | one primary specialty per doctor, names from the closed Минздрав book                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `directions`                              | 43                | 40 `published` · 2 `draft` · 1 `retired` (`deleted_at` stamped) — the authored catalogue in `taxonomy.ts`, wide enough that the 118-name Минздрав book partitions over it, plus «Остеопатия» and «Мануальная терапия», the two directions with no эфиры (#2836, #2871)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `organisations`                           | 67                | the 14 volume ones: 11 `published` · 2 `draft` · 1 `retired` (the 012 partners, absorbed by 032 migration 0054); two of them deliberately carry no `website_url` — «организация без сайта» is a rendered state of its own — and every one has a logo (`logo_file_id`, «Media» below); + the 9 `golden.partnerPage.*` (#5006), all `published`, 4 with a logo; + 44 of the partners catalogue (#5007, `partners-catalogue.ts`), all `published`, 15 with a logo, linked to no project or эфир: the catalogue shows 62                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `organisation_role_assignments`           | 71                | one per volume organisation: the «Инвестор» role, as migration 0054 gives every former partner; 10 of the partner page over all four roles, two of them on `golden.partnerPage.full`; 47 of the partners catalogue over all four roles, three organisations holding two. The role book itself (`organisation_roles`: «Инвестор», «Клиническая площадка», «Образовательный лицензиат», «Профессиональная ассоциация») is written by migrations 0054 and 0098, not by the golden seed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `direction_specialties`                   | 132               | 126 `active` · 6 `retired`; a partition of the whole Минздрав book over the published directions, plus additive extras, so every specialty a doctor can pick resolves to a direction — «Остеопатия» and «Мануальная терапия» moved out of the partition into empty directions of their own (#2836, #2871)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `direction_adjacency`                     | 81                | 79 `active` · 2 `retired`; 40 `related` · 35 `interdisciplinary` · 6 `subdiscipline`, weights 38–90. Directed and loop-free, one authored edge per ordered pair — «Targeting» below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `event_directions`                        | 2 016             | 1 987 `active` · 29 `retired`; 1–3 directions per эфир, walked two per эфир so that every published direction leads to an upcoming published эфир inside every 14-day feed window at any pin                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `project_experts`                         | 69                | 66 `active` · 3 `retired`; 23 `curator` (exactly one active curator per project) · 46 `member`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `project_organisations`                   | 70                | 68 `active` · 2 `retired`; 23 `is_primary` — at most one per project — and 47 secondary; `golden.partnerPage.full` and `.volume` are secondary on 6 and 12 of the volume projects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `project_results`                         | 42                | 030 EARS-2: two ordered results (positions 0–1) on every published project but `publishedNoResults` — a `school` gets Школа + Курс (16 each), a `media` project Подкаст + Событие (5 each); kinds are migration 0055's seed rows; no storefront link (the editor refuses a link off the stand's own `DOCTOR_PUBLIC_ORIGIN`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `materials`                               | 21                | 048 EARS-11: `golden.materials.published` — one `published` news item (no expert, no partner, no cover) whose body exercises the 048 allowlist: paragraph, heading, bullet list, bold, italic, link; the address the stage route walk resolves `/materials/[slug]` to. #4172 (`feed-volume.ts`): 20 volume materials — 12 news · 8 expert columns, 2 of them `draft`; #4192: every third (7) carries a cover under the key the cover upload writes (`materials/covers/<id>-<sha256[:32]>.webp`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `feed_entries`                            | 233               | 048 EARS-4: each published material's `academy` card, as the own-materials feed source writes it (`published_at` = the material's `first_published_at`, both set-once on a re-run; `image_ref` = the cover) — 19; and 192 `telegram` post cards (048 slice 2) as the webhook writes them — 45 per working channel, each channel with its own topics so no two visible cards share a text (#4192), an album as one card, the switched-off source's 12 cards `source_off` (EARS-22). 22 `vk` cards (048 slice 3, #4004) of the one bound VK community — 18 wall posts and 4 VK Видео videos, one post removed in VK (`removed_at`, «Удалён в VK»), no preview (a slot has no VK). 199 cards are visible: the rail's extreme volume (VK joins the rail with #4006). #4192: 125 posts carry a settled preview as `TelegramPreviewService` leaves it (`feed-previews/<entry>/<sha256>.webp`, `preview_state = done`, the Telegram file ids) — about half photos, a sixth videos with `duration_seconds`; the rest stay text-only                                                                                                                                                                                                                                                                                                                                                                                                             |
| `feed_sources`                            | 7                 | #4172/#4192: connected Telegram channels — 4 `ok`, 1 `unchecked` (no chat id yet), 1 `failing` and switched off with its reason — and one VK community `ok`, bound (`vk_group_id`, `vk_last_event_at`, #4004); `telegram_chat_id` is a bigint                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `feed_entry_messages`                     | 202               | #4172: the Telegram message ids behind the post cards — one per post, every part of an album (EARS-27)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `feed_entry_vk_objects`                   | 22                | #4004: the VK object ids behind the VK cards — one per wall post or video (EARS-43)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `learning_schools`                        | 7                 | 024 (#4059): `golden.learning.school` — the cardiology school of `golden.experts.published` in `golden.projects.publishedSchool`; `draft`, as the admin school create leaves a school until its publish (`POST /v1/admin/learning/schools/{id}/publish`, 023 EARS-26). 023 (#4164, `learning-volume.ts`): four published schools with 3 / 22 / 62 / 200 courses. #4172 (`learning-path-volume.ts`): `golden-school-clinical-cardiology`, published, with the two long paths, led by the first volume expert (one school per direction and lead expert, `learning_schools_direction_expert_key`). #4019 (`learning-soon-volume.ts`): `golden-school-heart-failure`, published with a `soon_note` and no course — the «Скоро» school (023 EARS-6)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `learning_school_interests`               | 62                | #4019: the «скоро» school's interests (023 EARS-7) from the non-login learners — every seventh `withdrawn`, none `notified_at`; the worker-pool doctors hold none, so a drive starts from the capture                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `learning_lesson_ratings`                 | 454               | 024 EARS-23 (#4013, `learning-feedback.ts`): about two in three of the lessons each learner passed on the 30-module path, one to five stars; the worker-pool doctors hold none, so a drive starts from an unrated lesson                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `learning_feedback`                       | 287               | 024 EARS-23 (#4013): 3 / 22 / 62 / 200 rows on the partner downloads of four long-path lessons (`GOLDEN_PARTNER_STEPS`), each from a doctor who opened that download                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `learning_reviews`                        | 263               | 023 EARS-18…EARS-20 (#4021, `learning-reviews.ts`): 2 / 26 / 0 / 200 `published` reviews on the volume schools in their order (`GOLDEN_REVIEW_SCHOOLS`), 25 `pending` in the staff queue, 10 `rejected`; each from a learner who has done the course; the worker-pool doctors have done a course of the second and the third volume school and hold none, so a drive starts there from the open form (on the fourth their finished course still waits for a required event). Four in five learners get a city, only where the GAR loader has filled `settlements`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `learning_courses`                        | 292               | 024: `golden.learning.course` (`golden-course-path`), `published` — the address the stage route walk resolves `/courses/[courseSlug]` to, and the `live/doctor/learning` leg's `E2E_LEARNING_COURSE_SLUG`; + 287 school-volume courses (#4164) + the two long paths `golden-course-clinical-cardiology-12` / `-30` (#4172) + `golden-course-question-formats` (#4272, 024 EARS-34: one module, one lesson «Форматы вопросов», its exit test the course's only step, so a fresh doctor opens it at once) + `golden-course-content-steps` (#4013, `learning-content-steps.ts`: the card and clinical-case steps, in free order), all `published`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `learning_modules` / `learning_lessons`   | 333 / 1 099       | 024: two modules, one published lesson each — lesson 1 = video (youtube, 60 s) → download → exit test, lesson 2 = video → exit test; the walk opens lesson 1's video step. #4164: one module of one to six lessons per school-volume course (287 / 989). #4172: the long paths — 12 modules / 30 lessons and 30 modules / 75 lessons, two or three lessons a module (42 / 105). #4272: the format course's one module and lesson (1 / 1). #4013: the content-steps course's one module of two lessons, the scenario lesson and the volume lesson (1 / 2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `learning_lesson_events`                  | 114               | 024 EARS-56 (#4839, `learning-lesson-events.ts`): 106 `optional` and 8 `required`, on 41 of the 105 long-path lessons and one of a school course. `GOLDEN_LESSON_EVENT_DEMO` names the lessons of `golden-course-clinical-cardiology-12` that show the states, as module.lesson position: 1.1 an upcoming webinar, the seminar with the long title, a past webinar with a recording; 1.2 the live room; 2.1 none; 2.2 the offline congress; 2.3 twelve, past and upcoming; 3.1 a draft, a hidden and an experts-only event — none for doctors, a reason each in the admin; 3.2 a passed `published` one and a cancelled one. `GOLDEN_REQUIRED_EVENT_DEMO` (024 EARS-62…EARS-64, #4880) shows the required ones in module 4, whose lessons the worker-pool doctors have finished: 4.1 one ahead, one attended and an optional one; 4.2 one missed with nothing in its place, one missed with a substitute ahead; 4.3 one cancelled without a replacement, one cancelled with a replacement. `GOLDEN_REQUIRED_EVENT_LEFT` puts one required event ahead into the last lesson of `golden-course-therapy-5`: the same doctors have every lesson there done, so the course waits for that event alone. No row shows an event left on air after its planned end (EARS-65): a stuck `live` event would also stand in the live blocks of both storefronts. The other lessons carry none, one or three, and one of the 30-module path carries 22 |
| `learning_steps` / `learning_tests`       | 2 260 / 109       | 024: as `createStep` writes them — a test step keeps `{ kind }`, its questions are rows; the download's `media_ref` is the golden memo PDF (Media) — 5 / 2, and lesson 2's test-out test, no step of it, keyed by the lesson (024 EARS-20, #4014: 0 / 1). #4164: download then video per lesson (1 975 / 0). #4172: video, the memo download on every other lesson, an exit test closing every lesson — 78 steps on the 12-module path, 195 on the 30-module one (273 / 105). #4272: the format lesson's one exit test (1 / 1). #4013: cards → clinical case → video in each of the two lessons — 5 cards and 4 stages in the first, 30 cards and 20 stages under long titles in the second (6 / 0)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `learning_questions` / `learning_options` | 222 / 442         | two questions per exit test, «Верно» the right option — 4 / 8 on the named course and 2 / 4 on its lesson 2's test-out test, 210 / 420 on the long paths; #4272: the format test's six questions, one per format (choice · multi · statement · order · match · image-choice), each with its explanation (`corrective_text`), the statement's `statement_true`, the order items and match pairs in `learning_question_items` / `learning_question_pairs` (4 / 3), and the image-choice image a committed golden picture (`media/feed/photo-1.webp`) with its alt text under the admin upload's key `learning/questions/<question id>-<sha256[:32]>.webp`, which the media plan uploads (6 / 10)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `learning_rule_layers`                    | 292               | 024: the course layer «Путь (Duolingo)» applied — values and `applied_preset_id` read from the preset row migration 0065 inserts, as `applyPreset` writes them; + 291 own-value course layers (`GOLDEN_VOLUME_COURSE_RULES`) on the school volumes, the long paths, the format course and the content-steps course (this one adds `order: "free"`, #4013), which make their lessons publishable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `learning_facts`                          | 2 633             | 023 (#4164): the verified golden doctor's and its worker-pool copies' facts on the 22 / 62 / 200 schools — «Вы учитесь», «Продолжить — урок N →», «Завершено»; 024 (#4012, `learning-results.ts`): the long-path results as `recordFact` / `submitAttempt` write them — the worker pool through modules 1–4 of the 12-module path (10 lessons, a third at 50 %), 200 doctors through 2–5 lessons of the 30-module path; 6 `event-attended` facts (#4880), one per worker-pool doctor on `golden.lessonEvents.attended`, which name the event and no step; 437 of learners who finished the courses they review (#4021)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `learning_attempts`                       | 760               | 024 (#4012): one submitted attempt per passed long-path lesson, graded on its two exit questions — 50 % or 100 %, both passing the paths' 50 % pass mark; a raise to 80 % with «Потребовать заново» re-judges 3 lessons of each worker-pool doctor on the 12-module path and all 200 doctors on the 30-module path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `learning_node_status`                    | 60 926            | 024 (#4012): the `project()` projection those facts leave, one row per item of each result holder's course, each caused by the fact that last moved it — the diff a rule change recomputes against                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `learning_rule_changes`                   | 1                 | 024 EARS-31 (#4012): the golden admin's past 40 → 50 % «Сохранить пройденное» raise on the 30-module path, after its results — recomputed, and moving no status (every score ≥ 50 %), so the owner's live raise is the first change a doctor sees                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `points_accounts`                         | 204               | #4172 (`points-ledger.ts`): one 025 person account per doctor holding an accrual — the 6 worker-pool cardiologists, 4 of the 8 verified volume doctors and the 194 #4012 learners (their long-path completions); every other doctor holds none (reads zero, EARS-1). Opened by `seed.ts` before the plan; an existing account keeps its id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `points_facts` / `points_posting_keys`    | 1 696 / 3 382     | the engine's journal row per producer fact (`starter-bonus:<person>`, `learning:<type>:<person>:<item>`) with the trace of every rule its type triggers, and one posting key per applied rule (`<fact>#<rule>`, its `oncePer` dedupe key)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `points_postings`                         | 3 937             | issuance → person `accrual:<denomination>` legs under the rule versions the database holds: 260 Pul (+27 Bre, 3 Con) on each worker-pool cardiologist — the starter bonus and the completions of its `learning_facts` — 20 Pul on each other holder, plus the lesson and the module of each course a reviewer finished (#4021). A fact the ledger already records (event id or dedupe key) is skipped, so a re-seed at another pin adds no posting                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `applications`                            | 70                | 033 (#4030, `applications-volume.ts`): the admin «Заявки» queue, more than three default pages — 62 of the author kind, filed by volume doctors and learners, some more than once; 10 `new` · 14 `in_review` · 38 `closed` (accepted / declined, and 4 purge expiries submitted over a year ago); team notices `sent` / `failed` / `skipped` / `pending`; 3 erased tombstones — two with the retired doctors' accounts (one still in review), one on request. 8 of the `support` kind (#4613), as the old platform's import writes them: two years old, 3 `new` · 5 `closed`, half with an account, no consent, `imported` / `not_applicable` notices. Nothing is due for the daily purge at the pin: it never reaches the support kind                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `application_notes`                       | 49                | the golden admin's team notes on most reviewed applications; an erased application's notes carry the `[стёрто]` sentinel                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `message_log`                             | 200               | ADR-0016 design §2.22 (#4613, `message-log-volume.ts`): messages to the volume doctors and learners — sent through each provider, every failure class, SMS codes that stay `queued`, and 40 carried history rows older than the first monthly partition. Replaced on every run: `sent_at` moves with «now» and is part of the key                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `event_polls`                             | 9                 | 052 (#5025, `event-polls-volume.ts`): five polls of `golden.events.live`, which shows viewers its number of participants, and four of `golden.events.pastWithRecording`, which hides it. Each event holds a draft and closed polls of both kinds; the live one also an open poll without a limit, a closed poll with no votes and one with 10 long options. Closed by staff, by the deadline and by the end of the event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `event_poll_options`                      | 39                | #5025: 3 to 10 per poll, positions from 0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `event_poll_votes`                        | 1 394             | #5025: one per voter and poll, 143 to 336 on a poll that has votes, each from a doctor with an active registration, received while the poll was open; the login doctors have none, so a drive can vote                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `event_poll_vote_options`                 | 2 462             | #5025: one option per vote for «Один ответ», one or more for «Несколько ответов»                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `event_programme_files`                   | 616               | #4610: one link per event with a programme PDF, at position 1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `programme_days`                          | 1                 | #4610 (`event-programme.ts`): the programme of the upcoming volume congress                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `programme_sections`                      | 2                 | #4610: two sections of that day                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `programme_talks`                         | 4                 | #4610: two per section; the last one has no end and no speaker                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `programme_section_moderators`            | 2                 | #4610: experts of that event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `programme_talk_speakers`                 | 5                 | #4610: experts of that event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Design rules this half obeys, each locked by a `#2213:` test in `golden.spec.ts`:

1. **Append, never renumber.** A scenario compiled against a named id sees
   exactly what it saw before the volume half existed.
2. **Deterministic without a random source.** No `Math.random`, no faker, no
   `new Date()` — rows are index-driven plans over curated literal lists and
   every instant is `shiftFromNow(now, …)`. Same pin ⇒ same bytes.
3. **Product-like text.** Russian titles, names and specialties from a curated
   programme. «Event 17» would make an operator walk unreadable and would hide
   the text-length problems a real catalogue has. The banks live in
   `content.ts`: 133 titles across 14 specialties of the Минздрав book, 6
   paragraphs per specialty plus 8 shared format/НМО paragraphs, 32 expert
   specs and 12 projects. `composeDescription(i, specialty)` assembles 3–5
   paragraphs (101–247 words per эфир) from those banks by index alone, so
   neighbouring cards never repeat and no description is a single line — the
   shape PR #2216 was rejected for. `durationMin` is not invented either: it is
   the sum of the эфир's own programme (115–185 min), so the card, the page and
   the downloadable programme agree.
4. **Floors under a shape, not censuses.** The calendar rule above is the
   decision; the tests pin floors _under_ it and replay them at several pins
   rather than counting rows once — every day of the season carries an эфир, no
   future non-Sunday day is without a `published` one, the season total stays in
   the same band whatever weekday the seed runs on, every lifecycle state is
   derived from the timeline, every verified volume doctor holds 15 to 40
   эфиров, about a tenth of the roster is cancelled. Add rows freely; raising a
   floor means adding the rows _and_ the assertion in the same PR, never
   relaxing one.
5. **No IdP account.** Volume doctors carry a synthetic
   `zitadel_sub = golden-volume-<ordinal>` and exist to populate rosters, lists
   and admin tables. Only a doctor a scenario signs _in_ as needs a real
   Zitadel account, and those are the five named ones above — so `volume.ts`
   never touches `idp.ts` or the box's provisioning path.
6. **Only shapes the product itself can produce.** The dataset is a substitute
   for production data, so it never holds a row the platform would refuse to
   write: an `in_archive` эфир always carries a published recording (014
   EARS-25 offers that transition only then), `recording_expected_by` is set on
   exactly the ended эфиры with no published recording — the only rows where the
   dated «запись готовится» plaque is projected, half of them still ahead of the
   pin and half already overdue — and a registration exists only on an эфир a
   doctor could have registered for, always before it started.
7. **Set-once instants stay set-once.** The volume half multiplies the rows
   carrying `first_published_at`; the upsert still writes it on insert and never
   on update, or the `taxonomy_first_published_at_set_once` trigger rolls the
   whole re-seed back.

### Targeting

Rows in seven families do not make a doctor's feed non-empty by themselves. What
does is the CHAIN: a doctor picks a specialty from the closed Минздрав book, the
book resolves to a direction, and the direction resolves to эфиры. Break any
link and the walkthrough lands on an empty feed while every count above still
looks healthy — which is exactly the failure #2213 was opened for.

So the chain is authored as an invariant rather than as data that happens to
line up, and a `#2213:` test in `golden.spec.ts` locks each step:

1. **Every specialty of the book links to a published direction.** The 118
   `Раздел I` names are PARTITIONED over the 38 published directions in
   `taxonomy.ts` (each name in exactly one direction), and the extras add to
   that partition instead of replacing part of it. A specialty the partition
   missed would be a doctor whose own profile leads nowhere. The exceptions
   are deliberate and named (#2836, #2871 below): `GOLDEN_EMPTY_SPECIALTY` («Остеопатия») was
   moved out of «Реабилитация и физиотерапия» — that link is retired — into a
   39th published direction of its own, `GOLDEN_EMPTY_DIRECTION`, appended last
   to `GOLDEN_DIRECTIONS` so no earlier row is re-identified.
2. **Every published direction leads to an upcoming published эфир INSIDE
   EVERY 14-DAY FEED HORIZON.** The `event_directions` walk is a contiguous
   `upcomingCounter % 38` sweep over the published directions, TWO directions
   per эфир, so the 38-direction cycle closes every 19 эфиров (about ten days)
   — inside any 14-day window, at any pin, not only at the authored one (a
   density bar; the doctor feed itself pages by event count, 019 LD-2). One direction per эфир
   closed the cycle only every ~19 days and left a third of the specialties
   with an empty first window. This is the invariant that makes «pick any
   specialty ⇒ a non-empty feed» true rather than likely; the test replays it
   over every window of the season — for every specialty but the named empty
   one. The walk never reaches `GOLDEN_EMPTY_DIRECTION` (it is outside
   `GOLDEN_PUBLISHED_DIRECTIONS`), so «Остеопатия» is the real «в вашей
   специальности пока ничего нет» case of 019 EARS-9, and its managed adjacency
   (`GOLDEN_EMPTY_DIRECTION_ADJACENCY`: реабилитация, неврология, травматология)
   leads to directions that do carry upcoming эфиры — so its default «Моя и
   смежные» is NOT empty and the 019 LD-9 fall-back does not fire for it. A
   `#2836:` test locks both halves; the specialty is outside the fourteen the
   volume titles name. The LD-9 fall-back itself (#2871) needs a specialty whose
   «Моя и смежные» is empty: `GOLDEN_EMPTY_SCOPE_SPECIALTY` («Мануальная
   терапия») moved out of «Реабилитация и физиотерапия» the same way into
   `GOLDEN_EMPTY_SCOPE_DIRECTION`, appended after «Остеопатия», whose single
   managed edge (`GOLDEN_EMPTY_SCOPE_DIRECTION_ADJACENCY`) leads to «Остеопатия»
   — no эфиры on either side. A `#2871:` test locks it.
3. **Adjacency is a directed, loop-free graph with one authored edge per ordered
   pair.** 81 edges, `related` / `interdisciplinary` / `subdiscipline`, weighted
   38–90, and every published direction is touched by at least one — so the
   «смежные направления» surface has something to show wherever the doctor
   enters it, and a recommendation walk cannot cycle.

The seed order follows the chain: `directions` and `organisations` are written
before `events`, and every link table (`organisation_role_assignments`,
`direction_specialties`, `direction_adjacency`, `event_directions`,
`project_experts`, `project_organisations`) after both of its parents; `project_results`
follows, conflicting on its `(project_id, position)` slot because the result
editor replaces a set with fresh ids. `materials` and then `feed_entries` close
the order; a card conflicts on its `(source_platform, source_ref)` key, because an
unpublish → publish on a stand re-creates it with a fresh id. `resolveDirectionSpecialtyRows` maps the authored specialty NAMES onto
the seeded book's ids and fails loudly on a name the book does not carry — a
link table silently short of rows is the empty feed again, one level down.

### Media

A catalogue of эфиры without a single speaker photo and without a single
programme is not the product: the doctor page renders a portrait next to every
speaker and a «Скачать программу» download when the event has a programme file.
Rows alone cannot make those surfaces real, so the seed writes objects too.

| Key                                           | Content type      | Count | Source                                                                |
| --------------------------------------------- | ----------------- | ----- | --------------------------------------------------------------------- |
| `golden/experts/<ordinal>.webp`               | `image/webp`      | 34    | committed file, `media/portraits/<ordinal>.webp`                      |
| `golden/events/<ordinal>/programme.pdf`       | `application/pdf` | 616   | rendered at seed time from the эфир's own rows                        |
| `golden/partners/<ordinal>.svg`               | `image/svg+xml`   | 33    | generated wordmark, from the partner's own title                      |
| `golden/learning/memo.pdf`                    | `application/pdf` | 1     | the golden course's download, built from text (`goldenCourseMemoPdf`) |
| `learning/cards/<card id>-<sha256[:32]>.webp` | `image/webp`      | 5     | committed file, a `media/feed/` image on a card (#4013)               |
| `materials/covers/<id>-<sha256[:32]>.webp`    | `image/webp`      | 7     | committed file, `media/feed/cover-<n>.webp` (#4192)                   |
| `feed-previews/<entry id>/<sha256>.webp`      | `image/webp`      | 125   | committed file, `media/feed/{photo,video}-<n>.webp` (#4192)           |

`<ordinal>` is the same ordinal the row's UUID is derived from (`ids.ts`), so a
key is reconstructible from an id and nothing needs a lookup table. Both named
experts with a full profile get a portrait too; their ids, slugs and every other column stay
byte-identical.

Every portrait, logo and programme also has a `files` row (ADR-0016 design §2.21), made by
`goldenFileRows` from the object's bytes: content type, size, SHA-256. The
expert's `photo_file_id`, the organisation's `logo_file_id` and the event's
`event_programme_files` row link to it. The
step conflicts on `storage_key` and the link is looked up by that key, because a
persistent slot already holds these keys under ids the migration gave them.

**Portraits.** The 34 committed WebP files are **synthetic faces** produced by a
StyleGAN2-class generator (`thispersondoesnotexist.com`) — no real person, no
model release to chase, no stock licence to track. Each was normalised once, by
hand, to 512×512 WebP (`ffmpeg` + `libwebp`, quality 80, generator watermark
cropped before the resize) and is ≤25 KB; the whole set is well under a
megabyte. They are read with `fs.readFile` relative to `import.meta.url`, which
is correct because `seed:golden` always runs from source (`tsx
src/seed/golden/run.ts` inside the `migrate` one-shot). A consumer that ran a
compiled `dist` copy would get a loud `ENOENT` rather than a silent skip — the
right failure for a fixture that is supposed to be complete.

**Programmes.** Nothing is committed: each PDF is rendered at seed time by
`renderProgrammePdf` (`pdf-lib` + `@pdf-lib/fontkit`) over the two committed
Inter faces in `media/fonts/` (`Inter-Regular.ttf`, `Inter-SemiBold.ttf`, SIL
Open Font License 1.1, `OFL.txt` alongside them). The document is derived from
the эфир's own rows — title, date and time МСК, format, the timed sessions from
`programme.ts`, each named speaker with the role that row actually gives them, a
«Вопросы и ответы» block and the sponsoring project from the event's first
`event_projects` link — so a programme can never name a speaker the page does
not list. The bytes are deterministic: fixed `CreationDate` / `ModDate`, fixed
Producer and Creator, no generated `/ID`, fonts embedded unsubsetted. Two builds
at the same `GOLDEN_NOW` produce identical bytes; two builds at different pins
differ only in the dated lines. Coverage follows a pure ordinal rule — every
`published` / `live` / `ended` / `in_archive` volume эфир carries one except
every sixth upcoming one (616 of 657 eligible rows, ~94 %; 41 of the 252
upcoming эфиры are left without), which keeps the «программа готовится» plaque
on the page walkable at any pin. `draft` and `hidden` эфиры carry none.

**Partner logos.** Generated like the programmes, but pin-INVARIANT: a wordmark
is the partner's own title set on a brand field, and nothing in it moves with
«now». `renderPartnerLogoSvg` emits an inline SVG — a gradient chip carrying the
title's initials, the title itself, and a strapline — with the brand colour
derived from the row's ordinal (`hsl(ordinal × 37 mod 360, 62 %, 42 %)`,
converted to a HEX literal so the bytes carry no renderer-dependent colour
syntax; the ×37 step keeps two partners adjacent in the admin list off
neighbouring hues). Because the bytes cannot drift under a stable key, the plan
marks them `if-absent` the way it marks a committed portrait, so a slot bucket
cloned from the template does not re-upload every logo on every `slot up`.

**Feed images (#4192).** Material covers and Telegram post previews use the
keys the product writes them under — the cover upload's
`materials/covers/<request key>-<sha256[:32]>.webp` (the golden request key is
the material id) and `TelegramPreviewService`'s
`feed-previews/<entry id>/<sha256>.webp` — so a slot renders them through the
same signed-URL path as an uploaded cover or a copied preview. The 20 synthetic
1280×720 WebP images in `media/feed/` (10 announcement and lecture-hall photos,
4 video frames, 6 covers; ≤20 KB each) were rendered once from SVG with `sharp`
(quality 72) and committed; `GOLDEN_FEED_IMAGES` in `feed-volume.ts` pins each
file's SHA-256, and the media plan re-hashes the file and refuses a mismatch,
so a key can never name bytes other than its own. Bytes and keys are
pin-invariant, so the plan marks them `if-absent`. The #4172 post cards keep
their ids on their message ids: `feed_entry_messages` reference a card id with
no `ON UPDATE`, so a re-seed of a persistent slot must meet each #4172 card
under the id it was written with.

**Where the objects go.** `seedGolden(db, { media })` takes a
`GoldenMediaStore { exists, put }`; the unit suite injects
`createInMemoryGoldenMediaStore()`, and `run.ts` builds an S3 store from
`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET_UPLOADS`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`
(`S3_FORCE_PATH_STYLE` defaults on, for MinIO). A missing variable **refuses the
run** and names every missing one at once, exactly like the `DATABASE_URL`
check: there is no skip flag and no fake store on the production path, because a
seed that quietly wrote rows pointing at objects nobody uploaded is worse than a
seed that failed. The per-slot bucket and this environment are wired by #2223.

**Idempotency.** The plan is pure — a list of
`{key, contentType, bytes, refresh}` built from the dataset at the pin — and
each entry says how it is written, eight at a time:

- `refresh: "if-absent"` (the **portraits**) is PUT only when `exists()` reports
  the key absent. File and key both come from git, so an object already in the
  bucket is exactly the object the plan would upload, and a slot re-raise should
  not re-send thirty-four faces.
- `refresh: "always"` (the **programmes**) is PUT unconditionally. The key is
  ordinal-derived and therefore pin-invariant while the page is re-dated at
  every pin, so a skip-on-`exists` writer would leave the persistent `main` slot
  serving a programme dated at whatever pin first filled the bucket, disagreeing
  with its own эфир row for as long as the bucket lives.

So a re-seed re-renders every programme (it always matches the rows) and writes
0 portraits; `writeGoldenMedia` reports the two counts separately (`written` /
`skipped`) and `seed:golden` prints both. Because the bytes are pin-deterministic
the unconditional PUT is still a no-op change at an unchanged pin — the media
half keeps the same «a second run changes nothing observable» rule as the rows.
Media is written **before** the row transaction: a failed upload aborts the seed
with no rows referring to a missing object.

### Two recorded deviations

1. **«Legal documents» are stored as `consent_records`.** There is no
   legal-documents table: legal texts are Fumadocs pages (028), not rows, and
   what the database holds about them is the per-purpose acceptance. The golden
   dataset therefore pins the _acceptances_ — purposes
   `medical-worker-declaration`, `partner-data-sharing`,
   `marketing-communications` at version `2026-01`, for every consenting golden
   doctor. Those strings mirror `DOCTOR_REGISTER_CONSENT_PURPOSES` (021,
   `@ds/schemas`) and are duplicated rather than imported: `@ds/db` sits below
   `@ds/schemas`, and inverting that for three string literals would make the
   data layer depend on the contract layer.
2. **Doctor↔specialty links resolve at seed time.** `specialties_minzdrav.id` is
   owned by the 017 book seed, not by this dataset, so the golden dataset
   references specialties by _name_ and `resolveDoctorSpecialtyRows` maps them to
   ids during the seed. Pinning a specialty UUID here would make the golden seed
   own a value it does not produce — and a database seeded before the book ids
   became derivable still carries random ones. A name the book does not carry
   aborts the seed. The seed runs the (idempotent) book seed in its own
   transaction first, because a freshly migrated template has never booted the
   API that normally seeds it.

## Idempotency and the build

`seed:golden` writes the dataset inside **one** transaction, refreshing the
columns it owns except the set-once publication instants. Most rows upsert on
their fixed UUID. Some volume rows cannot: their id is a POSITION in the plan
while the logical row is a PAIRING the pin decides, so a later pin hands an
ordinal a pair another ordinal still holds and an id-keyed update walks into the
table's unique key instead. Those steps declare `replacesVolumeNamespace` in
`plan.ts`, and the executor replaces the seed-owned ordinal namespace of that id
group (ordinals ≥1000) before inserting the new plan — atomically, obsolete
ordinals included. Three steps declare it today:

| Step               | Id group | Unique key a re-pin would hit             | Why the pairing walks                                    |
| ------------------ | -------- | ----------------------------------------- | -------------------------------------------------------- |
| `event_directions` | `000f`   | `event_directions_pair_key`               | two direction slots walked per эфир, split by «upcoming» |
| `registrations`    | `0005`   | `registrations_user_id_event_id_unique`   | the eligible event pool changes with the pin             |
| `event_recordings` | `0006`   | `event_recordings_event_kind_active_uniq` | a running ordinal over the pin-dependent recorded эфиры  |

`event_programme_files` (#4610) declares it because which events publish a programme
changes with the pin: a link of the previous pin goes. It conflicts on
`(event_id, position)`, so a link the migration made takes the golden id.

`event_polls` (#5025) declares it for another reason: a tester closes the open
poll, opens the draft and votes, and a re-run puts the polls back whole. A poll
a tester created is a non-golden row and stays, with its options and votes. If it
is still open on a golden event, the seed closes it before it writes its own rows,
because an event holds one open poll (`event_polls_one_open_per_event`): at its
deadline if that has passed, otherwise at the moment of the run as `staff`. Open
polls of all other events are untouched.

Named catalogue ids sit BELOW ordinal 1000 and all non-golden rows carry no
golden UUID, so neither is inside the replaced range — product-created rows for
golden doctors survive a re-seed untouched. A conflicting non-golden pair fails
the transaction rather than overwriting it. A step may declare the property only
while every table referencing its rows is named in its `volumeNamespaceChildren`:
those children are deleted first, in plan order, for the replaced range alone
(retained children reference their parent `ON DELETE RESTRICT`, #1278). Today
the declared children are under two steps. Under `event_polls`: the votes'
options, the votes, then the options. Under `registrations`: `registration_attendance`
— the 044 per-day attendance marks (#2381) — and `congress_submissions` — the
046 submissions a registration holds (#2433); each is meaningless without the
registration the re-pin replaces, and rows on product-created registrations are
untouched. An
undeclared child FK would turn the replacement into a cascade or a `restrict`
failure, which is what the e2e regression asserts with a
`pg_constraint` query per table.

A second run under the same `GOLDEN_NOW` changes no dataset values. A later run
re-dates events and replaces those volume plans, while preserving set-once
publication instants. No reset is needed for persistent `main`. All-or-nothing:
a later failure rolls every replacement back with the rest of the seed.
Production never invokes this staging-only seed.

The database regression runs in the API's PostgreSQL-backed CI job:
`pnpm --filter @ds/api test test/scripts/golden-seed.e2e-spec.ts`. It executes the
source entry point, like `seed:golden`, so committed media assets resolve beside
the source. It seeds one database at pins one day apart, compares registrations
with a fresh later-pin seed, repeats the same pin, and checks that ordinary user
and registration rows survive. All test fixtures roll back.

`tools/staging/golden-db.mjs` never migrates in place. It builds
`ds_golden_next` beside the live template, and only after the migrate and the
seed both succeeded does it rotate `ds_golden → ds_golden_prev → dropped` and
`ds_golden_next → ds_golden`. One previous generation is kept. A failed build
leaves `ds_golden` serving the previous generation untouched.

## Drift rule (§9)

Two consecutive template builds **run under the same explicit `GOLDEN_NOW` pin**
must produce an empty `pg_dump --data-only` diff, over every table except the two
bookkeeping tables named below. Without a pin the two builds differ in exactly
the time-derived columns, which is now the intended behaviour — so the drift
check supplies one.

The seed step runs as a one-shot in the slot's `migrate` container (the box has
no host `pnpm`, §3 «Host runtime»), which is where the pin is injected:

```sh
PIN=2026-01-15T12:00:00.000Z
EXCL='--exclude-table=__drizzle_migrations --exclude-table=audit_ledger'
SEED="docker compose --profile migrate run --rm \
  -e DATABASE_URL=$DATABASE_URL_GOLDEN -e GOLDEN_NOW=$PIN migrate \
  pnpm --filter @ds/db run seed:golden"

$SEED
pg_dump --data-only --no-owner $EXCL "$DATABASE_URL_GOLDEN" > /tmp/golden-1.sql
$SEED
pg_dump --data-only --no-owner $EXCL "$DATABASE_URL_GOLDEN" > /tmp/golden-2.sql
diff /tmp/golden-1.sql /tmp/golden-2.sql   # must be empty
```

The comparison excludes exactly two tables — `__drizzle_migrations` and
`audit_ledger` — and no others. Neither holds dataset content: each records the
fact and the moment of a write, so its rows carry per-build ids and timestamps by
design. Every one of the 22 dataset tables is compared in full, column for
column. A non-empty diff under a fixed pin means something in the dataset read
the clock on its own, generated an id, or relied on a column default — fix the
dataset, never the diff.

### Why the rule holds on the specialty book too

`seed:golden` runs the 017 book seed itself, so `specialties_minzdrav` is part of
the template and part of the diff. Three properties keep it byte-identical:

- **Ids are derived, not random.** A freshly inserted book row takes
  `uuid_v5(namespace, code)` (`seed/specialty-id.ts`), so a build starting from an
  empty `ds_golden_next` produces the same `specialties_minzdrav.id` — and the
  same `doctor_specialties.specialty_id` — every time.
- **A conflict never rewrites an id.** The upsert's `ON CONFLICT (code)` branch
  sets `name`, `is_other`, `frequent_rank` and `updated_at` only. A live database
  that already handed out random ids keeps them, and every stored reference to a
  doctor's specialty stays valid; the derivation applies to fresh inserts alone.
- **Timestamps follow the golden «now».** `seedGolden` passes the resolved `now`
  to the book seed, so `created_at` / `updated_at` move with the run time — or
  with `GOLDEN_NOW` when one is pinned — like every other golden timestamp.
  Without that argument — the API boot path — the database clock still decides,
  exactly as before.

A re-seed of unchanged data therefore writes nothing at all: the frequent-rank
pre-clear skips rows that already hold the rank they are about to be given, and
the conflict branch moves `updated_at` only when `name`, `is_other` or
`frequent_rank` really differs from the stored row.

No column of any dataset table is excluded from the comparison. Scenarios must
still address specialties by code or name rather than by a hard-coded id: the id
belongs to the book seed, and a scenario that pins one would break on any
database whose book predates the derivation.

### `audit_ledger` — build bookkeeping, not dataset content

The dataset is written with `source: db-direct`, and the audit trigger records
every one of those inserts — the named catalogue and the volume half alike. Those ledger rows are _derived_: their whole payload
(`metadata.diff`, `metadata.pk`, `event_type`, `table`) is a function of the
golden rows and is byte-identical between builds. What is not identical is the
ledger's own write-provenance — `id`, `event_id`, `created_at` and
`metadata.txid` — because an audit row truthfully records _when a write actually
happened_, and pinning that would falsify the record.

The seed writes one ledger row itself (024 EARS-63, #4880): the
`event.replacement_marked` mark of `golden.lessonEvents.replaced`. The server
reads which event replaces which from the ledger alone, so without the row the
seeded pair would replace nothing. Its id and `created_at` are fixed and it is
insert-only with `ON CONFLICT DO NOTHING`, so a re-seed adds none.

So a raw two-build diff is empty on all 22 dataset tables and non-empty on
`audit_ledger` alone, in those four columns. `audit_ledger` sits in the same
class as `__drizzle_migrations`: bookkeeping about the build rather than fixture
content.

**The rule.** The drift comparison skips `audit_ledger`, exactly as it already
skips `__drizzle_migrations` — those two tables and no others. The golden build
does **not** truncate the ledger and does **not** disable the trigger: the ledger
stays a faithful record of the template build, and a cloned preview slot inherits
the seed's own audit rows. Those rows are expected, not drift. Excluding the
table from the diff is what keeps the rule honest — the alternative, pinning
`id` / `event_id` / `created_at` / `metadata.txid`, would falsify a record whose
only job is to say when a write really happened.
