# `materials` — the materials feed (feature 048)

Spec: `apps/docs/content/specs/features/048-materials-feed/`. #3512 opens the
module with the «Материалы» admin authoring surface (EARS-1, EARS-4…EARS-8,
EARS-19); #3513 adds the public feed and material reads; #3993 opens slice 2
with the «Источники» source list (EARS-20…EARS-23); #3994 adds the Telegram
connector in `telegram/` (EARS-24…EARS-29, EARS-31, EARS-36); #3995 adds the
one-off history import (EARS-30); #4004 opens slice 3 with the VK connector in
`vk/` (EARS-38…EARS-45, EARS-47, EARS-51); #4005 adds the one-off VK wall
history import (EARS-46).

## What it owns

- `materials` — the retained own-material row: kind (`news` | `column`),
  title, the news author line or the column's 012 expert, the optional 032
  partner, the allowlisted body document (`@ds/schemas` `material-body.ts`),
  `draft` | `published`, `first_published_at` set once.
- `feed_entries` — THE feed (Lead decision 8). `FeedEntriesRepository` is its
  only reader and writer; `OwnMaterialsFeedSource` writes an own material's card
  inside the transaction of its publish or published edit and removes it on
  unpublish. No admin endpoint writes the table directly. The card image is
  the cover's durable media key (`image_ref`, a registered media slot), signed
  at the public read — never a stored signed URL, which expires.
- `feed_sources` (slice 2, #3993) — the official network accounts the feed
  takes posts from (`telegram` in slice 2): the lowercase public username, on /
  off, the EARS-31 status. `FeedSourcesAdminController` serves
  `GET/POST /v1/admin/feed-sources`, `PATCH …/{id}` (address edit) and
  `POST …/{id}/disable|enable`. Never deleted. Its two marks on the source's
  `feed_entries` — the `href` rewrite of an address change and the
  `source_off` mirror of «Выключить» / «Включить» — are written by
  `FeedSourcesRepository` in the command's transaction. Add, address edit and
  switch-on run the EARS-31 source check at once, after the commit
  (`FeedSourcesService.checkAtOnce`, bounded at 15 s): the response carries
  the checked status, and a failed or unreachable check never fails the
  write. The check binds the channel id; a source still unbound (Telegram was
  unreachable) is bound by the first polled update whose `chat.username`
  equals its address. An address edit unbinds a source that has no entries.
- `feed_entry_messages` (slice 2, #3994) — the dedup key of Telegram
  entries: every message id that went into an entry (one per post, each part
  of an album), keyed `(feed_source_id, message_id)`.
- `telegram/` (slice 2, #3994) — the Telegram connector:
  - `telegram-bot-api.client.ts` — the ONLY caller of `api.telegram.org`
    (ADR-0011 §2.2 channel #10): `getUpdates`, `deleteWebhook`, `getMe`,
    `getChat`, `getChatMember`, `getFile` and the file download, Zod-checked
    parameters and responses, the token never in a logged or thrown string,
    one log line per call (method, HTTP status, duration, outcome); a redirect
    is refused, never followed.
    `telegram-bot-api.fake.ts` is its test double (`TELEGRAM_BOT_API`).
  - `telegram-config.ts` — `TELEGRAM_BOT_TOKEN`; `null` (connector off)
    while it is unset.
  - `telegram-update-poller.service.ts` + `telegram-update-cursor.repository.ts`
    — the EARS-24/25 ingress (no inbound route: Telegram cannot reach the
    hosting). While the token is set, the HTTP server process runs one loop
    (`listenApiServer` in `api-application.ts` starts it; a CLI application
    context never does) that long-polls `getUpdates` (`channel_post`,
    `edited_channel_post`; 50 s wait, 65 s HTTP timeout); only the process
    holding a session-level Postgres advisory lock polls, and the lock lives
    on its own `pg.Client`, outside the request pool,
    its queries and its close bounded in time. Before its first poll, and on a 409, it calls `deleteWebhook`
    (pending updates kept). Each update runs `TelegramFeedSource.receive`, then
    the offset in `telegram_update_cursor` (one row per bot id) moves past it,
    then a pending preview gets one copy attempt; a processing failure stops
    the batch without moving the offset, so the update is fetched again, and
    records `failing_update_id` / `failing_since` (cleared once the offset
    passes it). A failed call is retried after a 1 s → 60 s backoff;
    `polled_at` records the last answered poll. The EARS-31 check reads
    `polled_at` and `failing_since` (over an hour either way: «Telegram не
    может доставить новые посты»). Stops on module destroy, between two
    updates of a batch.
  - `telegram-post-mapping.ts` — the pure EARS-26 mapping (text cut, preview
    size, drop reasons); `telegram.feed-source.ts` — the only writer of
    Telegram entries: one transaction per update (source matched and locked,
    id bound, entry written with the album and edit rules, EARS-27/28). A new
    preview candidate is written `preview_state = pending` with its
    `preview_file_id`, no `image_ref`; the copy is the preview service's.
  - `telegram-preview.service.ts` — the EARS-29 preview copy, run once by the
    poller after the update's transaction commits and retried by a `@Cron` every 10
    minutes (backoff `previewRetryDelayMinutes` in
    `feed-entries.repository.ts`, counted in `preview_attempts`, spanning at
    least 24 h, then `failed`): a fresh `getFile`, a file over 20 MB refused
    before the download, the 012 `StillImageNormalizer`, a PUT under the
    server key `feed-previews/<entry id>/<sha256>.webp`, then `image_ref` +
    `done` — guarded on the medium the copy started from, so a racing edit
    wins. A replaced or superseded copy is a 012 cleanup job (entity kind
    `feed_entry`). It never throws and never touches the source's status.
  - `telegram-history-export.ts` + `telegram-history-import.command.ts` +
    `telegram-import-history.main.ts` + `telegram-import-history-cli.ts` (in
    the api image: `node dist/materials/telegram/telegram-import-history.main.js
--source t.me/<address> --export /export/result.json` in a `docker compose
run --rm --no-deps -v <folder>:/export:ro api` container; on a workstation
    `pnpm --filter @ds/api telegram:import-history -- --source t.me/<address>
--export <folder>/result.json`) — the EARS-30 one-off import of a Telegram Desktop
    JSON export: the whole file validated first (Zod over the fields used; a
    single-channel export `{ type: public_channel | private_channel, id,
messages }`, `id` bare and compared as `-(10^12 + id)` with the bound
    Bot API id), refused with nothing written and exit 1 for an unparsable
    file, a non-channel export, another channel or an unbound source; each
    message mapped through the shared `cardFromContent` of
    `telegram-post-mapping.ts` and written in its own transaction under the
    feed source's lock, a message id already in `feed_entry_messages`
    skipped (re-run / polled-post overlap / hidden entry untouched); the preview
    from the exported photo / video thumbnail file through the preview
    service's `storeExported` (normalize + PUT, no Bot API call, no retry —
    a failure leaves the entry imageless and is counted). Prints read /
    written / skipped as existing / skipped as media with no text / dropped
    by reason / previews failed.
  - `telegram-source-check.service.ts` — the EARS-31 check: hourly
    (`@Cron`) for every switched-on Telegram source and at once on add / edit
    / switch-on. `getMe`, `getChat` (bound id, else `@<address>`),
    `getChatMember` and the poller's `polled_at` of that bot (none within the
    last hour → «Telegram не может доставить новые посты»); one fixed reason in the design table's order
    (`SOURCE_CHECK_REASONS`), «Telegram недоступен» on a timeout or network
    failure; binds the id in the same write when the channel's username
    equals the address ignoring case. The verdict is written only while the
    source is still on at the judged address, and never bumps `version`.
- `feed_entry_vk_objects` (slice 3, #4004) — the dedup key of VK entries:
  `(feed_source_id, vk_group_id, object_kind post | video, vk_object_id)` — a
  VK object is its community, kind and id; a post's own
  videos are keyed to the post, so a video shows once (EARS-43).
  `feed_vk_call_months` — the VK API calls per calendar month, Moscow time
  (EARS-44). `feed_entries.removed_at` — «Удалён в VK» (EARS-45); the public
  read keeps `removed_at IS NULL`.
- `vk/` (slice 3, #4004) — the VK connector:
  - `vk-api.client.ts` — the ONLY caller of `https://api.vk.com/method/*`
    (ADR-0011 channel #11): `wall.get` and `groups.getById` only, pinned
    `v = 5.199`, the service key in the POST body (never a URL, log line or
    error), Zod-checked parameters and responses, one `vk_api_call` line per
    call (method, HTTP status, VK error code, duration, outcome), the month's
    counter incremented before each call. `vk-api.fake.ts` is its double
    (`VK_API`).
  - `vk-config.ts` — `VK_SERVICE_KEY`, `VK_CALLBACK_SECRET`,
    `VK_CALLBACK_CONFIRMATION`; `null` (connector off) unless all three are
    set: the Callback answers `404`, nothing calls VK, the check reports «VK
    не подключён на сервере».
  - `vk-callback.controller.ts` + `vk-callback-body.ts` — `POST
/v1/integrations/vk/callback` (public; the body `secret` compared in
    constant time): `401` for a wrong / missing secret or an unparsable body
    (the module swaps in a Callback-tolerant JSON parser at init),
    `confirmation` of a bound community → the confirmation string, every
    other event → `ok`, `500` only when our write fails (VK retries).
  - `vk-mapping.ts` + `vk.feed-source.ts` — the EARS-41/42 mapping and the
    only writer of VK entries, under the source's row lock: `wall_post_new`
    / `video_new` of a listed, bound, switched-on community; reposts,
    `postpone` / `suggest` / `reply`, live and other video types, empty posts
    and every other event dropped with one `vk_event_dropped` line.
  - `vk-source-check.service.ts` — the EARS-44 check, hourly at half past
    and at once on add / edit / switch-on; binds `vk_group_id` (and
    `vk_last_event_at`) while unbound, writes only over the bound id it
    judged. `FeedSourcesService` refuses an add / address edit whose
    community is already bound to another source («Это сообщество уже есть в
    списке») and unbinds a VK source on an address edit.
  - `vk-wall-reconcile.service.ts` — the EARS-45 hourly reconcile by
    `wall.get` (count 100): edits in place, missed posts written, «Удалён в
    VK» set / cleared within the returned span; videos never reconciled.
  - `vk-history-import.command.ts` + `vk-history-import.main.ts` +
    `vk-history-import-cli.ts` (in the api image: `node
dist/materials/vk/vk-history-import.main.js --source vk.com/<address>` in a
    `docker compose run --rm --no-deps api` container; on a workstation
    `pnpm --filter @ds/api vk:import-history -- --source vk.com/<address>`) —
    the EARS-46 one-off import of the whole wall: refused with nothing written
    and exit 1 for a non-VK address, an unlisted or unbound source or VK not
    configured; otherwise `wall.get` pages of 100 by `offset` until a short
    page, each post written through `VkFeedSource.writePost` (`keep`) in its
    own transaction under the source's lock, so a post already in
    `feed_entry_vk_objects` is skipped (re-run / Callback overlap / hidden
    entry untouched). Before each page the month's call count is read: the
    run stops before a call would take it past 8 000, keeps what it wrote,
    exits 1 and is completed by a run next month. Prints read / written /
    skipped as existing / dropped by reason / VK calls used / `stopped`.
    Standalone videos are not imported (`video.get` gated).

## Properties worth stating

1. **012 and 032 are read, never written.** A column's expert and a partner are
   referenced by id, checked non-retired on write (FOR SHARE) and judged at the
   read for their public state and current names (Lead decision 11).
2. **Shared mechanisms, not copies.** Idempotency records, the RFC 7807 problem
   filter and the slug primitives come from `taxonomy/` and `@ds/schemas`.
3. **The card date never moves.** The entry's `published_at` is the material's
   `first_published_at`; an edit rewrites the card and keeps it, a re-publish
   restores it (EARS-5, EARS-6).
4. **The cover is a 012 media slot.** `materials.cover_ref` rides the taxonomy
   upload pipeline (shared normalizer, upload locator, `media_cleanup_jobs` with
   `entity_kind = material` on replace / clear) and is registered with the
   `MediaSlotRegistry` from `MaterialsModule.onModuleInit`, so neither media
   sweep deletes a live cover (048 EARS-1, #3572).
5. **Two anonymous reads (#3513).** `GET /v1/public/feed?cursor=&limit=` reads
   `feed_entries` joined only to the column's 012 expert and the 032 partner
   (`publicFeedPageQuery`, never `materials`; V-6), newest first with ties by
   id on the shared microsecond-exact keyset of `taxonomy/public-event-cursor.ts`;
   a column is kept only while its expert is public and its source line is
   `expertShortName` («Страхов М. А.») built at the read.
   `GET /v1/public/materials/{slug}` answers a published material (a column only
   while its expert is public) with the full `expertDisplayName`, and the same
   `404` for draft, unknown and non-public. Both project `partner` through the
   032 `organisationPubliclyDisplayed` predicate, which never hides a material
   (EARS-9, EARS-10, EARS-11, EARS-19).
6. **Row-local marks, no join (slice 2).** The feed read excludes
   `hidden_at IS NOT NULL` and `source_off` entries on the entry row itself, so
   it never reads `feed_sources` (EARS-22, Lead decision 11). It serves only
   the platforms in `FEED_CARD_PLATFORMS` — those the card contract has a
   member for: `academy` (`news`, `column`) and `telegram` (`post`, EARS-33) —
   so a stored network entry is never served before its card (048-design
   §Delivery slices (slice 2)). A `post` card is built from the stored entry
   alone — the preview key signed at the read, `null` while it is pending or
   failed — so the read never calls Telegram and serves every stored entry
   while the connector is down or unconfigured (EARS-35). The admin
   controllers share `admin-write.http.ts` (id shape, `If-Match`, field errors,
   idempotent replay).
