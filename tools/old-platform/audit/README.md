# Audit of the moved old-platform data

Two read-only query files that ask whether the data an import wrote is complete and
makes sense. The import's own report proves that it wrote what its plan says; these
queries compare the result with the raw tables (`../raw-load/`) and look for what the
plan missed (#4855).

| File              | Question     | Checks                                                                                                                                                                                                                                                            |
| ----------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `values.sql`      | Completeness | `C1`, `C2`: filled and empty per target field. `L1`: the source holds a value and DS does not                                                                                                                                                                     |
|                   | Sense        | `N1`–`N5` names (placeholders, wrong field, frequent values), `D1`–`D6` dates, `G1` gender, `T1`, `T2` phones, `E1`, `E2` e-mails, `S1` settlement texts, `W1`–`W3` workplaces                                                                                    |
| `joins-links.sql` | Joins        | `J1.*` records per person and records that contradict each other, `P1.*` possible duplicates in and outside `merge_candidates`, `N1.2`, `N1.3` exchanged names that the intake payload proves and that hide duplicates                                            |
|                   | Links        | `I3.*` links against the books and `value_crosswalk`, `M1` workplaces without a link                                                                                                                                                                              |
|                   | Integrity    | `I1.*` crosswalk, people, experts, files, old letters, support requests, old partners, projects and events with their people, programmes, files and pictures, old registrations with their outcomes, `L2` letters not carried, `I2.*` primary rows and duplicates |

## When

After every import that writes people, their links, speakers, files, old letters, support requests, partners, projects, events, programmes or registrations, on stage and in the
production run (#4453): run both files, compare them with the previous output, and
post the result to the Issue of that import. A new domain adds its own checks here.

## Run

Stage, from the repository root, 15 to 25 seconds each:

```bash
for f in values joins-links; do
  ssh -o BatchMode=yes ds-stage-1 'sudo docker exec -i stg-infra-postgres-1 psql -U ds -d ds_main -X -v ON_ERROR_STOP=1 -P pager=off' \
    < tools/old-platform/audit/$f.sql > $f.out
done
```

The files need `psql` (they use its variables) and the raw tables in the same
database. Each file makes its own session read-only and limits a statement to 120
seconds, so the caller needs no flag for that: a write in the session is refused with
`25006`. This also holds with `AUTOCOMMIT` off or `--single-transaction`.

The production run needs the same three things: `psql`, the raw tables in the
production database, and a role that reads the schemas `raw_bubble` and
`raw_directual` as well as the tables of `public`. `agent_ro`, the role behind
`pnpm prod:sql`, has no right on the raw schemas on stage, so it is not enough as it
is. Who connects and how is the route that #4453 chooses for the whole run; the
command is added here with it.

## Read the output

`values.sql` prints `check | people (or rows) | expected | detail`; `joins-links.sql`
prints `check | count | expected`, and a detail in `N1.*` and `J1.*`.

- Expected `0`: any other number is a defect or a case that has to be explained in
  the Issue by name of the check. A check that a fix names stays above `0` until the
  data is imported again with that fix.
- Expected `track`: no right number exists. Compare with the previous output; a jump
  that the import does not explain is a finding.
- `compared N` in the detail is the number of people the check could judge. `0` with
  `compared 0`, or a much smaller `N` than before, is a finding: the check read
  nothing, for example because a JSON key has another name.
- An empty value is never counted as a difference. Where that leaves people out, the
  output says how many (`N4`, `I3.13`, the `unknown region` row of `M1`).
- A case that a rule of the import intends is left out of the number only where the query
  proves it for that very row, and the rows left out are counted: in the detail
  (`empty by a rule: …`) or in an indented `left out` row. A jump there is a finding too.
- The labels are cited in Issues: do not renumber them. `N1.1` is absent because `N2`
  of `values.sql` asks the same question.
- `ERROR: <code>` without a text is intended: the text of a failed cast quotes the
  stored value.

## What is left out, and by which rule

The rules are in `apps/api/src/old-platform-migration/{cleansing,people,files}/README.md`. A
rule that changes there changes here.

| Check                   | Left out of the number                                                                                                                           | The proof in the query                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `L1 birth_date`, both   | 1970-01-01, a year outside 1900-2026, under 16 at the registration                                                                               | every date the source holds for the person, read as the import reads it                                                                                                                      |
| `L1 settlement`         | the person's own newer text names another place                                                                                                  | the text is queued or rejected; neither its key nor its candidate is the place of the payload                                                                                                |
| `L1 surname`            | a label, service junk («нет», «тест», «test»), an address, a value with no letter; a word with a patronymic's ending and no patronymic beside it | the value itself, and the stored patronymic is the same word                                                                                                                                 |
| `L1 specialty (bubble)` | a title that waits for a reviewer                                                                                                                | its row of `value_crosswalk` is `queued`                                                                                                                                                     |
| `N1` surname            | «Доктор», «Врач»                                                                                                                                 | they exist as surnames                                                                                                                                                                       |
| `N2`                    | a surname with a patronymic's ending whose order the person stated                                                                               | the intake payload states the same order                                                                                                                                                     |
| `N1.2`                  | the payload is the one exchanged                                                                                                                 | its family name has a patronymic's ending and the stored surname has none                                                                                                                    |
| `N1.3`                  | nothing proves the order                                                                                                                         | the same ending, and the payload has no patronymic                                                                                                                                           |
| `I3.6`, `I3.7`          | a place linked by the code of the payload                                                                                                        | the payload is the person's, names the place, and the stored link is that of its code; for another text of the place, its crosswalk row gives no link                                        |
| `I3.11`                 | a workplace linked by the doctor's region                                                                                                        | the only open organisation of the name in the region, derived again from the book; for a company, also its own town, a name not too general (`isGeneralName`) and no namesake that may be it |
| `I1.15`                 | an address no raw cell holds, when another address points at the same `files` row                                                                | that other address is in a raw cell the files import reads                                                                                                                                   |
| `I1.15`                 | an address no raw cell holds, when its file is an attachment                                                                                     | the kind of the `files` row: the import gives it to a file that none of the cells it reads holds                                                                                             |
| `P1.5`                  | a placeholder phone number                                                                                                                       | the digits                                                                                                                                                                                   |

`I1.15` does not check that the two addresses had the same content. Its «left out» line was 108 on stage on
2026-12-24; a rise that an import does not explain is a finding.
Its line of attachments is to be 45 for the files of 2026-12-23: 45 addresses of 40 files. A rise with a new
extract means a raw column with files that `file-columns.ts` does not read; `I1.16` cannot see such a column.

An attachment with an address in no raw cell is right, so `I1.15` alone no longer finds a cell that the import
failed to read: its file would be an attachment too. `I1.16` finds it. It counts the addresses of attachments
that are in a cell the import reads; there the file should have the kind of that column. A cell that got the
address only in a later raw load is the one other cause, because a stored file keeps its kind.

`I1.51` and `I1.64` count only what is certain: a row that names an old user by id or by an address only one of them has. A
row that the import finds through the address of an account is not asked. `I1.55` works the outcome out again from
the raw rows, all rows of a registration together. `I1.58` is no defect by itself: people registered for a recording.

`N4` and `I2.11` leave nothing out; they print a split by cause. Expected to stay in `N4`: a name with two
patronymics (`name-shift` in the people README). In `I2.11`: a complete number of another country beside a
`+7` one with the same last ten digits.

## What may be published

The repository is public, and the whole output of both files may be posted to an
Issue. A check that prints a stored value keeps to this:

| Check | What is printed                                                                                                                      |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `N5`  | a name of 20 and more people as its first letter and length, in any script; only the placeholders `No_name`, `No_lastname` as stored |
| `E1`  | a domain of 5 and more addresses that is a misspelt public mail service; other domains are only counted                              |
| `S1`  | a settlement text of 5 and more people; a text with a digit is masked                                                                |
| `W1`  | a workplace text of 15 and more people; the title of a sole proprietor is masked                                                     |
| `W3`  | a position of 15 and more people                                                                                                     |
| `D5`  | a registration day of 500 and more people                                                                                            |

Everything else prints counts. A new check follows the same rule: no name, address,
number or date of a person, and a typed text only from a stated number of people. Do
not post the result of a changed query that lists rows.
