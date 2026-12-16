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

with cw as materialized (select source_entity ent, source_id sid from migration_crosswalk),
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
)
select 'I1.9 crosswalk row whose source record is not in raw: ' || ent, count(*) filter (where r.sid is null), '0'
from cw left join r using (ent, sid)
group by ent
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
-- pl: the place a person sent in the payload of the 2024 intake. It is linked by its own FIAS code,
-- never by the crosswalk, so I3.5-I3.7 do not ask the crosswalk about it.
-- I3.9 and I3.10 compare known regions only; I3.13 counts the links they cannot judge.
with :MP,
v as materialized (select * from value_crosswalk),
va as materialized (select * from v where review_status in ('auto-applied', 'confirmed')),
u as materialized (
  select u.id, settlement_source_text t, settlement_id l
  from users u join mp on user_id = u.id
  where settlement_source_text is not null
),
pl as materialized (
  select distinct target_id id, btrim(city::jsonb ->> 'name') t
  from migration_crosswalk
  join raw_directual.exchange_datawebhookdata x on x.id = source_id
  where source_entity = 'exchange_datawebhookdata' and target_table = 'users'
    and pg_input_is_valid(city, 'jsonb')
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
where l is null and (u.id, t) not in (select id, pl.t from pl where pl.t is not null)
union all
select 'I3.6 settlement: link differs from the crosswalk', count(*), '0'
from u join v on v.domain = 'settlement' and v.source_value = t
where l is not null and l is distinct from v.target_id
  and (u.id, t) not in (select id, pl.t from pl where pl.t is not null)
union all
select 'I3.7 settlement: text unknown to the crosswalk', count(*), '0'
from u left join v on v.domain = 'settlement' and v.source_value = t
where v.id is null and (u.id, t) not in (select id, pl.t from pl where pl.t is not null)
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
select 'I3.11 workplace: link differs from the crosswalk', count(*), '0'
from w left join v on v.domain = 'med-organisation' and v.source_value = source_text
where med_organisation_id is not null and med_organisation_id is distinct from v.target_id
union all
select 'I3.12 association: crosswalk applied, no link, organisation not held already', count(*), '0'
from m join va on va.domain = 'association' and va.source_value = source_text
where organisation_id is null
  and not exists (select 1 from m x where x.person_id = m.person_id and x.organisation_id = va.target_id)
union all
select 'I3.13 workplace: linked, region of the person or of the organisation unknown', count(*), 'track'
from w join og on og.id = med_organisation_id
where og.reg is null or w.reg is null;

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
pp as materialized (
  select x.user_id a, y.user_id b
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
select 'P1.5 same phone, surname and given name, not in the register', count(distinct (pp.a, pp.b)), '0'
from pp left join mc using (a, b)
where mc.a is null;

\echo === N1 exchanged names proved by the intake payload, in people
-- N2 and N3 of values.sql judge by the form of the word alone; here a second source names the true surname.
with :MP,
st as materialized (
  select id u, replace(lower(surname), 'ё', 'е') s, replace(lower(patronymic), 'ё', 'е') p
  from users join mp on user_id = id
),
n as materialized (
  select c.target_id u, lower(replace(btrim(family_name), 'ё', 'е')) f
  from raw_directual.exchange_datawebhookdata e
  join migration_crosswalk c on c.source_entity = 'all_users' and c.source_id = e.ids
  where family_name not in ('', '{}') and family_name !~* '^no_'
)
select 'N1.2 intake family name = stored patronymic, surname filled',
  count(distinct st.u) filter (where n.f = st.p and st.s <> st.p), '0', 'compared ' || count(distinct st.u)
from st join n on n.u = st.u
where st.s is not null and st.p is not null
union all
select 'N1.3 intake family name = stored patronymic, surname empty',
  count(distinct st.u) filter (where n.f = st.p), '0', 'compared ' || count(distinct st.u)
from st join n on n.u = st.u
where st.s is null and st.p is not null;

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
