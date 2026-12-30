-- ADR-0016 design 2.19 (#4491) - the computed outcomes of the events that ended
-- before the end of an event wrote them. It is version 1 of the rule of
-- ParticipationOutcomesService (apps/api/src/room/participation-outcomes.service.ts)
-- at the production heartbeat of 60 seconds and the presence share in force now;
-- computed-outcomes.e2e-spec.ts compares the two. One row for every active
-- registration of a platform event that ended, hidden since included, and for a
-- retired one whose doctor was in the room. A registration that has an outcome
-- keeps it, so a second run adds nothing. No points, facts or letters. States
-- and formats are compared as text: a fresh database runs every migration in one
-- transaction, where the enum label `in_archive` of 0035 cannot be used yet.
INSERT INTO "participation_outcomes" ("registration_id", "attended", "minutes", "completed", "basis", "rule_version")
SELECT r."id",
	b.minutes IS NOT NULL OR EXISTS (
		SELECT 1 FROM "registration_attendance" a
		WHERE a."registration_id" = r."id" AND a."present"),
	m.minutes,
	coalesce(e."duration_min" > 0 AND 100 * m.minutes >= s.share * e."duration_min", false),
	'computed', 1
FROM "registrations" r
JOIN "events" e ON e."id" = r."event_id"
	AND e."origin"::text = 'platform' AND e."state"::text IN ('ended', 'hidden', 'in_archive')
LEFT JOIN (
	SELECT p."event_id", p."user_id",
		count(DISTINCT floor(extract(epoch FROM p."beat_at") / 60))::int AS minutes
	FROM "presence_beats" p
	GROUP BY p."event_id", p."user_id"
) b ON b."event_id" = r."event_id" AND b."user_id" = r."user_id"
CROSS JOIN LATERAL (
	SELECT CASE
		WHEN b.minutes IS NOT NULL THEN b.minutes
		WHEN e."participation_format"::text = 'offline' THEN NULL
		ELSE 0
	END AS minutes
) m
CROSS JOIN (
	SELECT ("parameters" ->> 'value')::int AS share
	FROM "points_rule_versions"
	WHERE "rule_id" = 'setting.presence.share' AND "effective_from" <= now()
	ORDER BY "version" DESC
	LIMIT 1
) s
WHERE r."record_status" = 'active' OR b.minutes IS NOT NULL
ON CONFLICT ("registration_id") DO NOTHING;
