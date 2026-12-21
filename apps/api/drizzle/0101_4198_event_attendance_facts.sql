-- 024 EARS-3 (#4198) - the `club.onlinePresenceShare` setting's platform seed,
-- the value LEARNING_PLATFORM_SEED of packages/learning/src/rules/seed.ts holds.
UPDATE "learning_rule_layers"
SET "values" = "values" || '{"club.onlinePresenceShare":70}'::jsonb,
	"version" = "version" + 1,
	"updated_at" = now()
WHERE "scope_kind" = 'platform' AND "scope_id" = 'platform' AND NOT ("values" ? 'club.onlinePresenceShare');--> statement-breakpoint
-- 024 EARS-63 (#4198) - the attendance recorded before the facts existed. The
-- event ids are the runtime's (packages/learning/src/server/attendance.ts), so
-- a second run adds nothing. Online: every participant with presence on an
-- event whose broadcast ended, hidden or archived since included (only an ended
-- event leaves for those states; one with no beats gives no row), by the minutes and the rounding of the event's end
-- (PresenceRepository.attendanceAtEnd, presenceSharePercent) at the production
-- heartbeat of 60 seconds; the fact's time is the event's scheduled end. The
-- state is compared as text: 0035 adds `in_archive` to the enum, and a fresh
-- database runs every migration in one transaction, where the new label cannot
-- be used yet.
WITH presence AS (
	SELECT b."event_id", b."user_id",
		count(DISTINCT floor(extract(epoch FROM b."beat_at") / 60)) AS minutes
	FROM "presence_beats" b
	JOIN "events" e ON e."id" = b."event_id" AND e."state"::text IN ('ended', 'hidden', 'in_archive')
	JOIN "users" u ON u."id" = b."user_id" AND u."role" = 'doctor_guest'
	GROUP BY b."event_id", b."user_id"
)
INSERT INTO "learning_facts" ("event_id", "person_id", "kind", "item_ref", "data", "source", "occurred_at")
SELECT 'learning:event-attended:online:' || p."user_id" || ':' || p."event_id",
	p."user_id", 'event-attended', p."event_id",
	jsonb_build_object('how', 'online', 'share',
		CASE WHEN e."duration_min" > 0 THEN LEAST(100, 100 * p.minutes / e."duration_min") ELSE 0 END),
	'system', LEAST(e."starts_at" + make_interval(mins => e."duration_min"), now())
FROM presence p
JOIN "events" e ON e."id" = p."event_id"
ON CONFLICT ("person_id", "event_id") DO NOTHING;--> statement-breakpoint
-- Offline: every doctor with a standing `present` mark of any event; the first
-- marked day (Moscow) is the fact's time.
INSERT INTO "learning_facts" ("event_id", "person_id", "kind", "item_ref", "data", "source", "occurred_at")
SELECT 'learning:event-attended:offline:' || r."user_id" || ':' || r."event_id",
	r."user_id", 'event-attended', r."event_id", '{"how":"offline"}'::jsonb,
	'system', LEAST(min(a."day")::timestamp AT TIME ZONE 'Europe/Moscow', now())
FROM "registration_attendance" a
JOIN "registrations" r ON r."id" = a."registration_id"
WHERE a."present"
GROUP BY r."user_id", r."event_id"
ON CONFLICT ("person_id", "event_id") DO NOTHING;--> statement-breakpoint
-- `club-attended` of every module whose club is an attended event.
INSERT INTO "learning_facts" ("event_id", "person_id", "kind", "item_ref", "data", "source", "occurred_at")
SELECT 'learning:club-attended:' || (f."data" ->> 'how') || ':' || f."person_id" || ':' || m."id" || ':' || f."item_ref",
	f."person_id", 'club-attended', m."id",
	jsonb_build_object('event', f."item_ref") || f."data",
	'system', f."occurred_at"
FROM "learning_facts" f
JOIN "learning_modules" m ON m."club_event_id" = f."item_ref"
WHERE f."kind" = 'event-attended'
	AND NOT EXISTS (
		SELECT 1 FROM "learning_facts" w
		WHERE w."person_id" = f."person_id" AND w."kind" = 'event-attended-withdrawn'
			AND w."item_ref" = f."item_ref" AND w."data" ->> 'how' = f."data" ->> 'how'
	)
ON CONFLICT ("person_id", "event_id") DO NOTHING;
