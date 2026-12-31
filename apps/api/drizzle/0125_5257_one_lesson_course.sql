-- #5257 (024 EARS-1) - the live course «Ортобиология» becomes one module with one
-- lesson, «Опасная игра», and the same steps in the same order. The steps keep their
-- ids, and with them their facts, attempts, tests and questions. Data only: a
-- database without the course, or with it regrouped already, is left as it is.
--
-- The LAST lesson and module stay. A completion is credited once per doctor and item
-- id (`completionEventId`, 024 EARS-12), and these two could be done only after every
-- other step: whoever has them has all the steps and is owed nothing, whoever has
-- not is credited once, at the end.
DO $$
DECLARE
  the_course  CONSTANT uuid := '6d55b100-7600-42b9-84cc-19c27a2d1249';
  kept_module CONSTANT uuid := '4006ca7d-ce09-4e2e-ba23-bdc34df3d1d4';
  kept_lesson CONSTANT uuid := '810a7b4e-763e-4cc8-b60a-8530bd0c6aa5';
  all_modules uuid[];
  all_lessons uuid[];
  gone        uuid[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "learning_courses" WHERE "id" = the_course) THEN
    RETURN;
  END IF;

  -- The lock of `awaitCourseWrites` (packages/learning/src/server/projector.ts), held
  -- to the commit: a doctor's write in flight is finished and read below, a later one
  -- waits and reads the new course.
  PERFORM pg_advisory_xact_lock(hashtext('learning:course:' || the_course::text));
  -- The row locks hold off a rating and a staff edit, which take no course lock.
  PERFORM 1 FROM "learning_courses" WHERE "id" = the_course FOR UPDATE;
  PERFORM 1 FROM "learning_modules" WHERE "course_id" = the_course ORDER BY "id" FOR UPDATE;
  SELECT coalesce(array_agg("id" ORDER BY "position", "created_at", "id"), '{}') INTO all_modules
    FROM "learning_modules" WHERE "course_id" = the_course;
  PERFORM 1 FROM "learning_lessons" WHERE "module_id" = ANY (all_modules) ORDER BY "id" FOR UPDATE;
  SELECT coalesce(array_agg(l."id" ORDER BY m."position", m."created_at", m."id", l."position", l."created_at", l."id"), '{}')
    INTO all_lessons
    FROM "learning_lessons" l JOIN "learning_modules" m ON m."id" = l."module_id"
   WHERE m."course_id" = the_course;

  IF all_modules = ARRAY[kept_module] AND all_lessons = ARRAY[kept_lesson] THEN
    RETURN;
  END IF;
  gone := array_remove(all_modules, kept_module) || array_remove(all_lessons, kept_lesson);

  -- What staff may have added since the course was read on 2026-12-30: the move would
  -- lose it, publish it or credit a doctor wrongly, so a person decides.
  IF all_modules[cardinality(all_modules)] IS DISTINCT FROM kept_module
     OR all_lessons[cardinality(all_lessons)] IS DISTINCT FROM kept_lesson THEN
    RAISE EXCEPTION '#5257: lesson % is not the last of the course any more', kept_lesson;
  END IF;
  IF EXISTS (SELECT 1 FROM "learning_lessons" WHERE "id" = ANY (all_lessons) AND "state" <> 'published') THEN
    RAISE EXCEPTION '#5257: the course has an unpublished lesson, its steps would be published';
  END IF;
  IF EXISTS (SELECT 1 FROM "learning_lesson_events" WHERE "lesson_id" = ANY (gone))
     OR EXISTS (SELECT 1 FROM "learning_modules" WHERE "id" = ANY (gone) AND "club_event_id" IS NOT NULL) THEN
    RAISE EXCEPTION '#5257: a lesson or a module to be deleted has an event';
  END IF;
  IF EXISTS (SELECT 1 FROM "learning_tests" WHERE "scope_item" = ANY (gone)) THEN
    RAISE EXCEPTION '#5257: a lesson to be deleted has a test-out test';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "learning_rule_layers" r
     WHERE (r."scope_id" = ANY (all_modules::text[]) AND r."values" <> '{}'::jsonb)
        OR (r."scope_id" = ANY (all_lessons::text[]) AND r."values" - 'test.exitRequired' <> '{}'::jsonb)
        OR (NOT r."scope_id" = ANY (gone::text[])
            AND EXISTS (SELECT 1 FROM unnest(gone) g WHERE position(g::text IN r."values"::text) > 0))
  ) THEN
    RAISE EXCEPTION '#5257: a rule is set on a module or a lesson of the course, or names one to be deleted';
  END IF;

  -- 024 EARS-18: a required entry test holds the other steps of its lesson. It becomes
  -- the second step, so it and the first one would wait for each other.
  IF (
    SELECT r."values" -> 'test.entryRequired' = 'true'::jsonb FROM "learning_rule_layers" r
     WHERE r."values" ? 'test.entryRequired'
       AND ((r."scope_kind" = 'course' AND r."scope_id" = the_course::text)
         OR (r."scope_kind" = 'school'
             AND r."scope_id" = (SELECT "school_id"::text FROM "learning_courses" WHERE "id" = the_course))
         OR r."scope_kind" = 'platform')
     ORDER BY array_position(ARRAY['course', 'school', 'platform'], r."scope_kind")
     LIMIT 1
  ) THEN
    RAISE EXCEPTION '#5257: the course requires the entry test, which would lock its first step';
  END IF;

  -- The order of the doctors' path (`loadCourseTrees`); a removed step, which no path
  -- shows, goes after the live ones.
  WITH "path" AS (
    SELECT s."id",
           row_number() OVER (ORDER BY s."removed_at" IS NOT NULL, array_position(all_lessons, s."lesson_id"),
                                       s."position", s."created_at", s."id") AS "place"
      FROM "learning_steps" s
     WHERE s."lesson_id" = ANY (all_lessons)
  )
  UPDATE "learning_steps" s
     SET "lesson_id" = kept_lesson,
         "position" = "path"."place",
         "title" = CASE WHEN s."type" = 'test' AND s."payload" ->> 'kind' = 'entry' AND s."removed_at" IS NULL
                        THEN 'Входной тест' ELSE s."title" END,
         "version" = s."version" + 1,
         "updated_at" = now()
    FROM "path"
   WHERE "path"."id" = s."id";

  -- One rating per doctor and lesson (024 EARS-23): the latest one.
  INSERT INTO "learning_lesson_ratings" ("person_id", "lesson_id", "stars", "at")
  SELECT DISTINCT ON ("person_id") "person_id", kept_lesson, "stars", "at"
    FROM "learning_lesson_ratings"
   WHERE "lesson_id" = ANY (all_lessons)
   ORDER BY "person_id", "at" DESC
  ON CONFLICT ("person_id", "lesson_id") DO UPDATE SET "stars" = excluded."stars", "at" = excluded."at";
  DELETE FROM "learning_lesson_ratings" WHERE "lesson_id" = ANY (gone);

  -- The kept lesson and module of a doctor who has a step left are the ones being
  -- taken now. Whoever has every step done has these two done already.
  INSERT INTO "learning_node_status" ("person_id", "item_kind", "item_id", "status", "since", "cause_kind")
  SELECT d."person_id", k."kind", k."id", 'current', now(), 'fact'
    FROM (
      SELECT DISTINCT n."person_id" FROM "learning_node_status" n
       WHERE n."item_id" = the_course OR n."item_id" = ANY (all_modules) OR n."item_id" = ANY (all_lessons)
          OR n."item_id" IN (SELECT "id" FROM "learning_steps" WHERE "lesson_id" = kept_lesson)
    ) d
   CROSS JOIN (VALUES ('module', kept_module), ('lesson', kept_lesson)) k("kind", "id")
   WHERE EXISTS (
     SELECT 1 FROM "learning_steps" s
      WHERE s."lesson_id" = kept_lesson AND s."removed_at" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "learning_node_status" n
           WHERE n."person_id" = d."person_id" AND n."item_id" = s."id" AND n."status" = 'done'
        )
   )
  ON CONFLICT ("person_id", "item_id") DO UPDATE
    SET "status" = excluded."status", "since" = excluded."since", "cause_kind" = excluded."cause_kind",
        "cause_id" = NULL, "reason_rule_change_id" = NULL, "reason_while_locked" = false;
  DELETE FROM "learning_node_status" WHERE "item_id" = ANY (gone);

  -- The kept lesson has exit tests, so a `test.exitRequired: false` of its own goes too.
  DELETE FROM "learning_rule_layers"
   WHERE "scope_id" = ANY (gone::text[]) OR "scope_id" = kept_lesson::text;
  DELETE FROM "learning_lessons" WHERE "id" = ANY (gone);
  DELETE FROM "learning_modules" WHERE "id" = ANY (gone);

  UPDATE "learning_modules"
     SET "title" = 'Опасная игра', "position" = 1, "version" = "version" + 1, "updated_at" = now()
   WHERE "id" = kept_module;
  UPDATE "learning_lessons"
     SET "title" = 'Опасная игра', "position" = 1, "version" = "version" + 1, "updated_at" = now()
   WHERE "id" = kept_lesson;
  UPDATE "learning_courses"
     SET "description" = replace(
           replace("description", 'Отдельный модуль посвящён PRP:', 'Отдельно разобрана PRP:'),
           '8 видеоуроков и тест после каждого урока', '8 микролекций и тест после каждой'),
         "version" = "version" + 1,
         "updated_at" = now()
   WHERE "id" = the_course;
END $$;
