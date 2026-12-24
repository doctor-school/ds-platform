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

-- An e-mail address or a URL.
\set ADDRESS '[^[:space:]]@[^[:space:]]|://|(^|[[:space:]])www[.]|[a-z0-9-][.](ru|su|com|net|org|info)(/|[[:space:]]|$)'
-- The type of a settlement written before or after its name. A settlement name as a key: this type and every sign
-- that is no letter or digit left out.
\set PLACE_TYPE '(^|[^а-я])(г|город|пос|п|с|д|пгт|рп|ст-ца)(?![а-я])[.]?'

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
  ('photo', photo_file_id is not null)
) j(k, ok)
group by k
order by k;

\echo === 2. the source holds a value and DS does not
-- The labels are listed apart from the rows, so a renamed JSON key shows as «compared 0», not as a missing row.
-- why: the rule that leaves this very value out, proved from the value itself; null - DS should hold it. A person
-- counts as a difference when at least one value has no such reason; the others are counted in the detail.
-- z: the zone of the Bubble export from its own rows, as the import derives it; t: the instant of the birth date
-- plus 12 hours, so its day is that of the nearest UTC midnight.
with :P, :X, :EX,
l(k) as (values
  ('birth_date'), ('birth_date (payload body)'), ('gender (payload body)'),
  ('settlement (payload, code in the book)'), ('surname (payload)'),
  ('specialty (webuser, text cell)'), ('specialty (bubble)')
),
z as materialized (
  select make_interval(mins => (15 * round(extract(epoch from mode() within group (
    order by date_trunc('minute', "Creation Date"::timestamp)
      - date_trunc('minute', to_timestamp(left("unique id", 13)::bigint / 1000.0) at time zone 'UTC')
  )) / 900))::int) off
  from raw_bubble.users
  where "Creation Date" <> ''
),
iso as (
  select x.uid, 'birth_date' k, birth_date v
  from raw_directual.webuser t join x on se = 'webuser' and sid = t.id
  union all
  select x.uid, 'birth_date', birthday
  from raw_directual.all_users t join x on se = 'all_users' and sid = t.id
  union all
  select uid, 'birth_date (payload body)', b->>'birth_date'
  from ex where jsonb_typeof(b->'birth_date') = 'string'
),
s as (
  select x.uid, 'birth_date' k, birthday v,
    case
      when birthday ~ '^\d{4}-\d\d-\d\d$' then case when pg_input_is_valid(birthday, 'date') then birthday::date + interval '12 hours' end
      when pg_input_is_valid(birthday, 'timestamp') then birthday::timestamp - z.off + interval '12 hours'
    end t,
    null::jsonb place, null pn
  from raw_bubble.users t join x on se = 'users' and sid = t."unique id" cross join z
  union all
  select uid, k, v,
    case
      when v ~ '^\d{4}-\d\d-\d\d$' then case when pg_input_is_valid(v, 'date') then v::date + interval '12 hours' end
      when v ~ '^\d{4}-\d\d-\d\dT' then v::timestamptz at time zone 'UTC' + interval '12 hours'
    end, null, null
  from iso
  union all
  select uid, 'gender (payload body)', b->>'sex', null, null, null
  from ex where b->>'sex' in ('MALE', 'FEMALE')
  union all
  select uid, 'settlement (payload, code in the book)', b->'city'->>'dadata_code', null, b->'city', null
  from ex
  where lower(b->'city'->>'dadata_code') in (select fias_id::text from settlements)
    and b->'city'->>'name' <> ''
  union all
  select uid, 'surname (payload)', family_name, null, null, second_name
  from ex where family_name not in ('', '{}') and family_name !~* '^no_'
  union all
  select x.uid, 'specialty (webuser, text cell)', specialties, null, null, null
  from raw_directual.webuser t join x on se = 'webuser' and sid = t.id
  where specialties <> '' and specialties !~ '\d{13}x'
  union all
  select x.uid, 'specialty (bubble)', specialties, null, null, null
  from raw_bubble.users t join x on se = 'users' and sid = t."unique id"
),
c as materialized (
  select domain::text d, source_value sv, target_id, review_status::text rs
  from value_crosswalk
  where domain in ('settlement', 'specialty')
),
j as materialized (
  select l.k, p.id,
    case
      when l.k like 'birth%' then birth_date is null
      when l.k like 'gender%' then gender is null
      when l.k like 'settlement%' then settlement_id is null
      when l.k like 'surname%' then surname is null
      else p.id not in (select doctor_id from doctor_specialties)
    end missing,
    case
      when l.k like 'birth%' then case
        when s.t is null or extract(year from s.t) not between 1900 and 2026 then 'no possible year'
        when s.t::date = '1970-01-01' then '1970-01-01'
        when (s.t::date + interval '16 years')::date > (reg at time zone 'Europe/Moscow')::date
          then 'under 16 at the registration'
      end
      when l.k like 'settlement%' then case
        when settlement_source_text is not null and cs.rs in ('queued', 'rejected')
          and cs.target_id is distinct from sz.id
          and not exists (
            select 1 from (values (place->>'name_short'), (split_part(place->>'name', ',', -1))) q(n)
            where regexp_replace(regexp_replace(replace(lower(n), 'ё', 'е'), :'PLACE_TYPE', '\1', 'g'),
                '[^[:alnum:]]', '', 'g')
              = regexp_replace(regexp_replace(replace(lower(settlement_source_text), 'ё', 'е'), :'PLACE_TYPE', '\1', 'g'),
                '[^[:alnum:]]', '', 'g')
          )
          then 'a text of the person that does not name the place of the payload and is not decided'
      end
      when l.k like 'surname%' then case
        when s.v !~ '[[:alpha:]]' or s.v ~* :'ADDRESS' or lower(btrim(s.v)) in (
          'name', 'surname', 'user', 'имя', 'фамилия', 'отчество', 'пользователь', 'нет', 'тест', 'test'
        ) then 'no name part'
        when lower(btrim(s.v)) = lower(patronymic) and s.v ~* :'PATR' and (s.pn in ('', '{}') or s.pn ~* '^no_')
          then 'form of a patronymic with none beside it, stored as one'
      end
      when l.k = 'specialty (bubble)' and ct.rs = 'queued' then 'title queued for a reviewer'
    end why
  from l
  left join s on s.k = l.k and s.v <> ''
  left join p on p.id = s.uid
  left join c cs on cs.d = 'settlement' and cs.sv = p.settlement_source_text
  left join settlements sz on s.place is not null and sz.fias_id::text = lower(s.v)
  left join c ct on ct.d = 'specialty' and ct.sv = btrim(s.v)
),
o as (select k, id, bool_or(missing and why is null) bad, min(why) filter (where missing) why from j group by 1, 2),
w as (
  select k, string_agg(why || ' ' || n, ', ' order by n desc, why) why
  from (select k, why, count(*) n from o where not bad and why is not null group by 1, 2) q
  group by 1
)
select 'L1 ' || k, count(id) filter (where bad), '0',
  'compared ' || count(id) || coalesce('; empty by a rule: ' || max(w.why), '')
from o left join w using (k)
group by k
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
  -- «Доктор» and «Врач» exist as surnames: the import keeps them there and nowhere else.
  ('word that is no name', '0',
    v ~* '^(имя|фамилия|отчество|name|user|пользователь|тест|test|аноним)$'
      or k <> 'surname' and v ~* '^(доктор|врач)$'),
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
-- pay: the payload of the person states the very order that is stored, so N2 leaves that order out.
-- gd: words that stand as a given name at least 20 times and 3 times more often than as a surname.
-- N4 is split by why the import does not turn the pair: it never turns a patronymic into a surname, and a given
-- name that 3 and more people of the raw tables carry as one is no proof (people traced to one account count once).
with :P, :X, :EX,
n as materialized (
  select id, replace(lower(surname), 'ё', 'е') s, replace(lower(first_name), 'ё', 'е') f, lower(patronymic) t
  from p
),
pay as materialized (
  select distinct n.id
  from n join ex on ex.uid = n.id
  where replace(lower(btrim(ex.family_name)), 'ё', 'е') = n.s and lower(btrim(ex.second_name)) = n.t
),
g as (select f w, count(*) c from n group by 1),
u as (select s w, count(*) c from n group by 1),
gd as materialized (
  select g.w
  from g left join u using (w)
  where g.c >= 20 and g.c >= 3 * coalesce(u.c, 0) and g.w ~ '^[а-я]+$'
),
raw as (
  select 'users' ent, "unique id" sid, "firstName" f from raw_bubble.users
  union all select 'webuser', id, "firstName" from raw_directual.webuser
  union all select 'all_users', id, name from raw_directual.all_users
  union all select 'loose_users', id, "firstName" from raw_directual.loose_users
),
rg as materialized (
  select replace(lower(btrim(f)), 'ё', 'е') w, count(distinct coalesce(x.uid::text, ent || raw.sid)) c
  from raw left join x on x.se = ent and x.sid = raw.sid
  group by 1
),
n4 as (
  select n.f, f ~ :'PATR' patr, coalesce(rg.c, 0) c
  from n left join rg on rg.w = n.f
  where s in (select w from gd) and f not in (select w from gd)
)
select 'N2 surname holds the patronymic, patronymic holds the surname',
  count(*) filter (where hit and id not in (select id from pay)), '0',
  'the payload confirms the order stored ' || count(*) filter (where hit and id in (select id from pay))
from (select id, s ~ '(ович|евич|ьич|овна|евна|ична)$' and t !~ :'PATR' hit from n) q
union all
select 'N3 surname empty, patronymic is no patronymic',
  count(*) filter (where s is null and t !~ :'PATR' and t !~ '^no_'), '0',
  'of them with no given name ' || count(*) filter (where s is null and f is null and t !~ :'PATR' and t !~ '^no_')
from n
union all
select 'N4 surname is a given name, given name is none', count(*), '0',
  'the given name is a patronymic ' || count(*) filter (where patr)
    || ', 3 and more people carry it as a given name ' || count(*) filter (where not patr and c >= 3)
    || ', other ' || count(*) filter (where not patr and c < 3)
    || '; and with no given name at all '
    || (select count(*) from n where s in (select w from gd) and f is null)
from n4;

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
