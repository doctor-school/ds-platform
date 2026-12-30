-- Joins of people, links to the books and integrity of the moved old-platform data (#4855).
-- How to run and read: README.md. Output: check | count | expected, some with a detail. Counts only.

\set ON_ERROR_STOP on
\set QUIET on
-- A failed cast quotes the stored value in its message, so only the error code is shown.
\set VERBOSITY sqlstate
-- Read-only whatever the caller set: the second line covers a transaction that is open already.
\set AUTOCOMMIT on
set default_transaction_read_only = on;
set transaction_read_only = on;
set statement_timeout = '120s';
set jit = off;
-- /dev/shm of the stage container is too small for parallel workers.
set max_parallel_workers_per_gather = 0;
-- The raw tables have no statistics: the planner would take nested loops over tens of thousands of rows.
set enable_nestloop = off;
set work_mem = '96MB';
\pset format unaligned
\pset tuples_only on
\pset fieldsep ' | '

-- The type of a settlement written before or after its name; the legal forms of a state or municipal institution
-- (LOCAL_LEGAL_FORMS and FEDERAL_LEGAL_FORMS of apps/api/src/old-platform-migration/cleansing/med-organisation-key.ts).
\set PLACE_TYPE '(^|[^а-я])(г|город|пос|п|с|д|пгт|рп|ст-ца)(?![а-я])[.]?'
\set STATE_FORM '(^| )(гбуз|гауз|гкуз|гобуз|гуз|гбу|гау|гку|гу|гбоу|гаоу|гбпоу|гапоу|гуп|обуз|огбуз|огауз|огкуз|огуз|огбу|огку|огау|кгбуз|кгауз|кгкуз|кгуз|кгбу|кгку|когбуз|когкуз|спбгбуз|тогбуз|логбуз|бузоо|буз|ауз|бу|ку|ау|мбуз|мауз|мкуз|ммбуз|ммуз|муз|мбу|мау|мку|муп|мп|му|фгбу|фгау|фгку|фгу|фгбуз|фгкуз|фгуз|фгуп|фгбоу|фгаоу|фгбвоу|фгквоу|фгбну|фгану|фбу|фку|фбуз|фкуз|фбун)( |$)'
\set PATR '(ович|евич|ьич|мич|нич|овна|евна|ична|шна|оглы|кызы|кизи|угли)$'
-- isGeneralName of med-organisation-key.ts, word by word (digits after a word dropped for the first two): a word that
-- is a legal form, a generic abbreviation, a region, a joining word (GENERIC_SET) or of a generic stem (GENERIC_WORD,
-- with ENDINGS), or one of GENERAL_NAME_WORD, is no part of the name. Keep these lists equal to that file.
\set GENERIC_SET '^(гбуз|гауз|гкуз|гобуз|гуз|гбу|гау|гку|гу|гбоу|гаоу|гбпоу|гапоу|гуп|обуз|огбуз|огауз|огкуз|огуз|огбу|огку|огау|кгбуз|кгауз|кгкуз|кгуз|кгбу|кгку|когбуз|когкуз|спбгбуз|тогбуз|логбуз|бузоо|буз|ауз|бу|ку|ау|мбуз|мауз|мкуз|ммбуз|ммуз|муз|мбу|мау|мку|муп|мп|му|фгбу|фгау|фгку|фгу|фгбуз|фгкуз|фгуз|фгуп|фгбоу|фгаоу|фгбвоу|фгквоу|фгбну|фгану|фбу|фку|фбуз|фкуз|фбун|ооо|оао|зао|пао|нао|ао|одо|тоо|ип|чп|нуз|чуз|чу|чоу|ноу|ано|анко|нко|нп|бсмп|гбсмп|ссмп|смп|ссп|гб|гкб|цгб|цгкб|дгб|дгкб|мб|кб|дб|дкб|об|окб|одб|одкб|рб|ркб|рдб|рдкб|ккб|кдкб|цкб|црб|црп|крб|уб|иб|гиб|икб|пб|опб|гп|дп|дгп|гдп|рп|кп|кдп|кдц|кдо|дц|лдц|мц|ммц|пц|опц|рц|цр|роддом|рд|жк|сп|гсп|од|окд|онкодиспансер|квд|кожвендиспансер|птд|пнд|нд|ркод|окод|вфд|мсч|медсанчасть|фап|ва|цовп|нии|нмиц|нкц|гвв|фмба|мвд|ржд|мз|рф|мо|ло|но|нсо|ро|со|то|уо|во|ко|по|яо|хмао|янао|чао|еао|югра|югры|кк|ск|пк|хк|ак|зк|рт|рк|рм|рх|ри|рс|рся|рмэ|рсо|ур|чр|кбр|кчр|днр|лнр|спб|мск|и|в|на|при|для|с|им|имени|обл|респ|гор|дом|врач|город|города|край|края)$'
\set GENERIC_WORD '^(поликлиник|больниц|клиник|госпитал|диспансер|санатор|профилактори|центр|амбулатор|стационар|отделен|филиал|кабинет|практик|аптек|лаборатор|травмпункт|травмопункт|здравпункт|пункт|станци|подстанци|служб|консультаци|медцентр|медклиник|медпункт|медсанчаст|институт|медико|медикосанитарн|санитарн|санитарно|част|университет|академи|кафедр|колледж|факультет|комплекс|городск|областн|районн|краев|республиканск|окружн|межрайонн|участков|сельск|центральн|головн|област|район|республик|государственн|муниципальн|федеральн|национальн|частн|детск|взросл|женск|семейн|клиническ|медицинск|лечебн|лечебно|профилактическ|консультативн|консультативно|диагностическ|многопрофильн|специализированн|амбулаторн|амбулаторно|поликлиническ|научн|научно|исследовательск|образовательн|практическ|военн|ветеран|войн|ведомственн|врачебн|скор|неотложн|помощ|восстановительн|неврологическ|психоневрологическ|психиатрическ|наркологическ|стоматологическ|стоматологи|онкологическ|инфекционн|туберкулезн|противотуберкулезн|фтизиатрическ|кожн|кожно|венерологическ|дерматологическ|дерматовенерологическ|кардиологическ|эндокринологическ|офтальмологическ|глазн|ортопедическ|травматологическ|хирургическ|терапевтическ|педиатрическ|перинатальн|родильн|гинекологическ|акушерск|акушерско|фельдшерск|фельдшерско|урологическ|косметологическ|косметологи|реабилитационн|реабилитаци|физкультурн|врачебно|гериатрическ|паллиативн|министерств|минздрав|здравоохранен|департамент|управлен|российск|росси|федераци|бюджетн|казенн|автономн|унитарн|учрежден|предприяти|обществ|ограниченн|ответственност|акционерн|закрыт|открыт|публичн|некоммерческ|организаци|индивидуальн|ассоциаци|фонд|предпринимател|высш|образован|профессиональн)(а|я|ы|и|е|о|у|ю|ь|й|ая|яя|ое|ее|ые|ие|ый|ий|ой|ей|ого|его|ому|ему|ым|им|ом|ем|ых|их|ыми|ими|ую|юю|ия|ии|ию|ам|ами|ью|ов|ев)?$'
\set GENERAL_NAME_WORD '^(доктор|доктора|медик|медикал|медицина|медицины|мед|здоровье|здоровья|семья|семьи|плюс|наш|наша|наше|ваш|ваша|ваше|мой|моя|мое)$'

-- The moved people: a part shared by most queries.
\set MP 'mp as materialized (select user_id from old_platform_people)'

\echo === I1 crosswalk and people
with :MP,
cw as materialized (select * from migration_crosswalk),
u as materialized (select id, record_status::text rs, deactivated_at from users),
e as materialized (select id, user_id from experts)
select 'I1.1 moved people', count(*), 'track' from mp
union all
select 'I1.2 crosswalk rows to users', count(*), 'track' from cw where target_table = 'users'
union all
select 'I1.3 crosswalk row -> no user', count(*), '0'
from cw left join u on u.id = target_id
where target_table = 'users' and u.id is null
union all
select 'I1.4 crosswalk row -> user not marked as moved', count(*), '0'
from cw left join mp on user_id = target_id
where target_table = 'users' and user_id is null
union all
select 'I1.5 moved person without crosswalk row', count(*), '0'
from mp where user_id not in (select target_id from cw where target_table = 'users')
union all
select 'I1.6 crosswalk row -> retired or deactivated user', count(*), '0 until the first merge'
from cw join u on u.id = target_id
where target_table = 'users' and (rs <> 'active' or deactivated_at is not null)
union all
select 'I1.7 crosswalk row -> no expert', count(*), '0'
from cw left join e on e.id = target_id
where target_table = 'experts' and e.id is null
union all
select 'I1.8 expert -> missing, retired or deactivated account', count(*), '0'
from e left join u on u.id = e.user_id
where e.user_id is not null and (u.id is null or rs <> 'active' or deactivated_at is not null);

with cw as materialized (
  select source_entity ent, source_id sid from migration_crosswalk where source_entity <> 'files'
),
r as materialized (
  select 'users' ent, "unique id" sid from raw_bubble.users
  union all select 'webuser', id from raw_directual.webuser
  union all select 'all_users', id from raw_directual.all_users
  union all select 'loose_users', id from raw_directual.loose_users
  union all select 'new_users', id from raw_directual.new_users
  union all
  select 'response', r.id || '#' || o
  from raw_directual.response r, jsonb_array_elements(r.response::jsonb) with ordinality x(e, o)
  union all select 'exchange_datawebhookdata', id from raw_directual.exchange_datawebhookdata
  union all select 'speakers', "unique id" from raw_bubble.speakers
  union all select 'sendmail', id from raw_directual.sendmail
  union all select 'maillog', id from raw_directual.maillog
  union all select 'sendler_log', id from raw_directual.sendler_log
  union all select 'feedback_form_ds', id from raw_directual.feedback_form_ds
  union all select 'support_questions', "unique id" from raw_bubble.support_questions
  union all select 'partners', "unique id" from raw_bubble.partners
  union all select 'projects', "unique id" from raw_bubble.projects
  union all select 'project', id from raw_directual.project
  union all select 'partnertypes', "unique id" from raw_bubble.partnertypes
  union all select 'partners_projects', "unique id" from raw_bubble.partners_projects
  union all select 'partners_projects', id from raw_directual.partners_projects
  union all select 'events', "unique id" from raw_bubble.events
  union all select 'event', id from raw_directual.event
  union all select 'event_people', "unique id" from raw_bubble.event_people
  union all select 'event_people', id from raw_directual.event_people
  union all select 'time_blocks', "unique id" from raw_bubble.time_blocks
  union all select 'time_blocks', id from raw_directual.time_blocks
  union all select 'blocks', "unique id" from raw_bubble.blocks
  union all select 'programms', "unique id" from raw_bubble.programms
  union all select 'program', id from raw_directual.program
  union all select 'eventprogramfiles', "unique id" from raw_bubble.eventprogramfiles
  union all select 'user_events', "unique id" from raw_bubble.user_events
  union all select 'userevent', id from raw_directual.userevent
)
select 'I1.9 crosswalk row whose source record is not in raw: ' || ent, count(*) filter (where r.sid is null), '0'
from cw left join r using (ent, sid)
group by ent
order by 1;

-- The crosswalk row of a file has a normalized address for its source record. The cells are FILE_COLUMNS of
-- apps/api/src/old-platform-migration/files/file-columns.ts; they are split and normalized as addressesIn of
-- old-files.ts does it. Keep both equal to those files;
-- files-plan.spec.ts of apps/api compares the columns. A file none of these cells holds is an attachment there,
-- so its address may be in no cell (I1.15), and one that is in a cell got the wrong kind (I1.16).
with cell(v) as (
  select "profilePhoto" from raw_bubble.users
  union all select "profilePhoto" from raw_directual.webuser
  union all select avatar from raw_directual.all_users
  union all select photo from raw_bubble.speakers
  union all select logo from raw_bubble.partners
  union all select unnest(array[cover, logo]) from raw_bubble.projects
  union all select unnest(array[place_image, program_file, report_photos, logo]) from raw_bubble.events
  union all select unnest(array[place_image, program_file, report_photos, logo]) from raw_directual.event
  union all select file from raw_bubble.eventprogramfiles
  union all select logo from raw_directual.partner
  union all select unnest(array[logo, cover]) from raw_directual.project
  union all select "newsCover" from raw_bubble.news
),
a as materialized (
  select distinct regexp_replace(btrim(part, E' \t\u00a0'), '^(https?:)?//', 'https://', 'i') address
  from cell, regexp_split_to_table(v, E'[],;|"\'[\r\n]+|\\s+(?=(?:https?:)?//)', 'i') part
  where btrim(part, E' \t\u00a0') ~* '^(https?:)?//[^/[:space:]]'
),
f as materialized (
  -- in_raw: the address itself; file_in_raw: this or another address of the same file.
  -- A files row that is gone has no kind, so it is no attachment.
  select address is not null in_raw, bool_or(address is not null) over (partition by target_id) file_in_raw,
    coalesce(files.kind::text = 'attachment', false) attachment
  from migration_crosswalk left join a on address = source_id left join files on files.id = target_id
  where source_entity = 'files'
)
select 'I1.15 crosswalk row of a file whose address is in no raw cell', count(*) filter (where not file_in_raw and not attachment), '0'
from f
union all
select 'I1.15   left out, another address of the same file is in a raw cell', count(*) filter (where file_in_raw and not in_raw), 'track'
from f
union all
select 'I1.15   left out, the file is an attachment', count(*) filter (where not file_in_raw and attachment), 'track'
from f
union all
select 'I1.16 crosswalk row of an attachment whose address is in a raw cell', count(*) filter (where in_raw and attachment), '0'
from f;

-- The old letters and support requests: a crosswalk row for every row, a row for every crosswalk row.
with cw as materialized (
  select target_table tt, target_id tid from migration_crosswalk
  where target_table in ('message_log', 'applications')
),
m as materialized (select id from message_log where source = 'migration'),
a as materialized (select id, team_notice, receipt_notice from applications where kind = 'support')
select 'I1.10 crosswalk row -> no old letter', count(*), '0'
from cw left join m on id = tid
where tt = 'message_log' and id is null
union all
select 'I1.11 old letter without crosswalk row', count(*), '0; stage: the golden rows'
from m where id not in (select tid from cw where tt = 'message_log')
union all
select 'I1.12 crosswalk row -> no support request', count(*), '0'
from cw left join a on id = tid
where tt = 'applications' and id is null
union all
select 'I1.13 support request without crosswalk row', count(*), '0; stage: the golden rows'
from a where id not in (select tid from cw where tt = 'applications')
union all
select 'I1.14 support request with a notice', count(*), '0'
from a where team_notice <> 'imported' or receipt_notice <> 'not_applicable';

-- The old partners and projects: every one with a title has a crosswalk row, and every crosswalk row a DS row.
with cw as materialized (
  select source_system::text sys, source_entity ent, source_id sid, target_table tt, target_id tid
  from migration_crosswalk
  where target_table in ('organisations', 'projects', 'project_organisations')
),
r as materialized (
  select 'bubble' sys, 'partners' ent, "unique id" sid, title from raw_bubble.partners
  union all select 'bubble', 'projects', "unique id", title from raw_bubble.projects
  union all
  select 'directual', 'project', id, title from raw_directual.project
  where id not in (select "unique id" from raw_bubble.projects)
),
d as materialized (
  select 'organisations' tt, id from organisations
  union all select 'projects', id from projects
  union all select 'project_organisations', id from project_organisations
)
select 'I1.17 old partner or project with a title, not carried', count(*), '0'
from r left join cw using (sys, ent, sid)
where btrim(coalesce(title, '')) <> '' and cw.sid is null
union all
select 'I1.18 old partner or project without a title, not carried', count(*), 'track'
from r left join cw using (sys, ent, sid)
where btrim(coalesce(title, '')) = '' and cw.sid is null
union all
select 'I1.19 crosswalk row -> no organisation, project or link of them', count(*), '0'
from cw left join d on d.tt = cw.tt and d.id = cw.tid
where d.id is null
union all
select 'I1.20 two old projects in one project', count(*), '0'
from (select 1 from cw where tt = 'projects' group by tid having count(*) > 1) z
union all
select 'I1.21 organisation of an old partner, not retired, without the investor role', count(distinct tid), '0 until an editor removes one'
from cw join organisations g on g.id = tid
where tt = 'organisations' and g.status <> 'retired' and tid not in (
  select a.organisation_id
  from organisation_role_assignments a join organisation_roles o on o.id = a.role_id
  where o.slug = 'investor'
);

-- The old events and their links. A list cell holds ids; an old partner is found by its title, as the import finds it.
with cw as materialized (
  select source_system::text sys, source_entity ent, source_id sid, target_table tt, target_id tid
  from migration_crosswalk
  where target_table in ('events', 'event_organisations', 'projects', 'organisations')
),
r as materialized (
  select 'bubble' sys, 'events' ent, "unique id" sid, title, "desc" descr, coalesce(address, '') || coalesce(city, '') place,
    partners, coalesce(report_videos, '') video
  from raw_bubble.events
  union all
  select 'directual', 'event', id, title, "desc", coalesce(address, '') || coalesce(city, ''), partners, coalesce(report_videos, '')
  from raw_directual.event
  where id not in (select "unique id" from raw_bubble.events)
),
-- The moved events, each once: a row that repeats an event of Bubble leads to the same one.
m as materialized (
  select e.* from events e where id in (select tid from cw where tt = 'events')
),
-- Raw rows with their event; of a repeat only Bubble's.
j as materialized (
  select r.*, e.id eid, e.description, e.venue
  from r join cw using (sys, ent, sid) join m e on e.id = tid
  where r.sys = 'bubble' or tid not in (select tid from cw where sys = 'bubble' and ent = 'events')
),
d as materialized (
  select 'events' tt, id from events
  union all select 'event_organisations', id from event_organisations
)
select 'I1.22 old event of Bubble with a title, not carried', count(*), '0'
from r left join cw using (sys, ent, sid)
where sys = 'bubble' and btrim(coalesce(title, '')) <> '' and cw.sid is null
union all
select 'I1.23 old event of Directual alone with a title, not carried', count(*), '15: 14 drafts nobody joined, 1 from 1970'
from r left join cw using (sys, ent, sid)
where sys = 'directual' and btrim(coalesce(title, '')) <> '' and cw.sid is null
union all
select 'I1.24 crosswalk row -> no event or link of an organisation', count(*), '0'
from cw left join d on d.tt = cw.tt and d.id = cw.tid
where cw.tt in ('events', 'event_organisations') and d.id is null
union all
select 'I1.25 two old events in one event', count(*), '11: the 12 repeats of Directual, two of one event'
from (select 1 from cw where tt = 'events' group by tid having count(*) > 1) z
union all
select 'I1.26 moved event in the archive', count(*), 'track; 956 after the first run'
from m where state = 'in_archive'
union all
select 'I1.27 event in the archive without a published recording', count(*), '0'
from m where state = 'in_archive' and id not in (
  select event_id from event_recordings where status = 'published' and deleted_at is null
)
union all
select 'I1.28 old event with a video and no recording', count(*), '2: a link with a key, a title in place of a link'
from j where btrim(video) <> '' and eid not in (select event_id from event_recordings)
union all
select 'I1.29 moved event for doctors without one primary specialty', count(*), '0'
from m where audience = 'doctors' and 1 <> (
  select count(*) from event_specialties s where s.event_id = m.id and s.status = 'active' and s.is_primary
)
union all
select 'I1.30 event listed by an old project, no link to it', count(*), '0; a retired project has none'
from raw_bubble.projects p, regexp_split_to_table(p.events, '[,[:space:]]+') x(sid)
join cw e on e.ent = 'events' and e.sid = x.sid
where not exists (
  select 1 from event_projects l join cw q on q.ent = 'projects' and q.tid = l.project_id
  where l.event_id = e.tid and q.sid = p."unique id"
)
union all
select 'I1.31 partner listed by an old event, no link to it', count(*), 'track; a partnership that was not confirmed has none'
from j, regexp_split_to_table(j.partners, '[,[:space:]]+') x(sid)
join raw_bubble.partners_projects l on l."unique id" = x.sid
where not exists (
  select 1 from event_organisations o
  join cw q on q.ent = 'partners' and q.tid = o.organisation_id
  join raw_bubble.partners p on p."unique id" = q.sid
  where o.event_id = j.eid and lower(btrim(p.title)) = lower(btrim(l.partner))
)
union all
select 'I1.32 organisation of a moved event without the role of the link', count(*), '0 until an editor removes one'
from event_organisations l join m on m.id = l.event_id
where l.status = 'active' and not exists (
  select 1 from organisation_role_assignments a where a.organisation_id = l.organisation_id and a.role_id = l.role_id
)
union all
select 'I1.33 old event with a description or a place, none in DS', count(*), '0; a text over the limit stays raw'
from j where (btrim(coalesce(descr, '')) <> '' and description = '') or (btrim(place) <> '' and venue is null)
union all
select 'I1.34 moved event that starts before 2015 or a year from now', count(*), '1: the one from 1970'
from m where starts_at < '2015-01-01' or starts_at > now() + interval '1 year'
union all
select 'I1.35 moved event of the title and start of another event', count(*), 'track'
from m where exists (
  select 1 from events o where o.id <> m.id and o.record_status = 'active'
    and lower(btrim(o.title)) = lower(btrim(m.title)) and o.starts_at = m.starts_at
);

-- The people, programmes, files and pictures of the old events.
with cw as materialized (
  select source_system::text sys, source_entity ent, source_id sid, target_table tt, target_id tid
  from migration_crosswalk
  where target_table in ('events', 'experts', 'event_experts', 'project_experts', 'programme_days', 'programme_sections',
    'programme_talks', 'event_programme_files')
),
ev as materialized (select sid, tid from cw where tt = 'events' and sys = 'bubble'),
d as materialized (
  select 'event_experts' tt, id from event_experts
  union all select 'project_experts', id from project_experts
  union all select 'programme_days', id from programme_days
  union all select 'programme_sections', id from programme_sections
  union all select 'programme_talks', id from programme_talks
),
-- The moved programme rows with their event.
pd as materialized (
  select x.*, e.starts_at event_start from programme_days x join events e on e.id = x.event_id
  where x.record_status = 'active' and x.id in (select tid from cw where tt = 'programme_days')
),
ref as materialized (
  select expert_id from programme_section_moderators where section_id in (select tid from cw where tt = 'programme_sections')
  union
  select expert_id from programme_talk_speakers where talk_id in (select tid from cw where tt = 'programme_talks')
)
select 'I1.36 crosswalk row -> no person of an event or project, no programme row', count(*), '0'
from cw left join d on d.tt = cw.tt and d.id = cw.tid
where cw.tt in ('event_experts', 'project_experts', 'programme_days', 'programme_sections', 'programme_talks') and d.id is null
union all
select 'I1.37 old person of a moved event with a moved speaker, not carried', count(*), '0'
from raw_bubble.event_people p join ev on ev.sid = p.event
join cw s on s.ent = 'speakers' and s.sid = p."speaker (suppler)"
where not exists (select 1 from cw where ent = 'event_people' and cw.sid = p."unique id")
union all
select 'I1.38 day of a moved event of Bubble, not carried', count(*), '0'
from raw_bubble.events e join ev on ev.sid = e."unique id", regexp_split_to_table(e.time_blocks, '[,[:space:]]+') x(sid)
where x.sid <> '' and not exists (select 1 from cw where ent = 'time_blocks' and cw.sid = x.sid)
union all
select 'I1.39 old talk with a topic and a start, not carried', count(*), '0'
from raw_bubble.programms t
where btrim(coalesce(theme, '')) <> '' and btrim(coalesce(start, '')) <> ''
  and not exists (select 1 from cw where ent = 'programms' and cw.sid = t."unique id")
union all
select 'I1.40 moved programme with no day within a day of the start of its event', count(*), '0'
from (select 1 from pd group by event_id having min(abs(date - (event_start at time zone 'Europe/Moscow')::date)) > 1) z
union all
select 'I1.41 moved section or talk more than a day away from its day', count(*), '0'
from pd join programme_sections s on s.day_id = pd.id left join programme_talks t on t.section_id = s.id
where abs((s.starts_at at time zone 'Europe/Moscow')::date - pd.date) > 1
  or abs((t.starts_at at time zone 'Europe/Moscow')::date - pd.date) > 1
union all
select 'I1.42 person of an old programme without an old speaker card', count(*), '9: a draft for each; 7 of them named in Bubble, 2 in Directual alone'
from ref where expert_id not in (select tid from cw where tt = 'experts')
union all
select 'I1.43   of them without an account', count(*), '0 until an editor takes one away'
from ref join experts x on x.id = expert_id
where expert_id not in (select tid from cw where tt = 'experts') and x.user_id is null
union all
select 'I1.44 old programme file of a moved event, not carried', count(*), '0'
from raw_bubble.eventprogramfiles f join ev on ev.sid = f.event
where not exists (select 1 from cw where ent = 'eventprogramfiles' and cw.sid = f."unique id")
union all
select 'I1.45 crosswalk row -> no programme file', count(*), 'track; an editor took it away'
from cw where tt = 'event_programme_files' and tid not in (select id from event_programme_files)
union all
select 'I1.46 photo of a moved event', count(*), 'track; 113 after the first run'
from event_photos where event_id in (select tid from ev)
union all
select 'I1.47 poster that is not image/webp', count(*), '0'
from event_recordings r join files f on f.id = r.poster_file_id where f.mime_type <> 'image/webp'
union all
select 'I1.48 moved recording with an old picture and no poster', count(*), 'track; 1 after the first run: its file is missing'
from raw_bubble.events e join ev on ev.sid = e."unique id" join event_recordings r on r.event_id = ev.tid
where btrim(coalesce(e.place_image, '')) <> '' and r.deleted_at is null and r.poster_file_id is null
union all
select 'I1.49 first programme file whose key the old column does not hold', count(*), '0; the check goes with the column (#4610)'
from (select distinct on (event_id) event_id, file_id from event_programme_files order by event_id, position) l
join files f on f.id = l.file_id join events e on e.id = l.event_id
where e.program_pdf_ref is distinct from f.storage_key;

-- The old registrations and their outcomes.
with cw as materialized (
  select source_system::text sys, source_entity ent, source_id sid, target_table tt, target_id tid
  from migration_crosswalk
  where target_table in ('users', 'events', 'registrations')
),
-- Raw rows as the import reads them: a row Bubble has is Bubble's, and Directual fills its empty event.
r as materialized (
  select 'bubble' sys, 'user_events' ent, b."unique id" sid, coalesce(nullif(btrim(b.event), ''), btrim(d.event)) event,
    coalesce(nullif(btrim(b."user"), ''), btrim(b."emailUser")) person, btrim(b."статус") status, lower(btrim(b."offlinePresence")) hall,
    btrim(b.time) minutes
  from raw_bubble.user_events b left join raw_directual.userevent d on d.id = b."unique id"
  union all
  select 'directual', 'userevent', id, btrim(event), btrim("user"), btrim(status), lower(btrim("offlinePresence")), btrim(time)
  from raw_directual.userevent where id not in (select "unique id" from raw_bubble.user_events)
),
v as materialized (
  select sys, ent, sid, event, person,
    status in ('Присутствовал', 'Прошел', 'Прошёл') or coalesce(hall, '') in ('да', 'true') attended,
    status in ('Прошел', 'Прошёл') completed, case when minutes ~ '^\d{1,9}$' then minutes::int end minutes
  from r
),
-- The keys that are certain: the id of an old user, or the address of exactly one of them.
p as materialized (
  select 'bubble' sys, "unique id" key, "unique id" sid from raw_bubble.users
  union all
  select 'bubble', lower(btrim(email)), min("unique id") from raw_bubble.users where btrim(email) <> '' group by 2 having count(*) = 1
  union all select 'directual', id, id from raw_directual.webuser
),
open_user as materialized (
  select sys, sid, tid from cw join users u on u.id = tid
  where tt = 'users' and u.record_status = 'active' and u.deactivated_at is null
),
-- Joined once: beside the moved registrations the planner would pair every one of them with every user.
key_user as materialized (select p.sys, p.key, u.tid from p join open_user u using (sys, sid)),
open_event as materialized (
  select sid, min(tid::text)::uuid tid from cw join events e on e.id = tid
  where tt = 'events' and e.record_status = 'active' group by sid
),
-- The moved registrations with what all their rows say together.
m as materialized (
  select g.*, count(*) n, bool_or(v.attended) attended, bool_or(v.completed) completed, max(v.minutes) minutes
  from cw join registrations g on g.id = tid join v using (sys, ent, sid)
  where tt = 'registrations'
  group by g.id
),
o as materialized (select * from participation_outcomes),
-- The dates of the raw rows. The zone of the Bubble export is the offset most ids give, on quarter hours.
bd as materialized (
  select "unique id" sid, to_timestamp("Creation Date", 'Mon DD, YYYY HH12:MI am') at time zone current_setting('TimeZone') clock,
    to_timestamp(left("unique id", 13)::bigint / 1000.0) at time zone 'UTC' made
  from raw_bubble.user_events where "unique id" ~ '^\d{13}x' and "Creation Date" ~ '^[A-Z][a-z]{2} \d{1,2}, \d{4} \d{1,2}:\d{2} [ap]m$'
),
zone as materialized (
  select mode() within group (order by round(extract(epoch from clock - made) / 900)) * interval '15 minutes' shift from bd
),
rd as materialized (
  select 'bubble' sys, sid, (clock - shift) at time zone 'UTC' at from bd, zone
  union all
  select 'directual', id, least(
    case when id ~ '^\d{13}x' then to_timestamp(left(id, 13)::bigint / 1000.0) end,
    case when "@dateCreated" ~ '^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} [\d:]{8} UTC \d{4}$'
      then to_timestamp(substr("@dateCreated", 5, 15) || right("@dateCreated", 5), 'Mon DD HH24:MI:SS YYYY')::timestamp at time zone 'UTC' end)
  from raw_directual.userevent
),
-- The moved registrations beside the person, the event and the date of each old row.
w as materialized (
  select g.id, g.user_id, g.event_id, g.registered_at, v.sys, v.sid, v.event,
    case when v.person like '%@%' then lower(v.person) else v.person end person
  from cw join registrations g on g.id = tid join v using (sys, ent, sid)
  where tt = 'registrations'
)
select 'I1.50 crosswalk row -> no registration', count(*), '0'
from cw left join registrations g on g.id = tid
where tt = 'registrations' and g.id is null
union all
select 'I1.51 old registration of a moved event by the old user of an open account, not carried', count(*), '0'
from v
join open_event e on e.sid = v.event
join key_user u on u.sys = v.sys and u.key = case when v.person like '%@%' then lower(v.person) else v.person end
where not exists (select 1 from cw where tt = 'registrations' and cw.sys = v.sys and cw.ent = v.ent and cw.sid = v.sid)
union all
select 'I1.52 moved registration', count(*), 'track; about 44,372 after the first run' from m
union all
select 'I1.53   of them made from several old ones', count(*), 'track; about 982 after the first run' from m where n > 1
union all
select 'I1.54 moved registration, not retired, without an outcome', count(*), '0'
from m where record_status = 'active' and not exists (select 1 from o where o.registration_id = m.id)
union all
select 'I1.55 migrated outcome that says something else than the old rows', count(*), '0 until one is changed, its registration retired or an old row gone from raw'
from m join o on o.registration_id = m.id
where o.basis = 'migrated' and (o.attended, o.completed, o.minutes) is distinct from (m.attended, m.completed, m.minutes)
union all
select 'I1.56 migrated outcome of a registration without a crosswalk row', count(*), '0'
from o where basis = 'migrated' and registration_id not in (select tid from cw where tt = 'registrations')
union all
select 'I1.57 moved registration dated before 2015 or later than now', count(*), '0'
from m where registered_at < '2015-01-01' or registered_at > now()
union all
select 'I1.58 moved registration dated after the end of its event', count(*), 'track; 1,757 after the first run'
from m join events e on e.id = m.event_id where m.registered_at > e.starts_at + make_interval(mins => e.duration_min)
union all
select 'I1.59 moved registration of a retired or deactivated account', count(*), '0 until an account is closed'
from m join users u on u.id = m.user_id where u.record_status <> 'active' or u.deactivated_at is not null
union all
select 'I1.60 moved registration with answers, a letter or another origin than the default', count(*), '0; more where DS had the registration'
from m where answers is not null or confirmation_mail_status is not null or intake_origin <> 'platform'
union all
select 'I1.61 presence beat of a moved person at a moved event', count(*), '0'
from presence_beats b join m on m.user_id = b.user_id and m.event_id = b.event_id
union all
select 'I1.62 learning fact or points of a moved registration', count(*), '0'
from m
where exists (select 1 from learning_facts f where f.person_id = m.user_id and f.item_ref = m.event_id)
  or exists (select 1 from points_facts f where f.person_id = m.user_id and f.ref_id = m.event_id::text)
  or exists (select 1 from points_obligations b where b.registration_id = m.id)
  or exists (select 1 from points_reserves h where h.registration_id = m.id)
union all
select 'I1.63 moved registration of another event than its old row names', count(distinct w.id), '0 until the source changes'
from w join open_event e on e.sid = w.event where e.tid <> w.event_id
union all
select 'I1.64 moved registration of another account than the old user of its row', count(distinct w.id), '0 until the source changes'
from w join key_user u on u.sys = w.sys and u.key = w.person
where u.tid <> w.user_id
union all
select 'I1.65 moved registration dated otherwise than its earliest old row', count(*), '0; more where DS had the registration or an old row is gone from raw'
from (
  select w.id from w join rd using (sys, sid) group by w.id, w.registered_at having min(rd.at) <> w.registered_at
) z
order by 1;

-- The recipient is certain, so the letter should have been carried.
with cw as materialized (
  select source_entity ent, source_id sid from migration_crosswalk where target_table = 'message_log'
),
r as materialized (
  select 'sendmail' ent, id, lower(btrim("to")) em from raw_directual.sendmail
  union all select 'maillog', id, lower(btrim("emailTo")) from raw_directual.maillog
),
u as materialized (
  select lower(email::text) em from users where record_status = 'active' and deactivated_at is null
)
select 'L2 letter to the e-mail of an open account, not carried: ' || r.ent, count(*) filter (where cw.sid is null), '0'
from r join u using (em) left join cw on cw.ent = r.ent and cw.sid = r.id
group by r.ent
order by 1;

\echo === I2 primary rows and duplicates, in people
with :MP,
w as materialized (
  select w.* from doctor_workplaces w join mp on user_id = doctor_id where status = 'active'
),
s as materialized (
  select s.* from doctor_specialties s join mp on user_id = doctor_id where status = 'active'
),
c as materialized (select c.* from user_contacts c join mp using (user_id)),
m as materialized (select m.* from memberships m join mp on user_id = person_id where revoked_at is null),
u as materialized (select id, lower(email::text) em from users)
select 'I2.1 more than one primary workplace', count(*), '0'
from (select 1 from w where is_primary group by doctor_id having count(*) > 1) z
union all
select 'I2.2 workplace with a title, no primary', count(*), '0'
from (select 1 from w group by doctor_id having not bool_or(is_primary) and count(source_text) > 0) z
union all
select 'I2.3 only a position, no primary (by design)', count(*), 'track'
from (select 1 from w group by doctor_id having not bool_or(is_primary) and count(source_text) = 0) z
union all
select 'I2.4 more than one primary specialty', count(*), '0'
from (select 1 from s where role = 'primary' group by doctor_id having count(*) > 1) z
union all
select 'I2.5 specialty rows, no primary', count(*), '0'
from (select 1 from s group by doctor_id having not bool_or(role = 'primary')) z
union all
select 'I2.6 more than one primary phone', count(*), '0'
from (select 1 from c where kind = 'phone' and is_primary group by user_id having count(*) > 1) z
union all
select 'I2.7 phones, no primary', count(*), '0'
from (select 1 from c where kind = 'phone' group by user_id having not bool_or(is_primary)) z
union all
select 'I2.8 one specialty twice', count(distinct doctor_id), '0'
from (select doctor_id from s group by doctor_id, specialty_id having count(*) > 1) z
union all
select 'I2.9 one organisation twice', count(distinct doctor_id), '0'
from (
  select doctor_id from w
  where med_organisation_id is not null
  group by doctor_id, med_organisation_id
  having count(*) > 1
) z
union all
select 'I2.10 one workplace title and position twice, punctuation and case apart', count(distinct doctor_id), '0'
from (
  select doctor_id from w
  where source_text is not null
  group by doctor_id,
    regexp_replace(replace(lower(source_text), 'ё', 'е'), '[^[:alnum:]]', '', 'g'),
    lower(btrim(coalesce(position, '')))
  having count(*) > 1
) z
union all
select 'I2.11 one phone number under two prefixes', count(distinct user_id), '0'
from (
  select user_id from c
  where kind = 'phone'
  group by user_id, right(regexp_replace(value, '\D', '', 'g'), 10)
  having count(*) > 1
) z
union all
select 'I2.11   of them ' || x.c, count(distinct user_id) filter (where pair = x.c), 'track'
from (
  select user_id, case
      when bool_or(value ~ '^\+7\d{10}$') and bool_or(value ~ '^\+8\d{10}$') then '+7 and +8 before the same ten digits'
      when bool_or(value ~ '^\+7\d{10}$') and bool_or(value ~ '^\+\d{10}$') then '+7 and the bare ten digits behind a +'
      else 'another country code'
    end pair
  from c
  where kind = 'phone'
  group by user_id, right(regexp_replace(value, '\D', '', 'g'), 10)
  having count(*) > 1
) z
cross join (values
  ('+7 and +8 before the same ten digits'), ('+7 and the bare ten digits behind a +'), ('another country code')
) x(c)
group by x.c
union all
select 'I2.12 contact e-mail repeats the sign-in e-mail', count(distinct c.user_id), '0'
from c join u on u.id = c.user_id and u.em = lower(c.value)
where kind = 'email'
union all
select 'I2.13 one association twice', count(distinct person_id), '0'
from (
  select person_id from m
  where organisation_id is not null
  group by person_id, organisation_id
  having count(*) > 1
) z;

\echo === I3 links to the books
with :MP
select 'I3.1 workplace -> retired organisation', count(distinct doctor_id), '0'
from doctor_workplaces w
join mp on user_id = doctor_id
join med_organisations o on o.id = med_organisation_id
where o.retired_at is not null
union all
select 'I3.2 settlement -> retired row', count(*), '0'
from users u
join mp on user_id = u.id
join settlements z on z.id = settlement_id
where z.retired_at is not null
union all
select 'I3.3 association -> retired organisation', count(distinct person_id), '0'
from memberships m
join mp on user_id = person_id
join organisations o on o.id = organisation_id
where o.deleted_at is not null;

with v as materialized (select domain::text d, target_id t from value_crosswalk where target_id is not null),
o as materialized (
  select id, retired_at r from med_organisations
  union all select id, retired_at from settlements
  union all select id, null from specialties_minzdrav
  union all select id, deleted_at from organisations
)
select 'I3.4 value crosswalk -> nowhere or a retired row: ' || d,
  count(*) filter (where o.id is null or o.r is not null), '0'
from v left join o on o.id = v.t
group by d
order by 1;

-- v: every mapping, the queued ones included; va: the mappings the import applies.
-- pl: the places a person sent in the payloads of the 2024 intake, by the owner of a payload: the all_users row of
-- all_user_link, else of ids, else the loose_users rows of that ids. A payload row has no crosswalk row of its own.
-- l: the settlement of the code, null when the book does not hold it. Such a place is linked by its code and never
-- by the crosswalk, so I3.7 leaves it out, but only where the text stored is the place and the link is the one of
-- the code. I3.6 also leaves out a text that names the same place, but only where its crosswalk row gives no link
-- (v_none, as namesPlace of people-plan.ts applies only then): the code says which of the namesakes it is.
-- I3.5 leaves nothing out: a text the crosswalk applies should carry its link whoever wrote it.
-- I3.9 and I3.10 compare known regions only; I3.13 counts the links they cannot judge.
with :MP,
v as materialized (select * from value_crosswalk),
va as materialized (select * from v where review_status in ('auto-applied', 'confirmed')),
u as materialized (
  select u.id, settlement_source_text t, settlement_id l
  from users u join mp on user_id = u.id
  where settlement_source_text is not null
),
cw as materialized (
  select source_entity ent, source_id sid, target_id uid from migration_crosswalk where target_table = 'users'
),
pa as materialized (
  select x.city::jsonb place, btrim(x.ids) ids, coalesce(a.id, i.id) owner
  from raw_directual.exchange_datawebhookdata x
  left join raw_directual.all_users a on a.id = btrim(x.all_user_link)
  left join raw_directual.all_users i on i.id = btrim(x.ids)
  where pg_input_is_valid(x.city, 'jsonb')
),
pl as materialized (
  select distinct z.uid, z.place ->> 'name' t, s.id l, array[
      regexp_replace(regexp_replace(replace(lower(z.place ->> 'name_short'), 'ё', 'е'), :'PLACE_TYPE', '\1', 'g'),
        '[^[:alnum:]]', '', 'g'), regexp_replace(regexp_replace(replace(lower(split_part(z.place ->> 'name', ',', -1)), 'ё', 'е'), :'PLACE_TYPE', '\1', 'g'),
        '[^[:alnum:]]', '', 'g')
    ] k
  from (
    select cw.uid, place from pa join cw on cw.ent = 'all_users' and cw.sid = owner
    union all
    select cw.uid, place
    from pa
    join raw_directual.loose_users lu on btrim(lu.ids) = pa.ids
    join cw on cw.ent = 'loose_users' and cw.sid = lu.id
    where owner is null and pa.ids <> ''
  ) z
  left join settlements s on s.fias_id::text = lower(z.place ->> 'dadata_code') and s.retired_at is null
  where z.place ->> 'name' <> ''
),
-- us: own = the payload's place with the link of its code; same = another spelling of it with that link.
us as materialized (
  select u.id, u.t, u.l,
    coalesce(bool_or(pl.t = u.t and pl.l is not distinct from u.l), false) own,
    coalesce(bool_or(pl.l = u.l and regexp_replace(regexp_replace(replace(lower(u.t), 'ё', 'е'), :'PLACE_TYPE', '\1', 'g'),
        '[^[:alnum:]]', '', 'g') = any (pl.k)), false) same
  from u left join pl on pl.uid = u.id
  group by 1, 2, 3
),
w as materialized (
  select w.*, s.region_id reg
  from doctor_workplaces w
  join mp on user_id = doctor_id
  join users x on x.id = doctor_id
  left join settlements s on s.id = x.settlement_id
  where source_text is not null
),
m as materialized (
  select m.* from memberships m join mp on user_id = person_id where source_text is not null
),
og as materialized (
  select o.id, s.region_id reg from med_organisations o left join settlements s on s.id = o.settlement_id
)
select 'I3.5 settlement: crosswalk applied, person not linked', count(*), '0'
from u join va on va.domain = 'settlement' and va.source_value = t
where l is null
union all
select 'I3.6 settlement: link differs from the crosswalk', count(*) filter (where not own and not (same and v_none)), '0'
from us join v on v.domain = 'settlement' and v.source_value = t
cross join lateral (select not (v.review_status in ('auto-applied', 'confirmed') and v.target_id is not null) v_none) n
where l is not null and l is distinct from v.target_id
union all
select 'I3.6   left out, linked by the code of the payload: ' || x.c,
  count(*) filter (where case when x.c = 'its own text' then own else same and v_none and not own end), 'track'
from us join v on v.domain = 'settlement' and v.source_value = t
cross join lateral (select not (v.review_status in ('auto-applied', 'confirmed') and v.target_id is not null) v_none) n
cross join (values ('its own text'), ('another text of the same place')) x(c)
where l is not null and l is distinct from v.target_id
group by x.c
union all
select 'I3.7 settlement: text unknown to the crosswalk', count(*) filter (where not own), '0'
from us left join v on v.domain = 'settlement' and v.source_value = t
where v.id is null
union all
select 'I3.7   left out, the place of the payload: ' || x.c,
  count(*) filter (where own and (l is null) = (x.c = 'code outside the book, no link')), 'track'
from us left join v on v.domain = 'settlement' and v.source_value = t
cross join (values ('link of its code'), ('code outside the book, no link')) x(c)
where v.id is null
group by x.c
union all
select 'I3.8 workplace: crosswalk applied, no link, regions equal or unknown', count(*), '0'
from w
join va on va.domain = 'med-organisation' and va.source_value = source_text
join og on og.id = va.target_id
where med_organisation_id is null and (og.reg = w.reg or og.reg is null or w.reg is null)
union all
select 'I3.9 workplace: crosswalk applied, refused by region', count(*), 'track'
from w
join va on va.domain = 'med-organisation' and va.source_value = source_text
join og on og.id = va.target_id
where med_organisation_id is null and og.reg <> w.reg
union all
select 'I3.10 workplace: linked in another region than the settlement', count(*), '0'
from w join og on og.id = med_organisation_id
where og.reg <> w.reg
union all
select 'I3.12 association: crosswalk applied, no link, organisation not held already', count(*), '0'
from m join va on va.domain = 'association' and va.source_value = source_text
where organisation_id is null
  and not exists (select 1 from m x where x.person_id = m.person_id and x.organisation_id = va.target_id)
union all
select 'I3.13 workplace: linked, region of the person or of the organisation unknown', count(*), 'track'
from w join og on og.id = med_organisation_id
where og.reg is null or w.reg is null;

-- I3.11: a title the crosswalk leaves queued is linked by the doctor's region (#4860), so a link that differs from the
-- crosswalk is asked for its proof. Left out only where all of it holds: the row is queued with no target; the linked
-- organisation is open, has the name by its key and is the only open one of the name in the doctor's region; and it is
-- a state or municipal institution, or it lies in the doctor's own settlement, its name is not too general (isGeneralName:
-- three letters or fewer are left without generic and general words), it has no closed namesake of another INN in the
-- region, and no open namesake of unknown region may be of it.
with :MP,
d as materialized (
  select w.id, w.med_organisation_id m, v.normalised_key k, v.review_status::text rs, v.target_id vt,
    s.region_id reg, x.settlement_id sett
  from doctor_workplaces w
  join mp on user_id = w.doctor_id
  join users x on x.id = w.doctor_id
  left join settlements s on s.id = x.settlement_id
  left join value_crosswalk v on v.domain = 'med-organisation' and v.source_value = w.source_text
  where w.source_text is not null and w.med_organisation_id is not null
    and w.med_organisation_id is distinct from v.target_id
),
b as materialized (
  select distinct o.id, o.inn, o.retired_at is not null ret, s.region_id reg, o.settlement_id sett,
    btrim(regexp_replace(
      replace(
        regexp_replace(replace(lower(nm), 'ё', 'е'), '(^|[^[:alnum:]])n\s*([0-9])', '\1 \2', 'g'),
        '+', ' + '),
      '[^[:alnum:]+]+', ' ', 'g')) k
  from med_organisations o
  cross join lateral (values (o.title), (o.short_title)) t(nm)
  left join settlements s on s.id = o.settlement_id
  where nm is not null
),
q as materialized (
  select d.id,
    coalesce(d.k ~ :'STATE_FORM', false) state,
    coalesce(d.rs = 'queued' and d.vt is null and not l.ret and l.reg = d.reg
      and count(distinct n.id) filter (where not n.ret and n.reg = l.reg) = 1, false) only_one,
    coalesce(l.sett = d.sett
      and length(regexp_replace(coalesce((
        select string_agg(t, '') from unnest(string_to_array(d.k, ' ')) t
        where regexp_replace(t, '[0-9]+$', '') !~ :'GENERIC_SET' and regexp_replace(t, '[0-9]+$', '') !~ :'GENERIC_WORD'
          and t !~ :'GENERAL_NAME_WORD'), ''), '[^[:alpha:]]', '', 'g')) > 3
      and count(*) filter (where n.ret and n.reg = l.reg and n.inn is distinct from l.inn) = 0
      and count(*) filter (where not n.ret and n.reg is null and (n.inn is null or l.inn is null
        or (n.inn <> l.inn and left(n.inn, 2) = left(l.inn, 2)))) = 0, false) own_town
  from d
  left join b l on l.id = d.m and l.k = d.k
  left join b n on n.k = d.k
  group by d.id, d.k, d.rs, d.vt, d.reg, d.sett, l.id, l.ret, l.reg, l.sett, l.inn
)
select 'I3.11 workplace: link differs from the crosswalk', count(*) filter (where not (only_one and (state or own_town))), '0'
from q
union all
select 'I3.11   left out, proved by the region: state or municipal institution',
  count(*) filter (where only_one and state), 'track'
from q
union all
select 'I3.11   left out, proved by the region: company of the doctor''s own settlement',
  count(*) filter (where only_one and own_town and not state), 'track'
from q
order by 1;

\echo === M1 workplaces without a link, in rows, by what the book holds under the same name
-- k: the name as a key: lower case, no punctuation, «N 5» = «5», «+» kept as a word of its own.
with :MP,
nm as materialized (
  select w.id wid, null::uuid oid, w.source_text nm, s.region_id reg, false ret
  from doctor_workplaces w
  join mp on user_id = w.doctor_id
  join users u on u.id = w.doctor_id
  left join settlements s on s.id = u.settlement_id
  where w.med_organisation_id is null and w.source_text is not null
  union all
  select null, o.id, t.nm, s.region_id, o.retired_at is not null
  from med_organisations o
  cross join lateral (values (o.title), (o.short_title)) t(nm)
  left join settlements s on s.id = o.settlement_id
  where t.nm is not null
),
keyed as materialized (
  select wid, oid, reg, ret,
    btrim(regexp_replace(
      replace(
        regexp_replace(replace(lower(nm), 'ё', 'е'), '(^|[^[:alnum:]])n\s*([0-9])', '\1 \2', 'g'),
        '+', ' + '),
      '[^[:alnum:]+]+', ' ', 'g')) k
  from nm
),
w as materialized (select wid, k, reg from keyed where wid is not null),
o as materialized (select distinct oid id, k, reg, ret from keyed where oid is not null),
m as materialized (
  select w.wid, w.reg,
    count(distinct o.id) filter (where not ret) n_open,
    count(distinct o.id) filter (where not ret and o.reg = w.reg) n_reg,
    count(distinct o.id) filter (where not ret and o.reg is null) n_unknown
  from w left join o on o.k = w.k and o.k <> ''
  group by 1, 2
)
select 'M1 ' || case
    when reg is null then 'region of the person unknown'
    when n_reg = 1 and n_open = 1 then 'one organisation, in the region: could be linked'
    when n_reg = 1 then 'several, one in the region: could be linked mostly'
    when n_reg > 1 then 'several in the region'
    when n_unknown > 0 then 'not in the region, one or more of unknown region: not decided'
    when n_open > 0 then 'only in other regions: rightly not linked'
    else 'none of that name'
  end, count(*), 'track'
from m
group by 1
order by 1;

\echo === P1 register of possible duplicates, in pairs
select 'P1.1 ' || entity || ' ' || status || ' ' || rule || ' / ' || hold_reason, count(*), 'track'
from merge_candidates
group by entity, status, rule, hold_reason
order by 2 desc, 1;

with mc as materialized (select * from merge_candidates where entity = 'person' and status = 'queued'),
u as materialized (select id from users where record_status = 'active')
select 'P1.2 queued pair with a missing or retired side', count(*), '0'
from mc
where left_id not in (select id from u) or right_id not in (select id from u);

-- pl: a placeholder number is no key of the matching (isPlaceholderPhone of value-rules.ts), so it ties nobody: at
-- most two distinct digits, a block of three repeated, or digits that run up or down.
-- pe: an additional e-mail of one account is the sign-in e-mail of the other; pp: one phone, surname, given name.
with :MP,
u as materialized (
  select id, lower(email::text) em,
    replace(lower(concat_ws(' ', surname, first_name, patronymic)), 'ё', 'е') nm,
    replace(lower(concat_ws(' ', surname, first_name)), 'ё', 'е') n2
  from users join mp on user_id = id
),
mc as materialized (select left_id a, right_id b from merge_candidates where entity = 'person'),
pe as materialized (
  select distinct least(c.user_id, u.id) a, greatest(c.user_id, u.id) b, similarity(u.nm, v.nm) >= 0.99 same
  from user_contacts c
  join u v on v.id = c.user_id
  join u on u.em = lower(c.value) and u.id <> c.user_id
  where c.kind = 'email'
),
ph as materialized (select user_id, value from user_contacts join mp using (user_id) where kind = 'phone'),
pl as materialized (
  select value
  from (select distinct value, right(regexp_replace(value, '\D', '', 'g'), 10) d from ph) q
  where (select count(distinct z) from regexp_split_to_table(d, '') z) <= 2
    or left(repeat(left(d, 3), 4), length(d)) = d
    or strpos('01234567890123456789', d) > 0
    or strpos('98765432109876543210', d) > 0
),
pp as materialized (
  select x.user_id a, y.user_id b, x.value in (select value from pl) placeholder
  from ph x
  join ph y on x.value = y.value and x.user_id < y.user_id
  join u ux on ux.id = x.user_id
  join u uy on uy.id = y.user_id
  where ux.n2 = uy.n2 and ux.n2 like '% %' and ux.n2 not like '%no_%'
)
select 'P1.3 extra e-mail of one is the sign-in of another, not in the register', count(*), 'track'
from pe left join mc using (a, b)
where mc.a is null
union all
select 'P1.4   of them with the same name parts, any order', count(*), '0'
from pe left join mc using (a, b)
where mc.a is null and same
union all
select 'P1.5 same phone, surname and given name, not in the register',
  count(distinct (pp.a, pp.b)) filter (where not placeholder), '0'
from pp left join mc using (a, b)
where mc.a is null
union all
select 'P1.5   left out, a placeholder number', count(*), 'track'
from (
  select 1 from pp left join mc using (a, b) where mc.a is null group by pp.a, pp.b having bool_and(placeholder)
) z;

\echo === N1 exchanged names proved by the intake payload, in people
-- N2 and N3 of values.sql judge by the form of the word alone; here a second source names the true surname. It
-- names one only where its family name can be one. Left out, each by its form: N1.2 - the family name of the payload
-- and the stored patronymic are one word with a patronymic's ending and the stored surname has none, so the payload
-- is the one exchanged; N1.3 - the same word with no patronymic beside it in the payload, which proves no order
-- (payload-order in apps/api/src/old-platform-migration/people/README.md).
with :MP,
st as materialized (
  select id u, replace(lower(surname), 'ё', 'е') s, replace(lower(patronymic), 'ё', 'е') p
  from users join mp on user_id = id
),
n as materialized (
  select c.target_id u, lower(replace(btrim(family_name), 'ё', 'е')) f,
    btrim(second_name) in ('', '{}') or btrim(second_name) ~* '^no_' alone
  from raw_directual.exchange_datawebhookdata e
  join migration_crosswalk c on c.source_entity = 'all_users' and c.source_id = e.ids
  where family_name not in ('', '{}') and family_name !~* '^no_'
),
h as materialized (
  select st.u, st.s is null empty,
    coalesce(bool_or(n.f = st.p and st.s is distinct from st.p), false) hit,
    coalesce(bool_or(n.f = st.p and n.f ~ :'PATR' and case when st.s is null then n.alone else st.s !~ :'PATR' end), false) form
  from st join n on n.u = st.u
  where st.p is not null
  group by 1, 2
)
select 'N1.2 intake family name = stored patronymic, surname filled',
  count(*) filter (where hit and not form), '0',
  'compared ' || count(*) || ', the payload is the one exchanged ' || count(*) filter (where hit and form)
from h where not empty
union all
select 'N1.3 intake family name = stored patronymic, surname empty',
  count(*) filter (where hit and not form), '0',
  'compared ' || count(*) || ', the order is not proved ' || count(*) filter (where hit and form)
from h where empty;

\echo === J1 people by records, and records of one person that contradict each other
with cw as materialized (
  select target_id u, source_entity ent, source_id sid from migration_crosswalk where target_table = 'users'
),
-- rr: the person rows of the raw tables in one shape; the intake payload repeats all_users and is left out.
rr as materialized (
  select 'users' ent, "unique id" sid, email, "lastName" sn, "firstName" gn, "middleName" pn, gender sex
  from raw_bubble.users
  union all
  select 'webuser', id, email, "lastName", "firstName", "middleName", gender from raw_directual.webuser
  union all
  select 'all_users', id, email, surname, name, middle, gender from raw_directual.all_users
  union all
  select 'loose_users', id, case when fail_mail like '%@%' then fail_mail end,
    "lastName", "firstName", "secondName", null
  from raw_directual.loose_users
  union all
  select 'new_users', id, email, null, null, null, null from raw_directual.new_users
  union all
  select 'response', r.id || '#' || o, substring(e->>'fullName' from '[^[:space:]]+@[^[:space:]]+'),
    e->>'lastName', e->>'firstName', e->>'middleName', e->>'gender'
  from raw_directual.response r, jsonb_array_elements(r.response::jsonb) with ordinality x(e, o)
),
rec as materialized (
  select cw.u, rr.ent, rr.sid,
    nullif(lower(btrim(email)), '') email,
    nullif(regexp_replace(replace(lower(sn), 'ё', 'е'), '[^[:alpha:]]', '', 'g'), '') sn,
    nullif(regexp_replace(replace(lower(gn), 'ё', 'е'), '[^[:alpha:]]', '', 'g'), '') gn,
    nullif(regexp_replace(replace(lower(pn), 'ё', 'е'), '[^[:alpha:]]', '', 'g'), '') pn,
    case
      when lower(sex) like 'м%' or lower(sex) in ('male', 'm') then 'm'
      when lower(sex) like 'ж%' or lower(sex) in ('female', 'f') then 'f'
    end sex
  from cw join rr on rr.ent = cw.ent and rr.sid = cw.sid
),
c0 as materialized (select u, count(*) n from cw group by 1),
a as materialized (select u, count(distinct email) em, count(distinct sex) sx from rec group by 1),
-- q: bad = two records of one person share no name part in any field and do not look alike. Only records with a
-- surname and a given name are compared; an empty patronymic is taken out of the lists, or it would make the
-- comparison unknown and hide the pair.
q as materialized (
  select x.u, bool_or(
    not (array_remove(array[x.sn, x.gn, x.pn], null) && array_remove(array[y.sn, y.gn, y.pn], null))
    and similarity(x.sn || x.gn, y.sn || y.gn) < 0.4) bad
  from rec x
  join rec y on x.u = y.u and x.ent || x.sid < y.ent || y.sid
  where x.sn is not null and x.gn is not null and y.sn is not null and y.gn is not null
    and 'noname' not in (x.gn, y.gn)
  group by 1
)
select 'J1.1 people of ' || case when n >= 7 then '7+' else n::text end || ' records', count(*), 'track', ''
from c0
group by case when n >= 7 then '7+' else n::text end
union all
select 'J1.2 two and more primary e-mails', count(*), 'track', '' from a where em > 1
union all
select 'J1.3 records of both genders', count(*), 'track', '' from a where sx > 1
union all
select 'J1.4 two records with no common name part', count(*) filter (where bad), 'track, read new ones',
  'compared ' || count(*)
from q
order by 1;
