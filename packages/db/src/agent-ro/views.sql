-- The `agent_ro` read views, step 2 of 2: one view per table of `public`
-- carrying every column the A1 boundary allows (release-pipeline spec A1
-- «Column manifest»), and the source-column grants of their owner. Runs only
-- after `drop.sql`, in the same transaction, after every migrate (see
-- `drop.sql`). This file is the one source of the views: every view column is
-- declared with its class in `manifest.ts` beside it, every source column it
-- reads in `AGENT_RO_SOURCE_COLUMNS`, and a table with no view is named with its
-- reason in `AGENT_RO_EXCLUDED_TABLES`; `apps/api/test/db/agent-ro.e2e-spec.ts`
-- holds them together against the migrated database and fails a `public` table
-- with neither.
--
-- Each block grants the view owner exactly the source columns its view reads (a
-- view is checked with its owner's privileges, so a column outside these grants
-- cannot be read through a view even if one named it), then creates the view. A
-- block whose table or column a migration dropped or renamed is skipped with a
-- WARNING: the view is simply not re-created, and the e2e fails the stale
-- manifest entry, so the PR that changes the table fixes this file and the
-- manifest with it.

DO $agent_ro$ BEGIN
  GRANT SELECT (id, email_verified, phone_verified, record_status, deactivated_at, deleted_at, created_at, updated_at, avatar_file_id) ON public.users TO agent_ro_owner;
  CREATE VIEW agent_ro.users AS
    SELECT id, email_verified, phone_verified, record_status, deactivated_at, deleted_at, created_at,
           updated_at, avatar_file_id
    FROM public.users;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.users is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, kind_id, state, origin, participation_format, audience, starts_at, duration_min, seats_left, hide_sign_up_count, show_presence_count, version, live_at, recording_expected_by, record_status, deleted_at, created_at, updated_at, cancelled_from, cancellation_reason, replacement_event_id, settlement_id) ON public.events TO agent_ro_owner;
  CREATE VIEW agent_ro.events AS
    SELECT id, kind_id, state, origin, participation_format, audience, starts_at, duration_min,
           seats_left, hide_sign_up_count, show_presence_count, version, live_at,
           recording_expected_by, record_status, deleted_at, created_at, updated_at, cancelled_from,
           cancellation_reason, replacement_event_id, settlement_id
    FROM public.events;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.events is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (event_id, provider, version, record_status, deleted_at) ON public.stream_config TO agent_ro_owner;
  CREATE VIEW agent_ro.stream_config AS
    SELECT event_id, provider, version, record_status, deleted_at
    FROM public.stream_config;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.stream_config is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, state, outcome_unknown, lease_until, stream_version_seen, failure_reason, state_since, created_at, ready_at, finished_at) ON public.event_kinescope_broadcasts TO agent_ro_owner;
  CREATE VIEW agent_ro.event_kinescope_broadcasts AS
    SELECT id, event_id, state, outcome_unknown, lease_until, stream_version_seen, failure_reason,
           state_since, created_at, ready_at, finished_at
    FROM public.event_kinescope_broadcasts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_kinescope_broadcasts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, kind, provider, duration_sec, status, first_published_at, deleted_at, version, created_at, updated_at, poster_file_id) ON public.event_recordings TO agent_ro_owner;
  CREATE VIEW agent_ro.event_recordings AS
    SELECT id, event_id, kind, provider, duration_sec, status, first_published_at, deleted_at,
           version, created_at, updated_at, poster_file_id
    FROM public.event_recordings;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_recordings is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, kind, state, opened_at, closes_at, closed_at, closed_by, transitions, record_status, deleted_at, created_at, updated_at) ON public.event_polls TO agent_ro_owner;
  CREATE VIEW agent_ro.event_polls AS
    SELECT id, event_id, kind, state, opened_at, closes_at, closed_at, closed_by, transitions,
           record_status, deleted_at, created_at, updated_at
    FROM public.event_polls;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_polls is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, poll_id, position, record_status, deleted_at, created_at) ON public.event_poll_options TO agent_ro_owner;
  CREATE VIEW agent_ro.event_poll_options AS
    SELECT id, poll_id, position, record_status, deleted_at, created_at
    FROM public.event_poll_options;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_poll_options is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, poll_id) ON public.event_poll_votes TO agent_ro_owner;
  CREATE VIEW agent_ro.event_poll_votes AS
    SELECT id, poll_id
    FROM public.event_poll_votes;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_poll_votes is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (vote_id, option_id, poll_id) ON public.event_poll_vote_options TO agent_ro_owner;
  CREATE VIEW agent_ro.event_poll_vote_options AS
    SELECT vote_id, option_id, poll_id
    FROM public.event_poll_vote_options;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_poll_vote_options is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, date, position, record_status, deleted_at, created_at, updated_at) ON public.programme_days TO agent_ro_owner;
  CREATE VIEW agent_ro.programme_days AS
    SELECT id, event_id, date, position, record_status, deleted_at, created_at, updated_at
    FROM public.programme_days;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.programme_days is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, day_id, starts_at, ends_at, position, record_status, deleted_at, created_at, updated_at) ON public.programme_sections TO agent_ro_owner;
  CREATE VIEW agent_ro.programme_sections AS
    SELECT id, day_id, starts_at, ends_at, position, record_status, deleted_at, created_at,
           updated_at
    FROM public.programme_sections;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.programme_sections is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, section_id, starts_at, ends_at, organisation_id, position, record_status, deleted_at, created_at, updated_at) ON public.programme_talks TO agent_ro_owner;
  CREATE VIEW agent_ro.programme_talks AS
    SELECT id, section_id, starts_at, ends_at, organisation_id, position, record_status,
           deleted_at, created_at, updated_at
    FROM public.programme_talks;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.programme_talks is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, section_id, expert_id, position, record_status, deleted_at, created_at, updated_at) ON public.programme_section_moderators TO agent_ro_owner;
  CREATE VIEW agent_ro.programme_section_moderators AS
    SELECT id, section_id, expert_id, position, record_status, deleted_at, created_at,
           updated_at
    FROM public.programme_section_moderators;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.programme_section_moderators is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, talk_id, expert_id, position, record_status, deleted_at, created_at, updated_at) ON public.programme_talk_speakers TO agent_ro_owner;
  CREATE VIEW agent_ro.programme_talk_speakers AS
    SELECT id, talk_id, expert_id, position, record_status, deleted_at, created_at,
           updated_at
    FROM public.programme_talk_speakers;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.programme_talk_speakers is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, file_id, position, created_at, updated_at) ON public.event_programme_files TO agent_ro_owner;
  CREATE VIEW agent_ro.event_programme_files AS
    SELECT id, event_id, file_id, position, created_at, updated_at
    FROM public.event_programme_files;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_programme_files is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, file_id, position, created_at, updated_at) ON public.event_photos TO agent_ro_owner;
  CREATE VIEW agent_ro.event_photos AS
    SELECT id, event_id, file_id, position, created_at, updated_at
    FROM public.event_photos;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_photos is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, user_id, event_id, created_at, role) ON public.event_role_grants TO agent_ro_owner;
  CREATE VIEW agent_ro.event_role_grants AS
    SELECT id, user_id, event_id, created_at, role
    FROM public.event_role_grants;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_role_grants is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, user_id, event_id, registered_at, confirmation_mail_status, confirmation_mail_at, account_created_by_intake, record_status, deleted_at, intake_origin) ON public.registrations TO agent_ro_owner;
  CREATE VIEW agent_ro.registrations AS
    SELECT id, user_id, event_id, registered_at, confirmation_mail_status, confirmation_mail_at,
           account_created_by_intake, record_status, deleted_at, intake_origin
    FROM public.registrations;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.registrations is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (registration_id, day, present) ON public.registration_attendance TO agent_ro_owner;
  CREATE VIEW agent_ro.registration_attendance AS
    SELECT registration_id, day, present
    FROM public.registration_attendance;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.registration_attendance is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, registration_id, attended, minutes, completed, basis, rule_version, computed_at) ON public.participation_outcomes TO agent_ro_owner;
  CREATE VIEW agent_ro.participation_outcomes AS
    SELECT id, registration_id, attended, minutes, completed, basis, rule_version, computed_at
    FROM public.participation_outcomes;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.participation_outcomes is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, user_id, event_id, beat_at) ON public.presence_beats TO agent_ro_owner;
  CREATE VIEW agent_ro.presence_beats AS
    SELECT id, user_id, event_id, beat_at
    FROM public.presence_beats;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.presence_beats is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, application_id, author_admin_id, body, created_at) ON public.application_notes TO agent_ro_owner;
  CREATE VIEW agent_ro.application_notes AS
    SELECT id, application_id, author_admin_id, length(body) AS body_length, created_at
    FROM public.application_notes;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.application_notes is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, kind, status, outcome, applicant_user_id, consent_record_id, legacy_record_id, submitted_at, team_notice, receipt_notice, status_changed_at, status_changed_by, closed_at, pd_erased_at, version) ON public.applications TO agent_ro_owner;
  CREATE VIEW agent_ro.applications AS
    SELECT id, kind, status, outcome, applicant_user_id, consent_record_id, legacy_record_id,
           submitted_at, team_notice, receipt_notice, status_changed_at, status_changed_by, closed_at,
           pd_erased_at, version
    FROM public.applications;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.applications is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, created_at) ON public.audit_ledger TO agent_ro_owner;
  CREATE VIEW agent_ro.audit_ledger AS
    SELECT id, event_id, created_at
    FROM public.audit_ledger;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.audit_ledger is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (event_id, kind, opens_at, closes_at, submit_limit, max_age_years) ON public.congress_submission_kind_settings TO agent_ro_owner;
  CREATE VIEW agent_ro.congress_submission_kind_settings AS
    SELECT event_id, kind, opens_at, closes_at, submit_limit, max_age_years
    FROM public.congress_submission_kind_settings;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.congress_submission_kind_settings is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (event_id, first_author_counts) ON public.congress_submission_settings TO agent_ro_owner;
  CREATE VIEW agent_ro.congress_submission_settings AS
    SELECT event_id, first_author_counts
    FROM public.congress_submission_settings;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.congress_submission_settings is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, registration_id, user_id, kind, status, derived_from_id, submitted_at, status_changed_at, revision_due_at, last_letter_status, last_letter_at, reminded_for_closes_at, record_status, deleted_at, created_at, updated_at) ON public.congress_submissions TO agent_ro_owner;
  CREATE VIEW agent_ro.congress_submissions AS
    SELECT id, event_id, registration_id, user_id, kind, status, derived_from_id, submitted_at,
           status_changed_at, revision_due_at, last_letter_status, last_letter_at,
           reminded_for_closes_at, record_status, deleted_at, created_at, updated_at
    FROM public.congress_submissions;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.congress_submissions is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, user_id, captured_at) ON public.consent_records TO agent_ro_owner;
  CREATE VIEW agent_ro.consent_records AS
    SELECT id, user_id, captured_at
    FROM public.consent_records;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.consent_records is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, direction_id, adjacent_direction_id, kind, weight, status, deleted_at, version, created_at, updated_at) ON public.direction_adjacency TO agent_ro_owner;
  CREATE VIEW agent_ro.direction_adjacency AS
    SELECT id, direction_id, adjacent_direction_id, kind, weight, status, deleted_at, version,
           created_at, updated_at
    FROM public.direction_adjacency;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.direction_adjacency is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, direction_id, specialty_minzdrav_id, status, deleted_at, version, created_at, updated_at) ON public.direction_specialties TO agent_ro_owner;
  CREATE VIEW agent_ro.direction_specialties AS
    SELECT id, direction_id, specialty_minzdrav_id, status, deleted_at, version, created_at,
           updated_at
    FROM public.direction_specialties;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.direction_specialties is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, first_published_at, status, deleted_at, version, created_at, updated_at) ON public.directions TO agent_ro_owner;
  CREATE VIEW agent_ro.directions AS
    SELECT id, first_published_at, status, deleted_at, version, created_at, updated_at
    FROM public.directions;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.directions is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, doctor_id, role, status, deleted_at, version, created_at, updated_at) ON public.doctor_specialties TO agent_ro_owner;
  CREATE VIEW agent_ro.doctor_specialties AS
    SELECT id, doctor_id, role, status, deleted_at, version, created_at, updated_at
    FROM public.doctor_specialties;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.doctor_specialties is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, doctor_id, is_primary, valid_from, valid_to, source, match_status, status, deleted_at, version, created_at, updated_at) ON public.doctor_workplaces TO agent_ro_owner;
  CREATE VIEW agent_ro.doctor_workplaces AS
    SELECT id, doctor_id, is_primary, valid_from, valid_to, source, match_status, status, deleted_at, version, created_at, updated_at
    FROM public.doctor_workplaces;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.doctor_workplaces is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, direction_id, status, deleted_at, version, created_at, updated_at) ON public.event_directions TO agent_ro_owner;
  CREATE VIEW agent_ro.event_directions AS
    SELECT id, event_id, direction_id, status, deleted_at, version, created_at, updated_at
    FROM public.event_directions;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_directions is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, expert_id, program_role, position, status, deleted_at, version, created_at, updated_at) ON public.event_experts TO agent_ro_owner;
  CREATE VIEW agent_ro.event_experts AS
    SELECT id, event_id, expert_id, program_role, position, status, deleted_at, version, created_at,
           updated_at
    FROM public.event_experts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_experts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, first_published_at, status, deleted_at, version, created_at, updated_at) ON public.event_kinds TO agent_ro_owner;
  CREATE VIEW agent_ro.event_kinds AS
    SELECT id, first_published_at, status, deleted_at, version, created_at, updated_at
    FROM public.event_kinds;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_kinds is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, organisation_id, role_id, partnership_level_id, is_primary, status, deleted_at, version, created_at, updated_at) ON public.event_organisations TO agent_ro_owner;
  CREATE VIEW agent_ro.event_organisations AS
    SELECT id, event_id, organisation_id, role_id, partnership_level_id, is_primary, status, deleted_at, version,
           created_at, updated_at
    FROM public.event_organisations;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_organisations is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, project_id, status, deleted_at, version, created_at, updated_at) ON public.event_projects TO agent_ro_owner;
  CREATE VIEW agent_ro.event_projects AS
    SELECT id, event_id, project_id, status, deleted_at, version, created_at, updated_at
    FROM public.event_projects;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_projects is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, event_id, specialty_id, is_primary, position, status, deleted_at, version, created_at, updated_at) ON public.event_specialties TO agent_ro_owner;
  CREATE VIEW agent_ro.event_specialties AS
    SELECT id, event_id, specialty_id, is_primary, position, status, deleted_at, version,
           created_at, updated_at
    FROM public.event_specialties;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.event_specialties is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, user_id, first_published_at, status, deleted_at, content_removed_at, version, created_at, updated_at, photo_file_id) ON public.experts TO agent_ro_owner;
  CREATE VIEW agent_ro.experts AS
    SELECT id, user_id, first_published_at, status, deleted_at, content_removed_at, version,
           created_at, updated_at, photo_file_id
    FROM public.experts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.experts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, source_platform, material_id, kind, author_expert_id, partner_organisation_id, published_at, feed_source_id, duration_seconds, preview_state, preview_attempts, source_off, hidden_at, removed_at, created_at, updated_at) ON public.feed_entries TO agent_ro_owner;
  CREATE VIEW agent_ro.feed_entries AS
    SELECT id, source_platform, material_id, kind, author_expert_id, partner_organisation_id,
           published_at, feed_source_id, duration_seconds, preview_state, preview_attempts,
           source_off, hidden_at, removed_at, created_at, updated_at
    FROM public.feed_entries;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.feed_entries is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (feed_source_id, message_id, feed_entry_id, created_at) ON public.feed_entry_messages TO agent_ro_owner;
  CREATE VIEW agent_ro.feed_entry_messages AS
    SELECT feed_source_id, message_id, feed_entry_id, created_at
    FROM public.feed_entry_messages;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.feed_entry_messages is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (feed_source_id, vk_group_id, object_kind, vk_object_id, feed_entry_id, created_at) ON public.feed_entry_vk_objects TO agent_ro_owner;
  CREATE VIEW agent_ro.feed_entry_vk_objects AS
    SELECT feed_source_id, vk_group_id, object_kind, vk_object_id, feed_entry_id, created_at
    FROM public.feed_entry_vk_objects;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.feed_entry_vk_objects is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, platform, enabled, telegram_chat_id, vk_group_id, vk_last_event_at, status, checked_at, version, created_at, updated_at) ON public.feed_sources TO agent_ro_owner;
  CREATE VIEW agent_ro.feed_sources AS
    SELECT id, platform, enabled, telegram_chat_id, vk_group_id, vk_last_event_at, status, checked_at,
           version, created_at, updated_at
    FROM public.feed_sources;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.feed_sources is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (month, calls, updated_at) ON public.feed_vk_call_months TO agent_ro_owner;
  CREATE VIEW agent_ro.feed_vk_call_months AS
    SELECT month, calls, updated_at
    FROM public.feed_vk_call_months;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.feed_vk_call_months is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, kind, size_bytes, created_at) ON public.files TO agent_ro_owner;
  CREATE VIEW agent_ro.files AS
    SELECT id, kind, size_bytes, created_at
    FROM public.files;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.files is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_id, test_id, started_at, submitted_at) ON public.learning_attempts TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_attempts AS
    SELECT id, person_id, test_id, started_at, submitted_at
    FROM public.learning_attempts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_attempts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, school_id, project_id, state, first_published_at, academic_hours, document_kind, partner_organisation_id, position, version, created_at, updated_at) ON public.learning_courses TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_courses AS
    SELECT id, school_id, project_id, state, first_published_at, academic_hours, document_kind,
           partner_organisation_id, position, version, created_at, updated_at
    FROM public.learning_courses;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_courses is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_id, step_id, item_ref, source, occurred_at, recorded_at) ON public.learning_facts TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_facts AS
    SELECT id, person_id, step_id, item_ref, source, occurred_at, recorded_at
    FROM public.learning_facts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_facts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_id, step_id, text, at) ON public.learning_feedback TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_feedback AS
    SELECT id, person_id, step_id, length(text) AS text_length, at
    FROM public.learning_feedback;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_feedback is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, lesson_id, event_id, position, participation, substitute_for_id, created_at, updated_at) ON public.learning_lesson_events TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_lesson_events AS
    SELECT id, lesson_id, event_id, position, participation, substitute_for_id, created_at, updated_at
    FROM public.learning_lesson_events;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_lesson_events is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (person_id, lesson_id, stars, at) ON public.learning_lesson_ratings TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_lesson_ratings AS
    SELECT person_id, lesson_id, stars, at
    FROM public.learning_lesson_ratings;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_lesson_ratings is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, module_id, project_id, position, state, first_published_at, version, created_at, updated_at) ON public.learning_lessons TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_lessons AS
    SELECT id, module_id, project_id, position, state, first_published_at, version, created_at, updated_at
    FROM public.learning_lessons;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_lessons is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_id, school_id, requested_at, state) ON public.learning_mentoring_requests TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_mentoring_requests AS
    SELECT id, person_id, school_id, requested_at, state
    FROM public.learning_mentoring_requests;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_mentoring_requests is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, course_id, position, club_event_id, version, created_at, updated_at) ON public.learning_modules TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_modules AS
    SELECT id, course_id, position, club_event_id, version, created_at, updated_at
    FROM public.learning_modules;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_modules is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (person_id, item_id, since, cause_kind, reason_rule_change_id, reason_while_locked) ON public.learning_node_status TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_node_status AS
    SELECT person_id, item_id, since, cause_kind, reason_rule_change_id, reason_while_locked
    FROM public.learning_node_status;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_node_status is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, question_id, position, correct, created_at) ON public.learning_options TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_options AS
    SELECT id, question_id, position, correct, created_at
    FROM public.learning_options;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_options is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, version, created_at, updated_at) ON public.learning_presets TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_presets AS
    SELECT id, version, created_at, updated_at
    FROM public.learning_presets;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_presets is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, question_id, position, created_at) ON public.learning_question_items TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_question_items AS
    SELECT id, question_id, position, created_at
    FROM public.learning_question_items;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_question_items is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, question_id, position, created_at) ON public.learning_question_pairs TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_question_pairs AS
    SELECT id, question_id, position, created_at
    FROM public.learning_question_pairs;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_question_pairs is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, test_id, position, statement_true, corrective_step_id, removed_at, created_at) ON public.learning_questions TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_questions AS
    SELECT id, test_id, position, statement_true, corrective_step_id, removed_at, created_at
    FROM public.learning_questions;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_questions is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_id, course_id, stars, text, state, submitted_at, moderated_at, version) ON public.learning_reviews TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_reviews AS
    SELECT id, person_id, course_id, stars, length(text) AS text_length, state, submitted_at, moderated_at, version
    FROM public.learning_reviews;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_reviews is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, subject, earned_progress, at, recomputed_at) ON public.learning_rule_changes TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_rule_changes AS
    SELECT id, subject, earned_progress, at, recomputed_at
    FROM public.learning_rule_changes;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_rule_changes is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, scope_kind, applied_preset_id, version, created_at, updated_at) ON public.learning_rule_layers TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_rule_layers AS
    SELECT id, scope_kind, applied_preset_id, version, created_at, updated_at
    FROM public.learning_rule_layers;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_rule_layers is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (person_id, school_id, state, registered_at, withdrawn_at, notified_at) ON public.learning_school_interests TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_school_interests AS
    SELECT person_id, school_id, state, registered_at, withdrawn_at, notified_at
    FROM public.learning_school_interests;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_school_interests is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, direction_id, lead_expert_id, project_id, state, version, created_at, updated_at) ON public.learning_schools TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_schools AS
    SELECT id, direction_id, lead_expert_id, project_id, state, version, created_at, updated_at
    FROM public.learning_schools;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_schools is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, lesson_id, position, duration_min, partner_organisation_id, companion, provider, media_size_bytes, removed_at, version, created_at, updated_at) ON public.learning_steps TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_steps AS
    SELECT id, lesson_id, position, duration_min, partner_organisation_id, companion, provider,
           media_size_bytes, removed_at, version, created_at, updated_at
    FROM public.learning_steps;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_steps is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, step_id, kind, scope_item, version, created_at, updated_at) ON public.learning_tests TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_tests AS
    SELECT id, step_id, kind, scope_item, version, created_at, updated_at
    FROM public.learning_tests;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_tests is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, master_id, state, outcome_unknown, duration_sec, lease_until, created_at, updated_at, finished_at) ON public.learning_video_handoffs TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_video_handoffs AS
    SELECT id, master_id, state, outcome_unknown, duration_sec, lease_until, created_at, updated_at,
           finished_at
    FROM public.learning_video_handoffs;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_video_handoffs is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, step_id, part_id, declared_size_bytes, size_bytes, state, created_at, stored_at) ON public.learning_video_masters TO agent_ro_owner;
  CREATE VIEW agent_ro.learning_video_masters AS
    SELECT id, step_id, part_id, declared_size_bytes, size_bytes, state, created_at, stored_at
    FROM public.learning_video_masters;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.learning_video_masters is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, kind, expert_id, partner_organisation_id, status, first_published_at, version, created_at, updated_at) ON public.materials TO agent_ro_owner;
  CREATE VIEW agent_ro.materials AS
    SELECT id, kind, expert_id, partner_organisation_id, status, first_published_at, version,
           created_at, updated_at
    FROM public.materials;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.materials is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, settlement_id, parent_id, retired_at, created_at, updated_at) ON public.med_organisations TO agent_ro_owner;
  CREATE VIEW agent_ro.med_organisations AS
    SELECT id, settlement_id, parent_id, retired_at, created_at, updated_at
    FROM public.med_organisations;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.med_organisations is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, status, execution_state, cleanup_kind, entity_kind, entity_id, slot, lease_epoch, lease_expires_at, last_error, attempt_count, deleted_at, completed_at, created_at, updated_at) ON public.media_cleanup_jobs TO agent_ro_owner;
  CREATE VIEW agent_ro.media_cleanup_jobs AS
    SELECT id, status, execution_state, cleanup_kind, entity_kind, entity_id, slot, lease_epoch,
           lease_expires_at, last_error, attempt_count, deleted_at, completed_at, created_at,
           updated_at
    FROM public.media_cleanup_jobs;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.media_cleanup_jobs is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_id, role_in_organisation, valid_from, valid_to, revoked_at, revoked_by, source, version, created_at, updated_at) ON public.memberships TO agent_ro_owner;
  CREATE VIEW agent_ro.memberships AS
    SELECT id, person_id, role_in_organisation, valid_from, valid_to, revoked_at, revoked_by, source, version, created_at, updated_at
    FROM public.memberships;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.memberships is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, entity, left_id, right_id, confidence, status, decided_at, decided_by_user_id, merge_log_id, created_at) ON public.merge_candidates TO agent_ro_owner;
  CREATE VIEW agent_ro.merge_candidates AS
    SELECT id, entity, left_id, right_id, confidence, status, decided_at, decided_by_user_id,
           merge_log_id, created_at
    FROM public.merge_candidates;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.merge_candidates is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, entity, survivor_id, merged_id, confidence, merged_at, merged_by_user_id, undone_at, undone_by_user_id) ON public.merge_log TO agent_ro_owner;
  CREATE VIEW agent_ro.merge_log AS
    SELECT id, entity, survivor_id, merged_id, confidence, merged_at, merged_by_user_id, undone_at,
           undone_by_user_id
    FROM public.merge_log;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.merge_log is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_id, channel, sent_at, delivery_status, status_at, provider, failure_class, source) ON public.message_log TO agent_ro_owner;
  CREATE VIEW agent_ro.message_log AS
    SELECT id, person_id, channel, sent_at, delivery_status, status_at, provider, failure_class,
           source
    FROM public.message_log;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.message_log is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, source_system, target_id, source_modified_at, first_run_at, last_run_at) ON public.migration_crosswalk TO agent_ro_owner;
  CREATE VIEW agent_ro.migration_crosswalk AS
    SELECT id, source_system, target_id, source_modified_at, first_run_at, last_run_at
    FROM public.migration_crosswalk;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.migration_crosswalk is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (user_id, consent_source, old_registered_at) ON public.old_platform_people TO agent_ro_owner;
  CREATE VIEW agent_ro.old_platform_people AS
    SELECT user_id, consent_source, old_registered_at
    FROM public.old_platform_people;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.old_platform_people is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (organisation_id, role_id, created_at) ON public.organisation_role_assignments TO agent_ro_owner;
  CREATE VIEW agent_ro.organisation_role_assignments AS
    SELECT organisation_id, role_id, created_at
    FROM public.organisation_role_assignments;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.organisation_role_assignments is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, status, deleted_at, version, created_at, updated_at) ON public.organisation_roles TO agent_ro_owner;
  CREATE VIEW agent_ro.organisation_roles AS
    SELECT id, status, deleted_at, version, created_at, updated_at
    FROM public.organisation_roles;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.organisation_roles is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, public_name_visible, public_logo_visible, catalogue_hidden, med_organisation_id, first_published_at, status, deleted_at, version, created_at, updated_at, logo_file_id) ON public.organisations TO agent_ro_owner;
  CREATE VIEW agent_ro.organisations AS
    SELECT id, public_name_visible, public_logo_visible, catalogue_hidden, med_organisation_id, first_published_at, status,
           deleted_at, version, created_at, updated_at, logo_file_id
    FROM public.organisations;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.organisations is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, position, status, deleted_at, version, created_at, updated_at) ON public.partnership_levels TO agent_ro_owner;
  CREATE VIEW agent_ro.partnership_levels AS
    SELECT id, position, status, deleted_at, version, created_at, updated_at
    FROM public.partnership_levels;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.partnership_levels is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, subject_kind, subject_id, system_code, unit, opened_at, closed_at) ON public.points_accounts TO agent_ro_owner;
  CREATE VIEW agent_ro.points_accounts AS
    SELECT id, subject_kind, subject_id, system_code, unit, opened_at, closed_at
    FROM public.points_accounts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.points_accounts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (person_id, occurred_at, received_at, outcome) ON public.points_facts TO agent_ro_owner;
  CREATE VIEW agent_ro.points_facts AS
    SELECT person_id, occurred_at, received_at, outcome
    FROM public.points_facts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.points_facts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, person_account_id, registration_id, opened, netted, remaining, state, opened_at) ON public.points_obligations TO agent_ro_owner;
  CREATE VIEW agent_ro.points_obligations AS
    SELECT id, person_account_id, registration_id, opened, netted, remaining, state, opened_at
    FROM public.points_obligations;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.points_obligations is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, debit_account_id, credit_account_id, denomination, amount, project_id, output_id, rule_version, attributed_organisation_id, attributed_member_id, reverses_posting_id, reverses_occurred_at, occurred_at, recorded_at) ON public.points_postings TO agent_ro_owner;
  CREATE VIEW agent_ro.points_postings AS
    SELECT id, debit_account_id, credit_account_id, denomination, amount, project_id, output_id,
           rule_version, attributed_organisation_id, attributed_member_id, reverses_posting_id,
           reverses_occurred_at, occurred_at, recorded_at
    FROM public.points_postings;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.points_postings is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (mode, pul_cost, limited_seats, updated_at, updated_by) ON public.points_prices TO agent_ro_owner;
  CREATE VIEW agent_ro.points_prices AS
    SELECT mode, pul_cost, limited_seats, updated_at, updated_by
    FROM public.points_prices;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.points_prices is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (registration_id, person_account_id, price, balance_part, advance_part, state, held_at, closed_at) ON public.points_reserves TO agent_ro_owner;
  CREATE VIEW agent_ro.points_reserves AS
    SELECT registration_id, person_account_id, price, balance_part, advance_part, state, held_at,
           closed_at
    FROM public.points_reserves;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.points_reserves is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (version, effective_from, published_by, created_at, kind) ON public.points_rule_versions TO agent_ro_owner;
  CREATE VIEW agent_ro.points_rule_versions AS
    SELECT version, effective_from, published_by, created_at, kind
    FROM public.points_rule_versions;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.points_rule_versions is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, project_id, expert_id, role, status, deleted_at, version, created_at, updated_at) ON public.project_experts TO agent_ro_owner;
  CREATE VIEW agent_ro.project_experts AS
    SELECT id, project_id, expert_id, role, status, deleted_at, version, created_at, updated_at
    FROM public.project_experts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.project_experts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, project_id, organisation_id, role_id, partnership_level_id, is_primary, status, deleted_at, version, created_at, updated_at) ON public.project_organisations TO agent_ro_owner;
  CREATE VIEW agent_ro.project_organisations AS
    SELECT id, project_id, organisation_id, role_id, partnership_level_id, is_primary, status, deleted_at, version,
           created_at, updated_at
    FROM public.project_organisations;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.project_organisations is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, status, deleted_at, version, created_at, updated_at) ON public.project_output_kinds TO agent_ro_owner;
  CREATE VIEW agent_ro.project_output_kinds AS
    SELECT id, status, deleted_at, version, created_at, updated_at
    FROM public.project_output_kinds;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.project_output_kinds is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, project_id, output_kind_id, position, created_at, updated_at) ON public.project_results TO agent_ro_owner;
  CREATE VIEW agent_ro.project_results AS
    SELECT id, project_id, output_kind_id, position, created_at, updated_at
    FROM public.project_results;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.project_results is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, legacy_kind, stage, show_on_home, display_position, default_audience, first_published_at, status, deleted_at, version, created_at, updated_at, cover_file_id) ON public.projects TO agent_ro_owner;
  CREATE VIEW agent_ro.projects AS
    SELECT id, legacy_kind, stage, show_on_home, display_position, default_audience,
           first_published_at, status, deleted_at, version, created_at, updated_at, cover_file_id
    FROM public.projects;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.projects is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, fias_id, created_at, updated_at) ON public.regions TO agent_ro_owner;
  CREATE VIEW agent_ro.regions AS
    SELECT id, fias_id, created_at, updated_at
    FROM public.regions;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.regions is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, fias_id, region_id, retired_at, created_at, updated_at) ON public.settlements TO agent_ro_owner;
  CREATE VIEW agent_ro.settlements AS
    SELECT id, fias_id, region_id, retired_at, created_at, updated_at
    FROM public.settlements;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.settlements is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (last_credential_at, last_finalised_at, expires_at) ON public.sign_in_host_records TO agent_ro_owner;
  CREATE VIEW agent_ro.sign_in_host_records AS
    SELECT last_credential_at, last_finalised_at, expires_at
    FROM public.sign_in_host_records;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.sign_in_host_records is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, is_other, frequent_rank, created_at, updated_at) ON public.specialties_minzdrav TO agent_ro_owner;
  CREATE VIEW agent_ro.specialties_minzdrav AS
    SELECT id, is_other, frequent_rank, created_at, updated_at
    FROM public.specialties_minzdrav;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.specialties_minzdrav is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (bot_id, next_offset, polled_at, failing_update_id, failing_since, updated_at) ON public.telegram_update_cursor TO agent_ro_owner;
  CREATE VIEW agent_ro.telegram_update_cursor AS
    SELECT bot_id, next_offset, polled_at, failing_update_id, failing_since, updated_at
    FROM public.telegram_update_cursor;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.telegram_update_cursor is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, user_id, kind, is_primary, source, created_at) ON public.user_contacts TO agent_ro_owner;
  CREATE VIEW agent_ro.user_contacts AS
    SELECT id, user_id, kind, is_primary, source, created_at
    FROM public.user_contacts;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.user_contacts is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$ BEGIN
  GRANT SELECT (id, domain, target_id, method, confidence, review_status, reviewed_by_user_id, reviewed_at) ON public.value_crosswalk TO agent_ro_owner;
  CREATE VIEW agent_ro.value_crosswalk AS
    SELECT id, domain, target_id, method, confidence, review_status, reviewed_by_user_id, reviewed_at
    FROM public.value_crosswalk;
EXCEPTION WHEN undefined_table OR undefined_column THEN
  RAISE WARNING 'agent_ro.value_crosswalk is not re-created: %', SQLERRM;
END $agent_ro$;

DO $agent_ro$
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
$agent_ro$;

-- A1: «the migrations keep every SECURITY DEFINER function non-executable by
-- PUBLIC» — `agent_ro` holds EXECUTE only through PUBLIC, so this closes every
-- definer-rights path for it, a function a migration just added included.
-- Superuser callers are unaffected.
DO $agent_ro$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', f.sig);
  END LOOP;
END
$agent_ro$;
