-- Values of the moved old-platform people: completeness and sense (#4855). How to run and read: README.md.
-- Output: check | people (or rows) | expected | detail. No person's name, address, number or date is printed.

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
\pset format unaligned
\pset tuples_only on
\pset fieldsep ' | '

-- Parts shared by several queries. A read-only session cannot create a view, so each part is a psql variable.
\set PATR '(ович|евич|ьич|мич|нич|овна|евна|ична|шна|оглы|кызы|кизи|угли)$'

select $sql$
p as materialized (
  select u.*, o.consent_source::text cs, o.old_registered_at reg
  from old_platform_people o
  join users u on u.id = o.user_id
)
$sql$ as "P" \gset

select $sql$
x as materialized (
  select source_entity se, source_id sid, target_id uid
  from migration_crosswalk
  where target_table = 'users'
)
$sql$ as "X" \gset

select $sql$
ph as materialized (
  select c.user_id uid, c.value v, c.is_primary
  from user_contacts c
  join p on p.id = c.user_id
  where c.kind = 'phone'
)
$sql$ as "PHONES" \gset

-- The 2024 intake payload. Its key is ids = all_users.id (all_user_link is empty on about 9.4 thousand rows),
-- else loose_users.ids.
select $sql$
ex as materialized (
  select coalesce(a.uid, i.uid, l.uid) uid, e.family_name, e.first_name, e.second_name, e.body::jsonb b
  from raw_directual.exchange_datawebhookdata e
  left join x a on a.se = 'all_users' and a.sid = e.all_user_link
  left join x i on i.se = 'all_users' and i.sid = e.ids
  left join (
    select l.ids, min(x.uid::text)::uuid uid
    from raw_directual.loose_users l
    join x on x.se = 'loose_users' and x.sid = l.id
    group by 1
  ) l on l.ids = e.ids
)
$sql$ as "EX" \gset

\echo === 1. completeness: filled / empty per target field
with :P,
f as (
  select id, j.*
  from p, lateral (values
    ('email', email is not null),
    ('display_name', coalesce(display_name, '') <> ''),
    ('surname', surname is not null),
    ('first_name', first_name is not null),
    ('patronymic', patronymic is not null),
    ('birth_date', birth_date is not null),
    ('gender', gender is not null),
    ('settlement link', settlement_id is not null),
    ('settlement text only', settlement_id is null and settlement_source_text is not null),
    ('social_links', coalesce(social_links, '{}') <> '{}'),
    ('registration date', reg is not null),
    ('consent form-checkbox', cs = 'form-checkbox')
  ) j(k, ok)
  union all
  select id, 'phone contact', id in (select user_id from user_contacts where kind = 'phone') from p
  union all
  select id, 'specialty', id in (select doctor_id from doctor_specialties) from p
  union all
  select id, 'workplace', id in (
    select doctor_id from doctor_workplaces where med_organisation_id is not null or source_text is not null
  ) from p
  union all
  select id, 'position', id in (select doctor_id from doctor_workplaces where position is not null) from p
  union all
  select id, 'association', id in (select person_id from memberships) from p
)
select 'C1 ' || k, count(*) filter (where ok), 'track', 'empty ' || count(*) filter (where not ok)
from f
group by k
order by k;

with e as (
  select * from experts
  where id in (select target_id from migration_crosswalk where target_table = 'experts')
)
select 'C2 expert ' || k, count(*) filter (where ok), 'track', 'empty ' || count(*) filter (where not ok)
from e, lateral (values
  ('account', user_id is not null),
  ('credentials', credentials is not null),
  ('patronymic', patronymic is not null),
  ('photo', photo_ref is not null)
) j(k, ok)
group by k
order by k;

\echo === 2. the source holds a value and DS does not
-- The labels are listed apart from the rows, so a renamed JSON key shows as «compared 0», not as a missing row.
with :P, :X, :EX,
l(k) as (values
  ('birth_date'), ('birth_date (payload body)'), ('gender (payload body)'),
  ('settlement (payload, code in the book)'), ('surname (payload)'),
  ('specialty (webuser, text cell)'), ('specialty (bubble)')
),
s as (
  select x.uid, 'birth_date' k, birthday v
  from raw_bubble.users t join x on se = 'users' and sid = t."unique id"
  union all
  select x.uid, 'birth_date', birth_date
  from raw_directual.webuser t join x on se = 'webuser' and sid = t.id
  union all
  select x.uid, 'birth_date', birthday
  from raw_directual.all_users t join x on se = 'all_users' and sid = t.id
  union all
  select uid, 'birth_date (payload body)', b->>'birth_date'
  from ex where jsonb_typeof(b->'birth_date') = 'string'
  union all
  select uid, 'gender (payload body)', b->>'sex'
  from ex where b->>'sex' in ('MALE', 'FEMALE')
  union all
  select uid, 'settlement (payload, code in the book)', b->'city'->>'dadata_code'
  from ex
  where lower(b->'city'->>'dadata_code') in (select fias_id::text from settlements)
    and b->'city'->>'name' <> ''
  union all
  select uid, 'surname (payload)', family_name
  from ex where family_name not in ('', '{}') and family_name !~* '^no_'
  union all
  select x.uid, 'specialty (webuser, text cell)', specialties
  from raw_directual.webuser t join x on se = 'webuser' and sid = t.id
  where specialties <> '' and specialties !~ '\d{13}x'
  union all
  select x.uid, 'specialty (bubble)', specialties
  from raw_bubble.users t join x on se = 'users' and sid = t."unique id"
)
select 'L1 ' || l.k,
  count(distinct p.id) filter (where case
    when l.k like 'birth%' then birth_date is null
    when l.k like 'gender%' then gender is null
    when l.k like 'settlement%' then settlement_id is null
    when l.k like 'surname%' then surname is null
    else p.id not in (select doctor_id from doctor_specialties)
  end),
  '0', 'compared ' || count(distinct p.id)
from l
left join s on s.k = l.k and s.v <> ''
left join p on p.id = s.uid
group by l.k
order by 2 desc, 1;

\echo === 3. names: placeholders and the wrong field
with :P,
n as (
  select id, k, v
  from p, lateral (values
    ('surname', surname), ('first_name', first_name), ('patronymic', patronymic), ('display_name', display_name)
  ) j(k, v)
  where v is not null
)
select 'N1 ' || k || ': ' || c, count(*) filter (where hit), expected, ''
from n, lateral (values
  ('placeholder no_name / no_lastname', '0', v ~* '\mno_(last)?name'),
  ('digits', 'track', v ~ '\d'),
  ('word that is no name', '0',
    v ~* '^(доктор|врач|имя|фамилия|отчество|name|user|пользователь|тест|test|аноним)$'),
  ('markup, url or @', 'track', v ~ '[<>@\\]|http|&[a-z]+;'),
  ('encoding damage', '0', v ~ '[ÐÑÃ�]|\?\?'),
  ('two scripts in a word', 'track', v ~ '[а-яё][a-z]|[a-z][а-яё]|[А-ЯЁ][a-z]|[A-Z][а-яё]'),
  ('Latin only', 'track', v ~ '^[A-Za-z .''-]+$' and v !~* '^no_'),
  ('one letter', 'track', length(regexp_replace(v, '\W', '', 'g')) = 1),
  ('edge or double space', '0', v <> trim(v) or v ~ '  ')
) t(c, expected, hit)
group by k, c, expected
order by 1;

-- An empty patronymic is in neither N2 nor N3: the form of the surname alone proves nothing.
-- gd: words that stand as a given name at least 20 times and 3 times more often than as a surname.
with :P,
n as materialized (
  select id, replace(lower(surname), 'ё', 'е') s, replace(lower(first_name), 'ё', 'е') f, lower(patronymic) t
  from p
),
g as (select f w, count(*) c from n group by 1),
u as (select s w, count(*) c from n group by 1),
gd as materialized (
  select g.w
  from g left join u using (w)
  where g.c >= 20 and g.c >= 3 * coalesce(u.c, 0) and g.w ~ '^[а-я]+$'
)
select 'N2 surname holds the patronymic, patronymic holds the surname',
  count(*) filter (where s ~ '(ович|евич|ьич|овна|евна|ична)$' and t !~ :'PATR'), '0', ''
from n
union all
select 'N3 surname empty, patronymic is no patronymic',
  count(*) filter (where s is null and t !~ :'PATR' and t !~ '^no_'), '0', ''
from n
union all
select 'N4 surname is a given name, given name is none',
  count(*) filter (where s in (select w from gd) and f not in (select w from gd)), '0',
  'and with no given name at all ' || count(*) filter (where s in (select w from gd) and f is null)
from n;

\echo frequent names of 20 and more people: first letter ~ length; only the known placeholders as stored
with :P,
n as (
  select k, v
  from p, lateral (values ('surname', surname), ('first_name', first_name), ('patronymic', patronymic)) j(k, v)
  where v is not null
),
m as (
  select k, case when v ~* '^no_(last)?name$' then v else left(v, 1) || '~' || length(v) end shown, count(*) c
  from n
  group by k, v
  having count(*) >= 20
),
r as (select *, row_number() over (partition by k order by c desc) rn from m)
select 'N5 ' || k, sum(c), 'track', string_agg(shown || '=' || c, ' ' order by c desc, shown)
from r
where rn <= 10
group by k
order by k;

\echo === 4. dates
with :P
select 'D1 birth ' || c, count(*) filter (where hit), expected, ''
from p, lateral (values
  ('in the future', '0', birth_date > current_date),
  ('age under 18', '0', birth_date > current_date - interval '18 years' and birth_date <= current_date),
  ('age over 100', 'track', birth_date < current_date - interval '100 years'),
  ('1970-01-01', '0', birth_date = '1970-01-01'),
  ('1 January', 'track', to_char(birth_date, 'MM-DD') = '01-01')
) t(c, expected, hit)
group by c, expected
union all
select 'D2 birth decade ' || (extract(year from birth_date)::int / 10 * 10), count(*), 'track', ''
from p
where birth_date is not null
group by 1
order by 1;

-- D3: the WebUser instant is the person's own local midnight, so an hour from 13 UTC on is the next day.
-- D4: the first 13 digits of a Bubble id are its creation instant.
with :P, :X,
w as (
  select x.uid, left(birth_date, 10)::date + case when substr(birth_date, 12, 2)::int >= 13 then 1 else 0 end d
  from raw_directual.webuser t
  join x on se = 'webuser' and sid = t.id
  where birth_date ~ '^\d{4}-\d\d-\d\dT'
)
select 'D3 birth date one day before the local midnight of WebUser',
  count(distinct p.id) filter (where p.birth_date = w.d - 1), '0', 'compared ' || count(distinct p.id)
from w
join p on p.id = w.uid
where p.birth_date is not null
union all
select 'D4 registration date off the Bubble row id by 7 hours',
  count(distinct p.id) filter (
    where abs(extract(epoch from reg - to_timestamp(left(sid, 13)::bigint / 1000.0)) - 7 * 3600) < 61
  ), '0', 'compared ' || count(distinct p.id)
from p
join x on x.uid = p.id and se = 'users'
where reg is not null;

with :P
select 'D5 registration on a mass-import day ' || d, c, 'track', ''
from (select (reg at time zone 'Europe/Moscow')::date d, count(*) c from p group by 1) q
where c >= 500
order by c desc;

with :P, :X, :EX,
c as (
  select uid, min((b->>'created_at')::timestamptz) t
  from ex
  where jsonb_typeof(b->'created_at') = 'string' and b->>'created_at' !~ '^1970'
  group by 1
)
select 'D6 registration later than created_at of the payload by more than a day',
  count(*) filter (where reg > t + interval '1 day'), '0', 'compared ' || count(*)
from c
join p on p.id = c.uid
where reg is not null;

\echo === 5. gender, contacts, settlement text, workplaces
with :P
select 'G1 gender against the patronymic', count(*) filter (where gender::text <> g), 'track',
  'compared ' || count(*)
from (
  select gender, case
    when patronymic ~* '(овна|евна|ична|кызы|кизи)$' then 'female'
    when patronymic ~* '(ович|евич|ьич|оглы|угли)$' then 'male'
  end g
  from p
) q
where g is not null and gender is not null;

with :P, :PHONES
select 'T1 phone ' || c, count(distinct uid) filter (where hit), expected, ''
from ph, lateral (values
  ('not E.164', '0', v !~ '^\+[1-9]\d{7,14}$'),
  ('+8 and a Russian number (+8 9..)', '0', v ~ '^\+8[389]\d{9}$'),
  ('+84 and 9 digits: Vietnam, or +8 and a Russian number', 'track', v ~ '^\+84\d{9}$'),
  ('country code that does not exist (+999)', 'track', v ~ '^\+999'),
  ('+7 with an impossible area digit', 'track', v ~ '^\+7[0125]'),
  ('one or two distinct digits', 'track',
    (select count(distinct z) from regexp_split_to_table(right(v, 10), '') z) <= 2)
) t(c, expected, hit)
group by c, expected
union all
select 'T2 numbers held by 5 and more people', count(*), 'track', 'people ' || coalesce(sum(c), 0)
from (select v, count(*) c from ph group by 1 having count(*) >= 5) q
order by 1;

-- A domain is printed from 5 addresses on and only as a misspelt public mail service: another domain may be
-- a person's own.
with :P,
e as (select lower(email::text) v from p),
d as (
  select d, count(*) c,
    d ~ '^(gmai|gmal|gmil|gmsil|gamil|gimail|mal|maill|maile)\.[a-z]+$'
      or d ~ '^(ya?nd?e?x|yande|yanex|yandez|yanbex|jandex|yndex|rambl|inbo)\.[a-z]+$' misspelt,
    d ~ '^(gmail|mail|yandex|rambler|inbox|bk|list|icloud|hotmail|outlook|yahoo)\.[a-z]+$' service
  from (select split_part(v, '@', 2) d from e) z
  group by 1
)
select 'E1 e-mail domain, typing error suspected', coalesce(sum(c), 0), 'track',
  string_agg(d || '=' || c, ' ' order by c desc, d) filter (where c >= 5 and (misspelt or service))
from d
where d !~ '^yandex\.(ru|com|by|kz|ua|eu)$'
  and (misspelt or d ~ '\.(con|cm|ry|rru|ruu|ri|tu|fu|om|cim|comm|lru)$' or d = 'gmail.ru')
union all
select 'E2 service local part (no-reply, test, office, info, admin, root)', count(*), 'track', ''
from e
where v ~ '^(no-?reply|test\d*|office|info|admin|support|root)@';

-- Typed by people: printed from 5 people on; a text with a digit may be a street address and is masked.
with :P
select 'S1 settlement text with no link, top', coalesce(sum(c), 0), 'track',
  string_agg(case when v ~ '\d' then '(text with digits)' else v end || '=' || c, ' ; ' order by c desc, v)
from (
  select trim(settlement_source_text) v, count(*) c
  from p
  where settlement_id is null and settlement_source_text is not null
  group by 1
  having count(*) >= 5
  order by 2 desc, 1
  limit 20
) q;

-- Typed by people: printed from 15 people on; a sole proprietor's title holds that person's name and is masked.
with :P,
d as (select d.* from doctor_workplaces d join p on p.id = d.doctor_id)
select 'W1 workplace text top', coalesce(sum(c), 0), 'track',
  string_agg(
    case when v ~* '(^|[^а-яё])ип([^а-яё]|$)|предприниматель' then '(sole proprietor)' else v end || '=' || c,
    ' ; ' order by c desc, v)
from (
  select source_text v, count(*) c
  from d
  where source_text is not null
  group by 1
  having count(distinct doctor_id) >= 15
  order by 2 desc, 1
  limit 15
) q
union all
select 'W2 unmatched workplace text of one or two signs / digits only',
  count(*) filter (where length(trim(source_text)) <= 2 or source_text ~ '^[\d\s]+$'), 'track', ''
from d
union all
select 'W3 position top', coalesce(sum(c), 0), 'track', string_agg(v || '=' || c, ' ; ' order by c desc, v)
from (
  select position v, count(*) c
  from d
  where position is not null
  group by 1
  having count(distinct doctor_id) >= 15
  order by 2 desc, 1
  limit 8
) q;
