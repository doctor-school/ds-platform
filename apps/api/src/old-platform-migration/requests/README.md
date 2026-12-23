# Old-platform migration — the old support requests import

Issue #4613. The support requests of the old Doctor.School platform (`raw_directual.feedback_form_ds`, `raw_bubble.support_questions`) → `applications` of the kind `support` (033 EARS-31, EARS-32). Rules: ADR-0016 design §2.22 and §2.20; the mapping register `tools/old-platform/mapping/register/raw_directual.feedback_form_ds.csv` and `raw_bubble.support_questions.csv`.

Run it after `old-platform:people`. No notice is sent: `team_notice = imported`, `receipt_notice = not_applicable`. One transaction reads, plans and writes everything: a run is whole or leaves nothing. If an administrator changes a request the run writes, the run fails with a serialization error and is run again. Do not merge or erase accounts during a run.

## Files

| File                                                           | What                                                                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `request-records.ts`                                           | Which raw columns are read (a missing one refuses the run), and raw rows → requests. An unknown status refuses the run.      |
| `requests-plan.ts`                                             | Pure: requests + accounts + what earlier runs carried → the rows to add, the applicants to set, and one outcome per request. |
| `requests.service.ts`                                          | `OldPlatformRequests`: reads the DS state, runs the plan, writes it. The ledger rows have the source «migration».            |
| `requests-report.ts`                                           | `RequestsReport`, the one JSON line.                                                                                         |
| `requests.main.ts` / `requests.module.ts` / `../import-cli.ts` | The operator command and its process: the database alone, no IdP, no mail.                                                   |

## The rows

| Field        | `feedback_form_ds`                                                      | `support_questions`                                                                   |
| ------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| status       | closed, `accepted`, `closed_at = @dateCreated`: the form had no status  | «В процессе» → `new`; «Одобрено» → closed, `accepted`, `closed_at = Modified Date`    |
| payload      | `subject` (the value of the JSON `theme`), `message`                    | `number` (`id`), `message`                                                            |
| subject line | the subject, else «Обращение в поддержку»                               | «Обращение № …»                                                                       |
| contact      | `fio`, `email`, `phone` as typed                                        | `username`, `email`, `phone` as typed                                                 |
| applicant    | the account of `email_user_base`, resolved as the recipient of a letter | the account of the Bubble user whose e-mail `Creator` holds; a system label is nobody |

**The dates of `support_questions`** are read from `Creation Date` and `Modified Date`, which are the server's, in the zone of the export. The zone comes from the instant in `unique id`, and for this table that is the clock of the sender's device, which can be wrong. So the zone is the offset that at least 95% of the dated rows give, with at least 20 dated rows (`bubbleExport` with `idsFromDevice`). Otherwise one deviating row refuses the run, and so does a dated row whose date or id cannot be read.

The typed `email` never leads to an account. A closed request has `status_changed_at = closed_at`.

**A re-run** changes nothing of a carried request, because an administrator may have worked on it. One exception: an empty applicant is set when the account is found later. An erased request is neither changed nor written again.

## Known limit: a person erased before the import

An erasure removes the address itself, so the import cannot see whose it was. A `feedback_form_ds` request with that `email_user_base` is then carried with no applicant, and with the contact typed in the form. If another account has the address, as `users.email` or as its contact, the request goes to that other account. `support_questions` are not affected: they go by the old user.

No such erasure exists today: its executor is not built (#816). Before the production run, check that no account was erased by value; if one was, do not run until this is solved.

## The report

Per source table `written + carried + notCarried = read`; no value of a request is printed. `questionsWithOtherOffset` counts the `support_questions` rows whose `unique id` gives another offset than the zone; their dates are right and nothing is to be done.

| Not carried                          | Meaning                                                              |
| ------------------------------------ | -------------------------------------------------------------------- |
| `account-erased`                     | The sender's account is known, and it is retired or deactivated.     |
| `date-unreadable`                    | The source date is outside its format.                               |
| `message-empty`, `contact-empty`     | The request has no text, or names nobody.                            |
| `payload-invalid`, `contact-invalid` | A value is over its limit or cannot be stored. It is not cut to fit. |

## Running

**In production run it only when the release to roll back to already contains #4972 (`1ecd8d742`).** The daily purge of an older release has no kind filter and runs one minute after start: after a rollback it would expire the open old requests and erase the closed ones of 2024.

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/requests/requests.main.js --dry-run
# on a workstation, against the dev stand (synthetic raw only)
pnpm --filter @ds/api old-platform:requests -- --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written.
