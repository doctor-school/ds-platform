# Audit of the moved old-platform data

Two read-only query files that ask whether the data an import wrote is complete and
makes sense. The import's own report proves that it wrote what its plan says; these
queries compare the result with the raw tables (`../raw-load/`) and look for what the
plan missed (#4855).

| File              | Question     | Checks                                                                                                                                                                                                                 |
| ----------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `values.sql`      | Completeness | `C1`, `C2`: filled and empty per target field. `L1`: the source holds a value and DS does not                                                                                                                          |
|                   | Sense        | `N1`–`N5` names (placeholders, wrong field, frequent values), `D1`–`D6` dates, `G1` gender, `T1`, `T2` phones, `E1`, `E2` e-mails, `S1` settlement texts, `W1`–`W3` workplaces                                         |
| `joins-links.sql` | Joins        | `J1.*` records per person and records that contradict each other, `P1.*` possible duplicates in and outside `merge_candidates`, `N1.2`, `N1.3` exchanged names that the intake payload proves and that hide duplicates |
|                   | Links        | `I3.*` links against the books and `value_crosswalk`, `M1` workplaces without a link                                                                                                                                   |
|                   | Integrity    | `I1.*` crosswalk, people and experts, `I2.*` primary rows and duplicates                                                                                                                                               |

## When

After every import that writes people, their links or speakers, on stage and in the
production run (#4453): run both files, compare them with the previous output, and
post the result to the Issue of that import. A new domain adds its own checks here.

## Run

Stage, from the repository root, about 15 seconds each:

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
- The labels are cited in Issues: do not renumber them. `N1.1` is absent because `N2`
  of `values.sql` asks the same question.
- `ERROR: <code>` without a text is intended: the text of a failed cast quotes the
  stored value.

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
