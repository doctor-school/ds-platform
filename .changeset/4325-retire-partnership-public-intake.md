---
"@ds/api": major
"@ds/schemas": major
"@ds/api-client": major
"@ds/e2e": major
---

033 public partnership intake retired (#4325): since the 029 Academy home dropped its partnership form, `POST /v1/public/applications/partnership` had no client, so it now answers like an unknown route. The stored `partnership` rows, their admin views and the «Партнёрство» filter, and the one-off EARS-19 import stay as they are. The stage machinery that observed the intake is gone: the slot fixture, the stage-edge route, and the deploy `observe academy-partnership` verb.

**Breaking:**

- `@ds/api`: `POST /v1/public/applications/partnership` and the `"partnership"` bot-protection action are removed.
- `@ds/schemas`: `PartnershipRequestIntakeSchema`, `PartnershipRequestIntakeResultSchema` and their types are removed. The `partnership` payload, contact and consent exports stay.
- `@ds/api-client`: the generated operation for `POST /v1/public/applications/partnership` and its body and result types are removed.
- `@ds/e2e`: `readStagePartnershipObservation`, `stageAcademyAddress` and `stagePartnershipUnavailableOrigin` are removed, and `academy-partnership` is no longer a stage observation name.
