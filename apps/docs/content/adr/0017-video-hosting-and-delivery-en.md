---
title: "ADR-0017 — Video hosting and delivery: Kinescope serves, DS S3 keeps the masters [EN]"
description: "Recorded video for the doctor site and the app is served by Kinescope (HLS with an adaptive ladder, DRM, a player with a playback clock), while the master of every file stays in DS object storage. The editor uploads in the DS admin, the backend hands the master to Kinescope by URL, and only a doctor the platform vouches for can play it. Moving to another host means re-sending the masters."
lang: en
---

> **EN (this)** · **RU:** [`0017-video-hosting-and-delivery-ru.md`](./0017-video-hosting-and-delivery-ru.md)

# ADR-0017 — Video hosting and delivery: Kinescope serves, DS S3 keeps the masters

**Date:** 2026-12-08
**Status:** Accepted
**Related to:** [#4565](https://github.com/doctor-school/ds-platform/issues/4565) (provider choice and agreed shape, owner 2026-12-08); the first course to publish, [#4274](https://github.com/doctor-school/ds-platform/issues/4274); the silent-player defect that ruled out CDNvideo for lessons, [#4055](https://github.com/doctor-school/ds-platform/issues/4055)
**Resolves:** ADR-0015 OQ-4 (video hosting, transcoding and CDN vendor for the module path)
**Inherits:** ADR-0002 §8 (Timeweb Object Storage + CDN), ADR-0005 (React Native player, HLS egress, offline content), ADR-0009 (PD lifecycle), ADR-0011 (egress control plane), ADR-0016 (learning entities); feature specs 006 (provider abstraction for players) and 024 (the `video` step and `viewed.video.percent`)

---

## Context

The learning path (024) has `video` steps, and the content the platform has to carry is mostly video: the «Ортобиология» course of #4274 is already in the production admin as a draft and waits only for its lessons. Today a `video` step points at a stream provider from the 006 enum (`rutube | youtube | vk | cdnvideo`). None of them fits a sponsored medical course whose material DS must control:

- Rutube, VK and YouTube are public platforms: the video lives in someone else's catalogue under someone else's terms, and anyone with the link watches it.
- CDNvideo's hosted player reports no playback position (#4055), so `viewed.video.percent` can never be met and the step can never be done.

The requirements, as the owner set them on 2026-12-08:

1. **One host for the site and the app.** The app needs an HLS URL it can play natively (ADR-0005 §«A/V stream», the hard requirement on an HLS egress).
2. **Quality adapts to bandwidth.** The host transcodes on upload into an adaptive (ABR) ladder.
3. **DS keeps ownership of the material.** The host takes no licence beyond delivery, and the platform can leave it without losing a file.
4. **Only signed-in doctors watch.** A copied link or an embed on another site does not play.
5. **The player reports position and length**, so the 024 intake can grade a video step.

Candidates compared by the lead (#4565): Kinescope, Boomstream, Yandex Cloud Video, Rutube/VK, CDNvideo, self-hosting.

## Decision

### 1. Kinescope is the video host for recorded video

Kinescope transcodes, stores the delivery copies, serves HLS through its CDN and provides the web player, the React Native SDK and DRM (Widevine and FairPlay, plan «Супер»). It is added to the shared provider enum as **`kinescope`**, with the Kinescope video id as the provider-scoped reference. The enum is the one 006 defined and 024 and 014 already reuse, so every surface that plays a provider can play `kinescope`; this ADR moves the video of 024 onto it: the `video` step and the parts of an `interactive-series` step, which carry a source from the same enum. Live webinars (006) and event recordings (014) keep their providers until their own specs choose otherwise. **[Amended — A1: live broadcasts of 006 move to Kinescope; event recordings (014) stay as they are. A2: event recordings join as well.]**

### 2. The master lives in DS object storage; Kinescope holds a derived copy

- The editor uploads in the DS admin, inside the `video` step. The file goes **browser → DS object storage** (Timeweb S3, ADR-0002 §8) by a presigned multipart upload: the bytes never pass through the API.
- This object is the **master**. It is stored in the private bucket, is never published through the CDN, and outlives the Kinescope copy. **[Amended — A2: the same holds for the master of an event recording; the recording of a broadcast has a copy instead.]**
- The platform records, for every master, the object key, the size, the storage ETag (it identifies the stored object; it is not a hash of the content) and the state of its handoff to the host. Whatever Kinescope holds is reproducible from that record.
- **Leaving Kinescope** means sending the masters to the next host and rewriting the step sources. No file has to be fetched back from Kinescope. Kinescope's own storage of the originals can therefore be switched off (only on request to its support) once the costs warrant it.

### 3. Handoff by URL, recorded before it is sent

- The backend hands a master over with `POST uploader.kinescope.io/v2/video`, `X-Video-URL` set to a short-lived presigned GET of the master, `X-Parent-ID` set to the lesson's folder inside the platform's Kinescope project and `X-Video-Title` set to an id of the handoff. Inside the project the platform keeps a folder tree that mirrors the DS content tree (`Курсы / <school> / <course> / <module> / <lesson>`), created on demand, renamed as the content is and rebuilt under a new parent when the content moves, the old folders retired and never deleted; once a video's id is recorded it takes a readable title built from the lesson and step titles, the handoff id moving to its description (024 design §10.6). **[Amended — A2: the GET address lives as long as the handoff may take.]**
- **Kinescope has no idempotency key**: a retried POST creates a second video. So the platform writes the handoff record (`sending`) **before** the POST and moves it on only by evidence. A POST whose outcome is unknown (timeout, dropped connection) is never blindly repeated: the backend first looks in the project for a video titled with that handoff id, adopts it if present, and only then sends again. Duplicates are resolved deterministically: a recorded video id always wins; with none recorded, the earliest-created video with that title is adopted and its id recorded; every other video with that title is deleted. The reconciliation repeats the title search while the handoff is unfinished and for 24 hours after it is `done`, so a late duplicate is found and deleted.
- The source of the step becomes `kinescope` + video id only when Kinescope reports the video `done`. Until then the step shows the editor the handoff state, and it cannot be published.
- A failed fetch (`status: error`) is shown to the editor with a resend action; the master stays as it was.

### 4. Webhooks are a hint; the API is the truth

Kinescope webhooks (`media.update.status`) are **not signed**. The receiver, `POST /v1/integrations/kinescope/webhook` on the public API host, therefore treats the body only as a hint naming a video. It re-reads that video's status through the Kinescope API with the platform's token and acts only on what the API returns, for a video the platform has a handoff record for. Kinescope sends the HTTP Basic credentials configured on the account webhook; the receiver compares them in constant time and answers `401` on a mismatch, so noise is dropped before any API call, but correctness never rests on them. A periodic reconciliation of the handoffs still `sending` or `processing` covers a lost webhook. **[Amended — A1: no `live.*` webhook is registered.]**

### 5. Playback: Kinescope DRM plus a DS viewer check

- Every lesson video is DRM-protected. Encryption is switched on per Kinescope project in its settings (not through the API; only Kinescope support switches it off), and playback authorisation is configured per project — `PUT /v1/drm/auth/:project_id`, which overrides the workspace setting — to call that environment's API at `POST /v1/integrations/kinescope/drm-auth` in **`strict`** mode, with HTTP Basic credentials the endpoint also checks. Each environment configures its own project only; the workspace-level `PUT /v1/drm/auth` is never called. A local dev stand has no public callback URL, so its project stays unencrypted. Stage slots share one stage project whose callback is the stage main slot's API host, never a PR slot, reached through a stage-gate exemption for exactly the two Kinescope routes (024 design §10.5).
- When a doctor opens a step the platform already lets them see (the 024 gating), the API issues a **`drmauthtoken`**: a short-lived JWT signed by the platform, bound to the Kinescope video id and to an opaque playback id. It carries no PD — no name, email, phone or account id.
- Kinescope calls the endpoint with `{id, ip (/24), type, token, user_agent}`. The endpoint answers `200` only for the project's callback credentials, a valid signature, an unexpired token and a video id that matches; anything else is refused with `403`, and in `strict` mode only a `200` plays. **[Amended — A1: the same endpoint answers for `type: live`, where `id` is the event id.]**
- **Accepted cost:** the callback has a 5 s timeout and no cache, so starting playback depends on the platform API being up. A doctor who cannot reach the API cannot reach the lesson either, so this adds no new failure for the doctor; it is stated so that nobody adds a cache or a fail-open path to «fix» it.

### 6. Site and app players

- **Site:** the Kinescope IFrame API player. Its `TimeUpdate` event gives position and percent, and the media length comes from the player, as 024 requires for `viewed.video.percent`. The player is mounted through the shared player abstraction of 006, not as a host-specific embed.
- **App:** `@kinescope/react-native-kinescope-video`, or the video's HLS manifest (`hls_link`) in `react-native-video` (ADR-0005). Both take the video id or the HLS link plus the `drmAuthToken` the step read issues; the play manifest `master.m3u8` is served only with a valid `sign` (otherwise `403` / `410`), and the DRM check asks the platform's `drm-auth` route for either (OI-1). The app's sign-in plus that route is the whole mechanism, so the choice between the two players is technical and belongs to the mobile track.
- **Offline video in the app** (ADR-0005, v1 SHOULD) is offered by Kinescope's native SDKs, not by a browser (OI-2): on Android (Kotlin, Flutter) a background download of one quality with an offline Widevine licence; on iOS (Swift) a `.movpkg` download with a persistable FairPlay key, on a real device and with commercial DRM only; no extra fee on the «Супер» plan. React Native is not among those SDKs, so offline video in the Expo app depends on a native bridge or a confirmed React Native package; that is decided when the app's video work starts. Until then the app streams lessons.

### 7. Egress, ingress and secrets

- The integration is ADR-0011 **channel #13**: outbound to `api.kinescope.io` and `uploader.kinescope.io` from one typed client, inbound on the two routes above. What it may carry is fixed there.
- Kinescope receives no PD from the platform. As a CDN it sees the IP address and user agent of the viewer, the same as any CDN, and returns the /24 of that IP to the DRM callback; the platform does not store either.
- There is **one** Kinescope API token, and it is the production token; every environment uses it (`KINESCOPE_API_TOKEN`; dev keeps it in `~/.ds-platform/.env.local`). Environments are separated by Kinescope project: each hands over into, retitles, moves, describes and deletes only videos of its own project (`X-Parent-ID` a folder of it), writes only folders of that project and lists its own project. Production additionally lists, read-only, the workspace projects other than the stage and dev projects — the inventory sweep of ADR-0018 §7 — and never writes there. Each environment configures the DRM authorisation callback of its own project (§5). Webhooks (`/v1/webhooks`) belong to the account, not to a project, so only production registers the webhook, and no development or staging code path calls an account-wide setting; non-production environments learn handoff outcomes from the reconciliation. **[Amended — A1: each environment also has a live project of its own.]**
- The token reaches the api box through the API secret path on the owner's word, once the integration ships. The JWT signing key for `drmauthtoken` is its own secret, never the API token.

## Alternatives considered

- **Yandex Cloud Video.** Rejected: its terms (§4.2) take a worldwide, sublicensable licence to the content, including showing it to other customers and using it in advertising. That breaks requirement 3.
- **Rutube / VK.** Rejected: public platforms; requirement 4 cannot be met.
- **CDNvideo.** Rejected for lessons: its player reports no playback position (#4055), so requirement 5 fails.
- **Boomstream.** Compared and not chosen: Kinescope met every requirement with a documented API for import by URL, a player event for position and a React Native SDK; the owner picked it.
- **Self-hosting** (transcoding pipeline, own HLS packaging, DRM licence server, players). Rejected for now: traffic dominates the cost either way, while DRM, both players and the pipeline would become the platform's to build and run. Revisit at a steady load of tens of terabytes a month; the masters in DS storage keep that path open.
- **Upload straight to Kinescope from the browser.** Rejected: Kinescope would hold the only copy, which breaks requirement 3 and makes leaving it a download job.

## Consequences

### Positive

- The course of #4274 can be published with its videos, on the site and in the app, from one upload.
- The platform owns every master; the host is replaceable by re-sending files.
- Position and length come from the provider's player, so `viewed.video.percent` works as 024 specifies.
- A leaked link or a foreign embed does not play, on the site or in the app.

### Negative / costs

- A paid plan («Супер», for DRM) plus traffic, and the masters are stored twice while Kinescope keeps originals.
- Playback start depends on the platform API (§5).
- Unsigned webhooks and the missing idempotency key put the burden of correctness on the platform: a handoff record, a re-read and a reconciliation job.
- The one production token (§7) sits on every workstation and stage box and can list and delete production-project videos; project scoping is enforced only in code. Accepted by the owner: a leak or a code fault costs Kinescope copies, which the masters in DS storage restore by re-sending (§2).

### Downstream

- **Spec delta for 006 / 024** (#4565, step 2): the `kinescope` provider value, the admin upload and handoff states, the webhook and the DRM endpoints, the site player through the 006 abstraction.
- **ADR-0011 §2.2** gains channel #13 in this change.
- **ADR-0005** offline video for DRM-protected lessons rests on Kinescope's native SDKs (OI-2); the React Native route is decided when the app's video work starts.

## Open items (answered by Kinescope support, 2026-12-08)

- **OI-1 — resolved, 2026-12-08** (Kinescope support via the owner). The DRM authorisation check covers the HLS manifest and the mobile SDKs: the play manifest `master.m3u8` is served only with a valid `sign` (otherwise `403` / `410`); the mobile SDKs take the video id or the HLS link plus the `drmAuthToken`; Kinescope asks the platform, `200` allows and `403` refuses. The app's sign-in plus the platform's `drm-auth` route is the mechanism for both app players of §6.
- **OI-2 — resolved, 2026-12-08** (Kinescope support via the owner). Offline DRM playback comes from the native SDKs: Android (Kotlin, Flutter) downloads one quality in the background with an offline Widevine licence; iOS (Swift) downloads a `.movpkg` with a persistable FairPlay key, on a real device and with commercial DRM only. There is no offline playback in a browser, and the «Супер» plan charges nothing extra for it. Open: React Native is not covered, so offline video in the Expo app depends on a native bridge or a confirmed React Native package — decided when the app's video work starts (§6).
- **OI-3 — resolved, 2026-12-08** (Kinescope support via the owner). The download links of originals are presigned S3 URLs that live 60 minutes and can be requested again. It changes nothing here: the masters live in DS storage (§2), so no migration reads originals from Kinescope.

## Amendments

### A1 — Live broadcasts run on Kinescope (2026-12-30, #4987)

**Context.** Kinescope has served lesson video in production since December 2026. Broadcasts were left out of §1: they run mostly on CDNvideo, whose player tells the room nothing, and an operator pastes its address by hand. The owner decided on 2026-12-22 to move the broadcasts to Kinescope: no YouTube, everything is watched on our site. Two trial runs on 2026-12-30 with a synthetic signal showed how a Kinescope broadcast behaves; the measurements are on [#4987](https://github.com/doctor-school/ds-platform/issues/4987).

**Decision.**

- **Broadcasts join §1.** `kinescope` is a provider of a live event. The other providers stay as the way back, and the stream can be changed during a broadcast (007 EARS-32). Event recordings (014) are not part of this amendment; what happens to the recording of a broadcast is [#4988](https://github.com/doctor-school/ds-platform/issues/4988).
- **The platform creates the Kinescope event** on an operator's action, as a **recurring** one. A one-time event ends for good when the signal is lost for longer than the reconnect window, so a rehearsal would end the broadcast before it begins. The pattern of §3 applies: the record is written before the call, an unknown outcome is looked up by the creation id before it is repeated, duplicates are resolved the same way (007 EARS-29, EARS-30).
- **The stream key is a secret that the platform does not hold.** It is read from Kinescope when an operator asks to see it, and is not stored, logged or audited (007 EARS-31).
- **Only registered viewers play it: §5 applies.** The room read, behind the gate of 006, issues the `drmauthtoken` bound to the event id. The event is created with viewer protection on, so Kinescope asks the same `drm-auth` endpoint with `type: live` and the event id. For a broadcast the endpoint has one condition more: an event that is `live` must have this Kinescope event as its stream at that moment, otherwise the answer is `403`. For lessons it still decides from the request alone. The recording of a broadcast is asked about as `type: vod` with its own video id, so a broadcast token does not open it.
- **A broadcast token has its own lifetime, 12 hours by default.** Kinescope documents that it asks the endpoint again when the encryption key changes during a live broadcast, so the 15 minutes of a lesson token would stop every viewer. The cost: a token that is passed on works for others too, but only while this broadcast is on. The endpoint may hold the state of the event in memory for 5 seconds, because at a key change every viewer asks at once. This is not the cache that §5 forbids: §5 forbids reusing an **answer**, while here the token is checked on every question, and a state that cannot be read is a refusal. The room reads a fresh token before it creates a player when the one it holds is about to run out (006 EARS-22).
- **To finish a broadcast is to end its stream and then delete the Kinescope event.** Ending the stream alone leaves the key working: a recurring event under a running signal opens the next stream at once. Only the deletion closes the key. The recordings stay in the video project (007 EARS-33).
- **The callback is applied before the first creation in every API process,** not only at boot, and nothing is created without its confirmation (007 EARS-34).
- **One live project per environment.** Kinescope keeps live events only in a project created with `catalog_type: "live"`; a video project refuses them. Each environment gets its own live project beside its video project of §7, with the same token and the same rule: it creates, reads, finishes and deletes only events of that project, and configures the DRM callback of that project with `PUT /v1/drm/auth/:project_id`. The recording goes to the environment's video project.
- **No live webhooks.** The `live.*` webhooks are unsigned, like the one of §4, and no requirement needs them. The status of a stream in the API does not prove a signal: with automatic start it read `on-air` before anything was sent. The room learns about the picture from the player.

**What §2 does not give a broadcast.** A lesson has a master in DS storage before Kinescope sees it. A broadcast has none: the studio sends it straight to Kinescope, and the only copy of the recording is there until #4988 decides otherwise. Requirement 3 (DS keeps ownership of the material) therefore does not hold for the recordings of broadcasts yet. **[Amended — A2: the best file Kinescope lists is copied to DS storage.]**

**Consequences.** An operator sets up a broadcast without pasting an address, a copied link plays nothing, and the room can tell «no signal yet» from «broken». The costs: a broadcast now depends on the platform API at the start of every player, as a lesson does (§5); Kinescope documents RTMP and RTMPS as the only way in and no backup address; it states no viewer limit for the «Супер» plan.

**Why now.** The owner's decision of 2026-12-22; the mechanics are the lead's call (AGENTS.md §7).

**Open follow-up.** Measured on 2026-12-30 ([#4987](https://github.com/doctor-school/ds-platform/issues/4987)): Kinescope asks with `type: live`, and a refusal gives no licence. A change of the encryption key is not measured yet; it is watched on the stage main slot. The trial broadcast from the studio comes before the first real one. The live projects on stage and production, with their encryption, are created before the release that needs them.

**Affects.** §1, §4, §5, §7; ADR-0011 §2.2 channel #13 and its ingress (A3 there); [006](../specs/features/006-webinar-room/006-design.md) and [007](../specs/features/007-event-admin-minimal/007-design.md), amendments of the same date; [024 design](../specs/features/024-learning-module-path/024-design.md) §10.1, where the player code moves to a shared home.

### A2 — Event recordings are uploaded in the admin and kept in DS storage (2026-12-30, #4988)

**Context.** A1 left event recordings (014) where they were: an editor pastes a link to a video that already lies with a provider, and the only recording of a broadcast is the one Kinescope holds. The owner decided on 2026-12-22 that recordings are uploaded in the platform's admin, live on Kinescope, a copy stays in our storage, only signed-in users play them, and we see who watched and how much. What Kinescope does with the recording of a broadcast was measured on 2026-12-30 ([#4988](https://github.com/doctor-school/ds-platform/issues/4988)).

**Decision.**

- **Event recordings join §1.** `kinescope` is a source of a recording. Links to other providers stay possible until the old archive ([#4989](https://github.com/doctor-school/ds-platform/issues/4989)) is settled; a Kinescope id is never typed.
- **An uploaded recording follows §2 and §3 in full.** There is one upload and one handoff for the platform; its target is a step, a series part or a recording (014 EARS-32). The ceiling of a recording is 32 GiB, because an edited 1080p file of 160 minutes can exceed the 8 GiB of a lesson (014 EARS-35).
- **The address Kinescope fetches a master from** (§3) lives as long as the handoff may take, 24 hours by default and never more than 7 days, for lessons as well. 15 minutes are too short for a file of tens of gigabytes. The cost: an address that leaks opens one file for a day. It goes only to Kinescope and is redacted everywhere else, as before.
- **The recording of a broadcast gets a copy instead of a master.** After the close the platform finds the recordings Kinescope made while the room was open, attaches one as a draft and copies the best file of each to the private bucket (014 EARS-37…EARS-40). The file passes through the API in parts. This is the one case in which the platform takes a file back from Kinescope.
- **What the copy is worth.** Kinescope lists only transcoded files of a broadcast, so the copy has the quality of the best of them. Leaving Kinescope means sending these copies to the next host, like the masters of §2, at that quality. The original of a broadcast exists nowhere on our side and cannot be fetched back.
- **Before the Kinescope event is deleted, its recordings are read** (A1, 007 EARS-33), and the deletion waits for that at most 30 minutes. A signal sent in that time reaches no viewer, because the event is not `live` any more.
- **Playback follows §5.** The authenticated playback read issues the token, a guest gets neither source nor token, and `drm-auth` answers by the rule of lessons, with `type: vod` (014 EARS-41).
- **Who watched and how much is counted by the platform,** from the reports of its own player, because Kinescope documents no data per viewer (014 EARS-43…EARS-47). Kinescope still learns nothing about the person.

**Consequences.** Requirement 3 holds for uploaded recordings in full and for the recordings of broadcasts at the quality Kinescope gives. The costs: masters and copies are kept for good, and a copy of a three-hour broadcast, about 7 GB, passes once through the API box.

**Why now.** The owner's decision of 2026-12-22; the mechanics are the lead's call (AGENTS.md §7).

**Open follow-up.** Not confirmed yet and measured in the slices of 014: a 32 GiB file through the storage and into Kinescope by address, the hosts of the download addresses, and how soon a recording of several hours is listed and ready.

**Affects.** §1, §2, §3, §5; A1; ADR-0011 §2.2 channel #13 (A4 there); [014 design](../specs/features/014-event-recordings/014-design.md), [007 design](../specs/features/007-event-admin-minimal/007-design.md) and [024 design](../specs/features/024-learning-module-path/024-design.md) §10, amendments of the same date.

## Cross-references

- ADR-0002 §8 — object storage; keeping the masters in a private bucket is this ADR's own decision (§2).
- ADR-0005 — the HLS egress requirement and offline content (§6 here).
- ADR-0011 §2.2 — channel #13.
- ADR-0015 OQ-4 — resolved by this ADR.
- ADR-0018 §7, §9 — the media registry's read-only Kinescope inventory sweep and its write invariant (§7 here).
- `specs/features/006-webinar-room/006-design.md` — the provider enum and the player abstraction.
- `specs/features/024-learning-module-path/024-design.md` — the `video` step, its source and `viewed.video.percent`.
