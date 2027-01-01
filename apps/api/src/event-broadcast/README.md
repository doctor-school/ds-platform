# `event-broadcast` — the Kinescope broadcast of an event (007 EARS-29…EARS-34)

The platform creates the broadcast itself; nobody types its reference. Spec: 007 design,
«Amendment — 2026-12-30». The commands and endpoints are in `../events/`
(`kinescope-broadcast.*`), which owns the event and its stream; this module owns the record
`event_kinescope_broadcasts` and the calls to Kinescope. It is a module of its own because
the events module holds no scheduler (007 LD-2).

- `event-broadcast.service.ts` — the record, by the record-first rules of
  `../integrations/kinescope/record-first.ts`: committed before the call, looked up before a
  repeat, one pass at a time. `endWithEvent` runs inside the transaction of the close and
  of the cancellation (`EventsService.endOfEvent`); the calls go out after the commit. The
  read of the recordings (014 EARS-37, #4988) goes into `finishInKinescope`, between its
  two calls.
- `event-broadcast.sweep.ts` — every `KINESCOPE_RECONCILE_EVERY_MIN`: what is being created
  or finished, and late duplicates for 24 hours. It changes no state of an event.
- `event-broadcast.errors.ts` — the refusals, HTTP-agnostic.

Tests: `test/admin/kinescope-broadcast.e2e-spec.ts` over the fake port,
`test/admin/kinescope-ingest.e2e-spec.ts` over the HTTP double.
