-- #4561: a read view in `agent_ro` for every table of `public`, carrying every
-- column the A1 boundary allows (release-pipeline spec A1 «Column manifest»),
-- text vocabularies restricted by a CHECK constraint included. A full
-- restatement of the read schema (0082 + this file's views): every view column
-- is declared with its class in `packages/db/src/agent-ro/manifest.ts`; a table
-- with no view is named with its reason in `AGENT_RO_EXCLUDED_TABLES` there.
-- `apps/api/test/db/agent-ro.e2e-spec.ts` holds them together, fails a `public`
-- table with neither, and re-applies this file.
--
-- Idempotent like 0082: roles are kept and their attributes re-asserted, LOGIN
-- is never touched on an existing role, views are CREATE OR REPLACE (an
-- existing view keeps its column order; new columns are appended).
DO $$
BEGIN
  BEGIN
    CREATE ROLE agent_ro NOLOGIN;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
  BEGIN
    CREATE ROLE agent_ro_owner NOLOGIN;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END
$$;--> statement-breakpoint
ALTER ROLE agent_ro NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;--> statement-breakpoint
ALTER ROLE agent_ro_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS agent_ro;--> statement-breakpoint
REVOKE ALL ON SCHEMA agent_ro FROM PUBLIC;--> statement-breakpoint
GRANT USAGE ON SCHEMA agent_ro TO agent_ro;--> statement-breakpoint
-- The view owner reads exactly the source columns the views name: a view is
-- checked with its owner's privileges, so a column outside these grants cannot
-- be read through a view even if one named it.
GRANT SELECT (id, email_verified, phone_verified, record_status, deactivated_at, deleted_at, created_at, updated_at) ON public.users TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, kind_id, state, origin, participation_format, audience, starts_at, duration_min, seats_left, hide_sign_up_count, show_presence_count, version, live_at, recording_expected_by, record_status, deleted_at, created_at, updated_at, cancelled_from, cancellation_reason, replacement_event_id) ON public.events TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (event_id, provider, record_status, deleted_at) ON public.stream_config TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, event_id, kind, provider, duration_sec, status, first_published_at, deleted_at, version, created_at, updated_at) ON public.event_recordings TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, event_id, created_at, role) ON public.event_role_grants TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, event_id, registered_at, confirmation_mail_status, confirmation_mail_at, account_created_by_intake, record_status, deleted_at, intake_origin) ON public.registrations TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (registration_id, day, present) ON public.registration_attendance TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, event_id, beat_at) ON public.presence_beats TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, application_id, author_admin_id, body, created_at) ON public.application_notes TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, kind, status, outcome, applicant_user_id, consent_record_id, legacy_record_id, submitted_at, team_notice, receipt_notice, status_changed_at, status_changed_by, closed_at, pd_erased_at, version) ON public.applications TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, event_id, created_at) ON public.audit_ledger TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (event_id, kind, opens_at, closes_at, submit_limit, max_age_years) ON public.congress_submission_kind_settings TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (event_id, first_author_counts) ON public.congress_submission_settings TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, event_id, registration_id, user_id, kind, status, derived_from_id, submitted_at, status_changed_at, revision_due_at, last_letter_status, last_letter_at, reminded_for_closes_at, record_status, deleted_at, created_at, updated_at) ON public.congress_submissions TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, captured_at) ON public.consent_records TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, direction_id, adjacent_direction_id, kind, weight, status, deleted_at, version, created_at, updated_at) ON public.direction_adjacency TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, direction_id, specialty_minzdrav_id, status, deleted_at, version, created_at, updated_at) ON public.direction_specialties TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, first_published_at, status, deleted_at, version, created_at, updated_at) ON public.directions TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, doctor_id, role, status, deleted_at, version, created_at, updated_at) ON public.doctor_specialties TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, event_id, direction_id, status, deleted_at, version, created_at, updated_at) ON public.event_directions TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, event_id, expert_id, program_role, position, status, deleted_at, version, created_at, updated_at) ON public.event_experts TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, first_published_at, status, deleted_at, version, created_at, updated_at) ON public.event_kinds TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, event_id, project_id, status, deleted_at, version, created_at, updated_at) ON public.event_projects TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, user_id, first_published_at, status, deleted_at, content_removed_at, version, created_at, updated_at) ON public.experts TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, source_platform, material_id, kind, author_expert_id, partner_organisation_id, published_at, feed_source_id, duration_seconds, preview_state, preview_attempts, source_off, hidden_at, removed_at, created_at, updated_at) ON public.feed_entries TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (feed_source_id, message_id, feed_entry_id, created_at) ON public.feed_entry_messages TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (feed_source_id, vk_group_id, object_kind, vk_object_id, feed_entry_id, created_at) ON public.feed_entry_vk_objects TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, platform, enabled, telegram_chat_id, vk_group_id, vk_last_event_at, status, checked_at, version, created_at, updated_at) ON public.feed_sources TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (month, calls, updated_at) ON public.feed_vk_call_months TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, person_id, test_id, started_at, submitted_at) ON public.learning_attempts TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, school_id, project_id, state, first_published_at, academic_hours, document_kind, partner_organisation_id, position, version, created_at, updated_at) ON public.learning_courses TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, person_id, step_id, item_ref, source, occurred_at, recorded_at) ON public.learning_facts TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, person_id, step_id, text, at) ON public.learning_feedback TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (person_id, lesson_id, stars, at) ON public.learning_lesson_ratings TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, module_id, project_id, position, state, version, created_at, updated_at) ON public.learning_lessons TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, course_id, position, club_event_id, version, created_at, updated_at) ON public.learning_modules TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (person_id, item_id, since, cause_kind, reason_rule_change_id, reason_while_locked) ON public.learning_node_status TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, question_id, position, correct, created_at) ON public.learning_options TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, version, created_at, updated_at) ON public.learning_presets TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, question_id, position, created_at) ON public.learning_question_items TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, question_id, position, created_at) ON public.learning_question_pairs TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, test_id, position, statement_true, corrective_step_id, removed_at, created_at) ON public.learning_questions TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, earned_progress, at, recomputed_at) ON public.learning_rule_changes TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, scope_kind, applied_preset_id, version, created_at, updated_at) ON public.learning_rule_layers TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (person_id, school_id, state, registered_at, withdrawn_at, notified_at) ON public.learning_school_interests TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, direction_id, lead_expert_id, project_id, state, version, created_at, updated_at) ON public.learning_schools TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, lesson_id, position, duration_min, partner_organisation_id, companion, provider, media_size_bytes, removed_at, version, created_at, updated_at) ON public.learning_steps TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (step_id, kind, scope_item, version, created_at, updated_at) ON public.learning_tests TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, master_id, state, outcome_unknown, duration_sec, lease_until, created_at, updated_at, finished_at) ON public.learning_video_handoffs TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, step_id, part_id, declared_size_bytes, size_bytes, state, created_at, stored_at) ON public.learning_video_masters TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, kind, expert_id, partner_organisation_id, status, first_published_at, version, created_at, updated_at) ON public.materials TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, status, execution_state, cleanup_kind, entity_kind, entity_id, slot, lease_epoch, lease_expires_at, last_error, attempt_count, deleted_at, completed_at, created_at, updated_at) ON public.media_cleanup_jobs TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, entity, survivor_id, merged_id, confidence, merged_at, merged_by_user_id, undone_at, undone_by_user_id) ON public.merge_log TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, source_system, target_id, source_modified_at, first_run_at, last_run_at) ON public.migration_crosswalk TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (user_id, consent_source, old_registered_at, source_modified_at, first_imported_at, last_imported_at) ON public.old_platform_people TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (organisation_id, role_id, created_at) ON public.organisation_role_assignments TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, status, deleted_at, version, created_at, updated_at) ON public.organisation_roles TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, public_name_visible, public_logo_visible, first_published_at, status, deleted_at, version, created_at, updated_at) ON public.organisations TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, subject_kind, subject_id, system_code, unit, opened_at, closed_at) ON public.points_accounts TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (person_id, occurred_at, received_at, outcome) ON public.points_facts TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, person_account_id, registration_id, opened, netted, remaining, state, opened_at) ON public.points_obligations TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, debit_account_id, credit_account_id, denomination, amount, project_id, output_id, rule_version, attributed_organisation_id, attributed_member_id, reverses_posting_id, reverses_occurred_at, occurred_at, recorded_at) ON public.points_postings TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (mode, pul_cost, limited_seats, updated_at, updated_by) ON public.points_prices TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (registration_id, person_account_id, price, balance_part, advance_part, state, held_at, closed_at) ON public.points_reserves TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (version, effective_from, published_by, created_at, kind) ON public.points_rule_versions TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, project_id, expert_id, role, status, deleted_at, version, created_at, updated_at) ON public.project_experts TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, project_id, organisation_id, role_id, is_primary, status, deleted_at, version, created_at, updated_at) ON public.project_organisations TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, status, deleted_at, version, created_at, updated_at) ON public.project_output_kinds TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, project_id, output_kind_id, position, created_at, updated_at) ON public.project_results TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, legacy_kind, stage, show_on_home, display_position, default_audience, first_published_at, status, deleted_at, version, created_at, updated_at) ON public.projects TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, fias_id, created_at, updated_at) ON public.regions TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, fias_id, region_id, retired_at, created_at, updated_at) ON public.settlements TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (last_credential_at, last_finalised_at, expires_at) ON public.sign_in_host_records TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, is_other, frequent_rank, created_at, updated_at) ON public.specialties_minzdrav TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (bot_id, next_offset, polled_at, failing_update_id, failing_since, updated_at) ON public.telegram_update_cursor TO agent_ro_owner;--> statement-breakpoint
GRANT SELECT (id, domain, target_id, method, confidence, review_status, reviewed_by_user_id, reviewed_at) ON public.value_crosswalk TO agent_ro_owner;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.users AS
  SELECT id, email_verified, phone_verified, record_status, deactivated_at, deleted_at, created_at,
         updated_at
  FROM public.users;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.events AS
  SELECT id, kind_id, state, origin, participation_format, audience, starts_at, duration_min,
         seats_left, hide_sign_up_count, show_presence_count, version, live_at,
         recording_expected_by, record_status, deleted_at, created_at, updated_at, cancelled_from,
         cancellation_reason, replacement_event_id
  FROM public.events;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.stream_config AS
  SELECT event_id, provider, record_status, deleted_at
  FROM public.stream_config;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_recordings AS
  SELECT id, event_id, kind, provider, duration_sec, status, first_published_at, deleted_at,
         version, created_at, updated_at
  FROM public.event_recordings;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_role_grants AS
  SELECT id, user_id, event_id, created_at, role
  FROM public.event_role_grants;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.registrations AS
  SELECT id, user_id, event_id, registered_at, confirmation_mail_status, confirmation_mail_at,
         account_created_by_intake, record_status, deleted_at, intake_origin
  FROM public.registrations;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.registration_attendance AS
  SELECT registration_id, day, present
  FROM public.registration_attendance;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.presence_beats AS
  SELECT id, user_id, event_id, beat_at
  FROM public.presence_beats;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.application_notes AS
  SELECT id, application_id, author_admin_id, length(body) AS body_length, created_at
  FROM public.application_notes;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.applications AS
  SELECT id, kind, status, outcome, applicant_user_id, consent_record_id, legacy_record_id,
         submitted_at, team_notice, receipt_notice, status_changed_at, status_changed_by, closed_at,
         pd_erased_at, version
  FROM public.applications;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.audit_ledger AS
  SELECT id, event_id, created_at
  FROM public.audit_ledger;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.congress_submission_kind_settings AS
  SELECT event_id, kind, opens_at, closes_at, submit_limit, max_age_years
  FROM public.congress_submission_kind_settings;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.congress_submission_settings AS
  SELECT event_id, first_author_counts
  FROM public.congress_submission_settings;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.congress_submissions AS
  SELECT id, event_id, registration_id, user_id, kind, status, derived_from_id, submitted_at,
         status_changed_at, revision_due_at, last_letter_status, last_letter_at,
         reminded_for_closes_at, record_status, deleted_at, created_at, updated_at
  FROM public.congress_submissions;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.consent_records AS
  SELECT id, user_id, captured_at
  FROM public.consent_records;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.direction_adjacency AS
  SELECT id, direction_id, adjacent_direction_id, kind, weight, status, deleted_at, version,
         created_at, updated_at
  FROM public.direction_adjacency;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.direction_specialties AS
  SELECT id, direction_id, specialty_minzdrav_id, status, deleted_at, version, created_at,
         updated_at
  FROM public.direction_specialties;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.directions AS
  SELECT id, first_published_at, status, deleted_at, version, created_at, updated_at
  FROM public.directions;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.doctor_specialties AS
  SELECT id, doctor_id, role, status, deleted_at, version, created_at, updated_at
  FROM public.doctor_specialties;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_directions AS
  SELECT id, event_id, direction_id, status, deleted_at, version, created_at, updated_at
  FROM public.event_directions;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_experts AS
  SELECT id, event_id, expert_id, program_role, position, status, deleted_at, version, created_at,
         updated_at
  FROM public.event_experts;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_kinds AS
  SELECT id, first_published_at, status, deleted_at, version, created_at, updated_at
  FROM public.event_kinds;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.event_projects AS
  SELECT id, event_id, project_id, status, deleted_at, version, created_at, updated_at
  FROM public.event_projects;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.experts AS
  SELECT id, user_id, first_published_at, status, deleted_at, content_removed_at, version,
         created_at, updated_at
  FROM public.experts;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.feed_entries AS
  SELECT id, source_platform, material_id, kind, author_expert_id, partner_organisation_id,
         published_at, feed_source_id, duration_seconds, preview_state, preview_attempts,
         source_off, hidden_at, removed_at, created_at, updated_at
  FROM public.feed_entries;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.feed_entry_messages AS
  SELECT feed_source_id, message_id, feed_entry_id, created_at
  FROM public.feed_entry_messages;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.feed_entry_vk_objects AS
  SELECT feed_source_id, vk_group_id, object_kind, vk_object_id, feed_entry_id, created_at
  FROM public.feed_entry_vk_objects;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.feed_sources AS
  SELECT id, platform, enabled, telegram_chat_id, vk_group_id, vk_last_event_at, status, checked_at,
         version, created_at, updated_at
  FROM public.feed_sources;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.feed_vk_call_months AS
  SELECT month, calls, updated_at
  FROM public.feed_vk_call_months;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_attempts AS
  SELECT id, person_id, test_id, started_at, submitted_at
  FROM public.learning_attempts;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_courses AS
  SELECT id, school_id, project_id, state, first_published_at, academic_hours, document_kind,
         partner_organisation_id, position, version, created_at, updated_at
  FROM public.learning_courses;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_facts AS
  SELECT id, person_id, step_id, item_ref, source, occurred_at, recorded_at
  FROM public.learning_facts;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_feedback AS
  SELECT id, person_id, step_id, length(text) AS text_length, at
  FROM public.learning_feedback;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_lesson_ratings AS
  SELECT person_id, lesson_id, stars, at
  FROM public.learning_lesson_ratings;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_lessons AS
  SELECT id, module_id, project_id, position, state, version, created_at, updated_at
  FROM public.learning_lessons;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_modules AS
  SELECT id, course_id, position, club_event_id, version, created_at, updated_at
  FROM public.learning_modules;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_node_status AS
  SELECT person_id, item_id, since, cause_kind, reason_rule_change_id, reason_while_locked
  FROM public.learning_node_status;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_options AS
  SELECT id, question_id, position, correct, created_at
  FROM public.learning_options;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_presets AS
  SELECT id, version, created_at, updated_at
  FROM public.learning_presets;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_question_items AS
  SELECT id, question_id, position, created_at
  FROM public.learning_question_items;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_question_pairs AS
  SELECT id, question_id, position, created_at
  FROM public.learning_question_pairs;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_questions AS
  SELECT id, test_id, position, statement_true, corrective_step_id, removed_at, created_at
  FROM public.learning_questions;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_rule_changes AS
  SELECT id, earned_progress, at, recomputed_at
  FROM public.learning_rule_changes;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_rule_layers AS
  SELECT id, scope_kind, applied_preset_id, version, created_at, updated_at
  FROM public.learning_rule_layers;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_school_interests AS
  SELECT person_id, school_id, state, registered_at, withdrawn_at, notified_at
  FROM public.learning_school_interests;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_schools AS
  SELECT id, direction_id, lead_expert_id, project_id, state, version, created_at, updated_at
  FROM public.learning_schools;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_steps AS
  SELECT id, lesson_id, position, duration_min, partner_organisation_id, companion, provider,
         media_size_bytes, removed_at, version, created_at, updated_at
  FROM public.learning_steps;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_tests AS
  SELECT step_id, kind, scope_item, version, created_at, updated_at
  FROM public.learning_tests;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_video_handoffs AS
  SELECT id, master_id, state, outcome_unknown, duration_sec, lease_until, created_at, updated_at,
         finished_at
  FROM public.learning_video_handoffs;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.learning_video_masters AS
  SELECT id, step_id, part_id, declared_size_bytes, size_bytes, state, created_at, stored_at
  FROM public.learning_video_masters;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.materials AS
  SELECT id, kind, expert_id, partner_organisation_id, status, first_published_at, version,
         created_at, updated_at
  FROM public.materials;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.media_cleanup_jobs AS
  SELECT id, status, execution_state, cleanup_kind, entity_kind, entity_id, slot, lease_epoch,
         lease_expires_at, last_error, attempt_count, deleted_at, completed_at, created_at,
         updated_at
  FROM public.media_cleanup_jobs;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.merge_log AS
  SELECT id, entity, survivor_id, merged_id, confidence, merged_at, merged_by_user_id, undone_at,
         undone_by_user_id
  FROM public.merge_log;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.migration_crosswalk AS
  SELECT id, source_system, target_id, source_modified_at, first_run_at, last_run_at
  FROM public.migration_crosswalk;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.old_platform_people AS
  SELECT user_id, consent_source, old_registered_at, source_modified_at, first_imported_at,
         last_imported_at
  FROM public.old_platform_people;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.organisation_role_assignments AS
  SELECT organisation_id, role_id, created_at
  FROM public.organisation_role_assignments;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.organisation_roles AS
  SELECT id, status, deleted_at, version, created_at, updated_at
  FROM public.organisation_roles;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.organisations AS
  SELECT id, public_name_visible, public_logo_visible, first_published_at, status, deleted_at,
         version, created_at, updated_at
  FROM public.organisations;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.points_accounts AS
  SELECT id, subject_kind, subject_id, system_code, unit, opened_at, closed_at
  FROM public.points_accounts;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.points_facts AS
  SELECT person_id, occurred_at, received_at, outcome
  FROM public.points_facts;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.points_obligations AS
  SELECT id, person_account_id, registration_id, opened, netted, remaining, state, opened_at
  FROM public.points_obligations;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.points_postings AS
  SELECT id, debit_account_id, credit_account_id, denomination, amount, project_id, output_id,
         rule_version, attributed_organisation_id, attributed_member_id, reverses_posting_id,
         reverses_occurred_at, occurred_at, recorded_at
  FROM public.points_postings;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.points_prices AS
  SELECT mode, pul_cost, limited_seats, updated_at, updated_by
  FROM public.points_prices;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.points_reserves AS
  SELECT registration_id, person_account_id, price, balance_part, advance_part, state, held_at,
         closed_at
  FROM public.points_reserves;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.points_rule_versions AS
  SELECT version, effective_from, published_by, created_at, kind
  FROM public.points_rule_versions;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.project_experts AS
  SELECT id, project_id, expert_id, role, status, deleted_at, version, created_at, updated_at
  FROM public.project_experts;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.project_organisations AS
  SELECT id, project_id, organisation_id, role_id, is_primary, status, deleted_at, version,
         created_at, updated_at
  FROM public.project_organisations;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.project_output_kinds AS
  SELECT id, status, deleted_at, version, created_at, updated_at
  FROM public.project_output_kinds;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.project_results AS
  SELECT id, project_id, output_kind_id, position, created_at, updated_at
  FROM public.project_results;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.projects AS
  SELECT id, legacy_kind, stage, show_on_home, display_position, default_audience,
         first_published_at, status, deleted_at, version, created_at, updated_at
  FROM public.projects;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.regions AS
  SELECT id, fias_id, created_at, updated_at
  FROM public.regions;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.settlements AS
  SELECT id, fias_id, region_id, retired_at, created_at, updated_at
  FROM public.settlements;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.sign_in_host_records AS
  SELECT last_credential_at, last_finalised_at, expires_at
  FROM public.sign_in_host_records;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.specialties_minzdrav AS
  SELECT id, is_other, frequent_rank, created_at, updated_at
  FROM public.specialties_minzdrav;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.telegram_update_cursor AS
  SELECT bot_id, next_offset, polled_at, failing_update_id, failing_since, updated_at
  FROM public.telegram_update_cursor;--> statement-breakpoint
CREATE OR REPLACE VIEW agent_ro.value_crosswalk AS
  SELECT id, domain, target_id, method, confidence, review_status, reviewed_by_user_id, reviewed_at
  FROM public.value_crosswalk;--> statement-breakpoint
DO $$
DECLARE v record;
BEGIN
  FOR v IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'agent_ro' AND c.relkind = 'v'
  LOOP
    EXECUTE format('ALTER VIEW agent_ro.%I OWNER TO agent_ro_owner', v.relname);
    EXECUTE format('REVOKE ALL ON agent_ro.%I FROM PUBLIC', v.relname);
    EXECUTE format('GRANT SELECT ON agent_ro.%I TO agent_ro', v.relname);
  END LOOP;
END
$$;--> statement-breakpoint
-- A1: «the migrations keep every SECURITY DEFINER function non-executable by
-- PUBLIC» — `agent_ro` holds EXECUTE only through PUBLIC, so this closes every
-- definer-rights path for it. Superuser callers are unaffected.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
  END LOOP;
END
$$;
