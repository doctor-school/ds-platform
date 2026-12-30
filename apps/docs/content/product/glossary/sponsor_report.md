---
title: "sponsor report"
description: "The attendance report a sponsor receives after a webinar — in wave 1 a manual export of the outcomes of the doctors who attended; the automated «Отчёт партнёра V2» is wave 2."
lang: en
---

# sponsor report

**Bounded context:** webinars · **Canonical id:** `sponsor_report`

The **sponsor report** is the attendance report a `sponsor` receives after a
webinar: the identities of the registered doctors who attended, each with the
stored outcome of the registration — the accepted-heartbeat-covered,
browser-observed `presence_minutes`, whether the doctor attended and completed,
and the basis of the outcome (computed, migrated or corrected manually). A doctor
marked present at the desk is in it too, with no measured minutes at an event held
only in person. It does not prove physical attention.

In **wave 1** the report is a **manual export** of an ended event from the stored outcomes —
there is **no report UI** and no report-export button in either the room (006) or
the admin (007) (006 EARS-5; 007 Scope → Out of scope). An event that has not ended is refused.
The **automated** report — «Отчёт партнёра V2», with the auto-NMO accrual it builds
on — is a named **wave 2** vertical; wave 1 only **captures** the data those
verticals will consume (006 Scope → Out of scope). The exact V2 shape (columns /
joins) is a deferred wave-2 open question.

**Related terms:** presence_minutes, event_roster, sponsor, presence_heartbeat.

**Sources:** feature 006 requirements EARS-5 + Outcomes + Scope
(`apps/docs/content/specs/features/006-webinar-room/`); feature 007 Scope → Out of
scope (`apps/docs/content/specs/features/007-event-admin-minimal/`).
