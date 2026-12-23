# Old-platform migration — the old letters import

Issue #4613. The mail history of the old Doctor.School platform → `message_log` with `source = 'migration'`. Rules: ADR-0016 design §2.22 and §2.20; the mapping register `tools/old-platform/mapping/register/raw_directual.{sendmail,maillog,sendler,sendler_log}.csv`.

Run it after `old-platform:people`. It sends nothing and reads no letter body. One transaction reads, plans and writes everything: a run is whole or leaves nothing. Do not merge or erase accounts during a run. The same input a second time writes nothing.

## Files

| File                                                           | What                                                                                                                    |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `message-records.ts`                                           | Which raw columns are read (a missing one refuses the run), and raw rows → letters: recipient, template, dates, status. |
| `messages-plan.ts`                                             | Pure: letters + accounts + what earlier runs carried → the rows to add, and one outcome per letter.                     |
| `messages.service.ts`                                          | `OldPlatformMessages`: reads the DS state, runs the plan, writes in batches.                                            |
| `messages-report.ts`                                           | `MessagesReport`, the one JSON line.                                                                                    |
| `messages.main.ts` / `messages.module.ts` / `../import-cli.ts` | The operator command and its process: the database alone, no IdP, no mail.                                              |

## The rows

| Source        | Recipient          | `template`                                                  | `sent_at`      | Status                                                                      |
| ------------- | ------------------ | ----------------------------------------------------------- | -------------- | --------------------------------------------------------------------------- |
| `sendmail`    | the address `to`   | the subject `theme`                                         | `@dateCreated` | `sent`, `status_at = sent_at`                                               |
| `maillog`     | `emailTo`          | the subject `title`                                         | `dateCreated`  | `sent`, `status_at = sent_at`                                               |
| `sendler_log` | the WebUser `user` | `legacy:<sendler.template_id>`; no campaign: `legacy:other` | `@dateCreated` | bounced, else delivered, else sent, else queued; `status_at = @dateChanged` |

- **Subject:** `legacy:<subject>` when at least 20 different addresses received it, over `sendmail` and `maillog` together, and it has no `@`. Any other is `legacy:other`, because it can hold personal data.
- **Recipient:** the open account that has the address as `users.email`, else the only account that has it as a contact. Merges are followed first. An address that a closed account has, as `users.email` or as a contact, leads to nobody, even when another account has it as a contact. One exception: an open account that signs in with the address gets the letter, also when a closed account has it as a contact. A WebUser leads to its account through the crosswalk. An account is open when it is neither retired nor deactivated.
- **Carried once:** the log is append-only, so a carried letter is never changed, only the source date of its crosswalk row. A letter that stayed raw is tried again on every run.

## Known limit: a person erased before the import

An erasure removes the address itself, so the import cannot see whose it was. A `sendmail` or `maillog` letter to that address then counts as `recipient-unknown`. If another account has the address, as `users.email` or as its contact, the letter goes to that other account. Mailings are not affected: they go by the old user.

No such erasure exists today: its executor is not built (#816). Before the production run, check that no account was erased by value; if one was, do not run until this is solved.

## The report

Per source table `written + carried + notCarried = read`. `templates` lists the kept subjects of the written letters. No address is printed.

| Not carried         | Meaning                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------- |
| `no-address`        | The cell is empty or not one address.                                                                     |
| `address-shared`    | Several open accounts have it as a contact. No pair is queued: the people import owns `merge_candidates`. |
| `recipient-unknown` | No account has the address, or the WebUser was not carried.                                               |
| `account-erased`    | A retired or deactivated account has it, and no merge leads on.                                           |
| `date-unreadable`   | The source date is outside its format.                                                                    |

## Running

```sh
# on a box
sudo docker compose run --rm --no-deps api \
  node dist/old-platform-migration/messages/messages.main.js --dry-run
# on a workstation, against the dev stand (synthetic raw only)
pnpm --filter @ds/api old-platform:messages -- --raw-prefix <prefix> --dry-run
```

Exit 0 with the report on stdout; 1 with a reason on stderr when nothing was written.
