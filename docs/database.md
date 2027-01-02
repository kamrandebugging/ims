# Database changes

The design is in the database design document (see `artifacts.md`). These rules apply to every change.

## Migrations

- Change `packages/db/prisma/schema.prisma`, then run `pnpm --filter @ims/db db:migrate`. Commit the migration with the schema.
- Write in SQL, inside the migration, whatever the schema file cannot express: check constraints, partial indexes, Row-Level Security and grants.
- Never change or delete a migration that is in `main`. Add a new one.
- Never change the database by hand.
- `pnpm db:check` runs the migrations on an empty database and on the version in `main`, and compares the result with the schema.

### Add, backfill, then remove

The new database must keep working with the code that is already running. So a change that replaces something takes three releases:

1. **Add** the new column or table. It is optional or has a default. The code writes both.
2. **Backfill** the old rows, and change the code to read the new place.
3. **Remove** the old column or table, in a later release than the one that stopped using it.

Never rename a column or table in one step, and never add a required column without a default to a table that has rows.

### The migration user sees no institute rows

Row-Level Security is forced, so it also holds the migration user, which has no policy. In a migration, an `UPDATE` of old rows changes nothing and reports no error, and adding a foreign key or a check does not look at them. A backfill must run `ALTER TABLE ... NO FORCE ROW LEVEL SECURITY` first and `FORCE ROW LEVEL SECURITY` again at the end of the same migration.

## Test data

`pnpm --filter @ims/db db:seed` adds two made-up institutes (an academy and a school) with two branches each. One person belongs to both. It is safe to run again, and it runs only against a local database.

## Login data

`users`, `authenticators`, `trusted_devices`, `password_resets`, `login_codes`, `auth_sessions` and `refresh_tokens` belong to a person, not to an institute, so they have no `tenant_id`. A session remembers the institute that is chosen now in `current_tenant_id`; requests check the membership there every time. Passwords are stored as Argon2id hashes, codes and link tokens only as hashes, and authenticator keys encrypted.

Before an institute is chosen, the login lists a person's institutes with `findOwnMemberships`. It reads as `ims_auth`, which sees only the rows of that one person. Do not use it for anything else.

## Sign-up

`POST /signup` creates the institute, its first branch and the owner's membership in one transaction, and the phone code is used up in that same transaction. So a refused sign-up leaves nothing behind and the code still works.

The code is sent before the institute exists. Its event in `outbox_events` therefore carries an id made only for that message, and the column has no foreign key to `tenants`. Row-Level Security on the table is the same as before.

## Branches

A branch is never deleted. It becomes `inactive`, so its records stay readable, and the application has no right to remove one. At least one branch stays active. Names differ within an institute, also in capitals. A rule over several rows, like these, first calls `lockInstitute`, so two changes at the same moment wait for each other.

## Files

The API never receives a file. `POST /files/upload-url` adds a `pending` row and returns a link to private storage (Cloudflare R2) for one PUT of the stated type and size. `POST /files/:id/complete` then reads the first copy, checks what the bytes really are, writes the checked bytes to a second place that no link can change, and makes the row `ready` or `refused`. Use a file only after `assertReady`, and show it with a link from `FilesService`, which works for 10 minutes. A new purpose needs `FILE_RULES` in `packages/contracts` and a migration for the checks on `files`.

A parent uploads documents before the form is sent, without a login (`/public/:slug/documents`). The form makes each file `linked` to one application (`documents`). A job in the `documents` queue removes a file that is not linked after one day, from storage too, and leaves its row as `removed`.

The bucket needs two settings when it is created: CORS for `PUT` from the web app's address, and a lifecycle rule that removes `uploads/` after one day. On a developer's computer the `storage` service of `infra/compose.local.yaml` stands in for R2. An `apps/api/.env` or `apps/worker/.env` made before this needs the four `R2_` lines of its `.env.example`.

## Academic sessions

`academic_sessions` holds the periods of an institute. One is current, their dates never overlap, and none is ever removed. A table that belongs to a period (batches, fees, results) points to (`tenant_id`, `id`) of its session, so its rows stay with that session when another one becomes current.

## Institute settings

`tenant_settings` has one row for each institute. A trigger on `tenants` adds it with the defaults of the institute's type and the approved fee defaults, and the same values are in `DEFAULT_SETTINGS` in `packages/contracts`. Change both together; a test compares them.

The fee settings are for invoices made from now on. An invoice copies the dates, amounts and percentages that it uses when it is made, and is never recalculated from the settings.

`tenant_features` says which features are on, with one row for each feature. A trigger adds the defaults of the type (`DEFAULT_FEATURES`). `findFeatures` also leaves out what the institute's plan does not include (`PLAN_FEATURES`). Change a feature only with `setFeature`, which writes the audit log. A new feature needs the list in `packages/contracts` and a migration that changes the check and the function and adds the row to every existing institute.

## Staff invitations

`invitations` holds a link for one new staff member, with the role and the branches. The membership is made when the link is accepted. Only the hash of the token is stored, and one invitation for a person can be open at a time. Before anybody is logged in, `findInvitingInstitute` finds the institute of a link as `ims_auth`, which sees only the row with that hash. Somebody who was removed and is invited again gets the old membership back.

## Applications

`applications` holds every request for admission, from the public form (`online`) and from the office. The public form has no login: `findInstituteBySlug` finds the active institute of a web name as `ims_auth`. A row cannot be stored without the version and language of the consent text that was accepted. The texts are in `CONSENT_TEXTS` in `packages/contracts`; never change one that was in use, add a new version. A B-Form or CNIC number is encrypted with a key from `AUTH_SECRET`, with a keyed hash to compare and the last 4 digits to show, so changing `AUTH_SECRET` needs these columns to be written again. A number is only accepted while `tenant_settings.collect_identity` is on; a new institute starts with it off.

## Students and guardians

`students`, `guardians` and `student_guardians` hold the people. `nextStudentNo` gives the student number from a counter in `tenant_settings`, which stays locked until the transaction ends and can only go up. The letters before it (`student_no_prefix`) can change for later students. A guardian with several children has one row and a link for each child.

## Courses, batches and enrolments

`courses`, `batches` and `enrollments` hold what is taught, to which group, and who is in it. An enrolment is never changed into another one: it ends (`transferred` or `left`), so attendance and fees keep the enrolment they began with. The database allows one active enrolment for each student and batch.

`batch_times` holds the weekly times of a batch, and `class_sessions` one row for each class on one day. The worker plans the next 14 days for every institute each hour (`planClasses`), and a change of a batch does it at once from the next day. The database allows one class for each batch, day and start time, so planning again adds nothing. A cancelled class stays cancelled. To find the institutes, the worker reads as `ims_auth`, which sees only the ids of active institutes, and only during this work (`for_scheduled_work`).

Every read of students goes through `visibleStudents` in the API. It applies the branches and, for the scope `own`, the batches of a teacher or the children of a parent.

## Attendance

`attendance_records` has one row for each class and enrolment. The attendance of a class is saved in one transaction with its absence alerts (`student.absent` in the outbox), while the class is locked. `alerted_at` says that the alert is on its way, so saving again tells nobody twice. When the list changes from absent to present after an alert, the API offers a correction, and `corrected_at` keeps it from being sent twice. A parent gets an alert only with consent for WhatsApp. `class_sessions.taught_by` keeps who gave the class, because the teacher share counts these. A class with attendance is never changed or removed.

`leave_requests` holds what parents ask for. The database refuses two requests of one student with a day in common, unless one was rejected. An approved request makes "leave" of "absent" on its days, in lists that are saved later and in lists that are saved already, and no alert goes out. A student who was present or late stays so. The main guardian is told about a yes and a no (`leave.decided`), with consent for WhatsApp.

## Fees

`fee_plans` says what a course costs from a day on, and `fee_plan_items` what is charged once beside it (admission, exam, books). A plan is never changed: a new price is a new row with its own start, and the application has no right to change or remove one. A plan of a batch counts before the one of its course, then the latest start counts, then the one that was added last. `feeOn` in `packages/db` answers what an enrolment pays on a day. Use it for everything that charges a fee.

`discounts` lowers the fee of one enrolment by an amount or a percentage, from its first to its last day. It does not touch admission, exam or books. Only an `approved` one counts: an owner's or admin's is approved at once, and an accountant's waits as `pending`. The application can write the decision and an earlier last day, and nothing else of a discount. A transfer gives the new enrolment the same discounts from that day on (`moveDiscounts`), and `POST /discounts/:id/end` ends one from today. `discountFits` refuses one that is more than the fee, together with the other approved ones, on any of its days. It needs the enrolment locked (`lockEnrollment`). If the fee falls later, `discountsOn` still never takes more than the fee.

`installments` holds the parts of a course or semester fee, for one enrolment. They always add up to the whole fee before discounts, and `splitEvenly` gives the paisa that are left over to the first parts. A discount is taken off when the invoice of a part is made. Once a fee is split, its total stays, also when the price changes. Removing the split is possible while no part is paid. A part with `paid_at` can never be changed or removed; a trigger refuses it.

`invoices` and `invoice_items` hold what is owed. The application can add lines and change the status of an invoice, and nothing else. The system never adds a fine or a late fee, however late the payment is. Only the owner (`fine.manage`) sets one on an invoice that is not paid, with `PUT /invoices/:id/fine` and the amount that the owner types. It is a line of the kind `late_fee`. `setFine` adds a line with the difference for every change, and the API shows their sum as one line. The columns `late_fee_paisa`, `late_fee_from` and `grace_days` are not used any more, and a later release removes them.

### Monthly invoices

`createInvoice` makes the invoice of one enrolment for one month, with its lines: the fee, its discounts, and admission, exam and books once. The database allows one invoice for each enrolment and month (`tenant_id, enrollment_id, period`), and the enrolment is locked, so runs at the same time make one. The price and the discounts are those of the first day of the month, or of joining. Each line keeps its reason: `percent` for joining late in the month, `discount_id`, or `installment_id`. A course or semester fee is charged once, or by its installments in the month of their due date. `enrollments.previous_id` names the enrolment that a transfer closed, so nobody pays the same month, course or admission twice after a transfer. The number (`INV-0001`) comes from `tenant_settings.last_invoice_no`.

`advance_entries` holds money that no invoice has used. The balance of a student is the sum. A new invoice uses it at once, unless the institute has switched that off. Entries are only added.

The worker looks every 10 minutes and starts one job for each institute and day (`jobs`, kind `invoice.generate`), from the invoice day on, when somebody needs an invoice. A unique index allows one a day. Students who join later in the month get their invoice in the first run of the next day, so the office has the day for discounts and installments. The run of the 1st also covers those who were added in the month before after its last run. Each invoice has its own transaction. If some fail, the queue tries the missing ones again. `jobs.result` says how many were made, skipped and failed. `POST /invoices/generate` starts a job at once, and `GET /invoices/jobs/:id` shows its progress.

### Payments and receipts

A row in `payments` is money that was received, and its `receipt_no` is unique in the institute. `payment_allocations` says how much went to each invoice, and the rest is a positive row in `advance_entries` with the `payment_id`. The parts and the advance are together exactly the payment. What is left to pay is always calculated from the lines, the advance and the allocations, and never stored.

Nobody can edit or delete a payment, its allocations or an advance entry: the application has no right to it, and triggers stop every other database user. A mistake gets a reversal beside it. Only `receipt_file_id`, the PDF, is filled in once by the worker.

Everything that moves money locks in one order: first the students (`lockStudents`), then invoices, then the numbers in `tenant_settings`.

`idempotency_keys` holds the answer to each request with an `Idempotency-Key`. It is saved in the same transaction as the work, so a repeated request gets the same answer, and a failed one can be tried again.

### Ledger, refunds and the daily check

`ledger_entries` has both sides of every movement, in the same transaction as its source: a payment, a refund, or an invoice that uses the advance. The accounts are `cash`, `fees` (what is really paid, not what is invoiced) and `advance` (what the institute owes to students).

| Movement                 | Debit             | Credit                          |
| ------------------------ | ----------------- | ------------------------------- |
| Payment                  | cash              | fees, and advance for the extra |
| Invoice uses the advance | advance           | fees                            |
| Refund                   | fees, and advance | cash                            |

A refund is asked for by the office and counts only after the owner approved it. It adds rows with its `refund_id` and the opposite amount to `payment_allocations`, `advance_entries` and `ledger_entries`, and `reverses_id` names the original entry. It takes the unused advance first, then the newest invoices of the payment, and then later invoices that had used the advance. A receipt that was written by mistake is corrected in the same way.

Three rules are checked at the end of each transaction by deferred triggers: the two sides of a source are equal, a payment has its parts and its entries, and so has an approved refund, within the payment. In a test that rolls back, run `SET CONSTRAINTS ALL IMMEDIATE` to check them.

`money_checks` has one row for each branch and day. The worker compares the payments, their parts, the refunds and the ledger over all time, stores every difference with its source, and tells the owners and accountants of the branch.

### Online payments

`merchant_accounts` holds the account of an institute at each payment gateway. The keys are encrypted with a key from `PAYMENT_SECRET`, which only the API and the worker have, together with the institute and the gateway, so they do not open in another row. `MerchantKeys` in `packages/server` is the only code that opens them, and no answer, audit entry or log line has them. Changing `PAYMENT_SECRET` makes every saved key useless. A merchant number belongs to one institute, because a callback is matched to an institute by it. An account is disabled and never deleted.

`payment_links` holds the private links of an invoice. A family opens one without a login, so it is found by the hash of its token: `findLinkedInstitute` finds the institute as `ims_auth`, which sees only the row with that hash. The token is also stored encrypted, so the office gets the same link again while it is good for another week. A link works for 30 days or until it is cancelled. It shows what is to pay at that moment, not the amount of the day that it was made.

`payment_attempts` has one row for each time that somebody starts to pay. `OnlinePaymentsService.start` takes the amount from the invoice, saves the attempt together with a `payment.check` job, and only then calls the gateway. So no payment is lost when a process stops or no callback comes. An attempt goes from `created` to `pending` and ends as `paid`, `failed` or `expired`. Money that arrives after all still makes a failed or expired one paid. Paid is the end, and a trigger refuses every other change.

A gateway calls `POST /webhooks/payments/{provider}`. The merchant number in the callback finds the institute (`findMerchantInstitute`, as `ims_auth`), and the keys of that institute check the signature on the original bytes. A correct callback is kept once in `gateway_events`, exactly as it came, and starts a `payment.callback` job. It never makes an invoice paid by itself: the worker asks the gateway with `inquireStatus`, and `settleAttempt` saves only that answer. It is the one place that saves an online payment. Too little leaves the invoice partly open, and too much goes to the advance. While a payment waits, the queue looks again every 15 minutes for 24 hours. One transaction of a gateway is one payment: `payments` has a unique key on `provider` and `provider_txn_id`.

A developer's computer has a mock gateway: set `MOCK_GATEWAY_URL` in the API and the worker, and save a merchant account for the gateway `mock` in test mode, with any merchant number and any secret. Its page lets you choose how the payment goes: paid, failed, slow, five callbacks, too little, too much, or no callback. It signs its callbacks and answers the worker as a real gateway does. Both apps refuse to start with it when `NODE_ENV` is `production`. A real gateway is added in `createProviders` and must pass `providerScenarios`.

A payment says in `source` how the money came. The older field `method` is always `cash` and only stays for clients that know it.

If money comes a second time for a paid attempt, its event gets the outcome `other_payment` and an error goes to the log, because a person has to return it. Story 60 compares our records with the gateway every day.

## Import from Excel

The office uploads an Excel file straight to storage. `POST /students/import/check` reads it and saves nothing. `POST /students/import` reads it again, saves the good rows in `import_rows` for the worker, removes the file and answers with a job (`jobs`). The worker adds 25 rows in each transaction, and a row changes its status in the same transaction as its student. So a job that runs again skips what is done. The data of a row is emptied when it is done, and identity numbers are encrypted before they are saved.

The system gives every student the number. A row with an admission number is a student who is here already, and an empty one is a new student. A row without a number, with the birth date and guardian phone of a student but another name, is a question: the name can be in Urdu, or it is a twin. `POST /students/import` refuses the file until `answers` says for each such row if it is the same child. `GET /students/import/{id}/students` gives the added students back as Excel with their numbers, in the form of the template.

A student counts as here already with a similar name and the same birth date, or with the same identity number. Such a row is skipped and listed. An Excel file is unpacked with a limit of 30 MB before it is read.

## Audit log

Call `recordAudit(tx, ...)` inside the transaction of the change. It keeps only the fields that differ, removes passwords, tokens and keys, and keeps only the last 4 digits of CNIC, B-Form, passport and phone numbers. It finds them by the field name (see `packages/db/src/audit-mask.ts`), so name a new private field to match, or add it there. The application can add and read entries, never change or remove them.

## Roles and permissions

`permissions` lists the rights the system knows, and the application only reads it. `roles` and `role_permissions` belong to an institute. A trigger on `tenants` gives every new institute the six built-in roles. A right has the scope `all` or `own`.

`memberships.role` is the kind of the member and decides how they log in. `memberships.role_id` is empty for the built-in role of that kind, or names a role the institute made; the database refuses one of another kind or institute. `findAccess` from `@ims/db` reads both on every request.

## Every new table

- IDs are `uuidv7()`. Times are `timestamptz`. Money is `bigint` in paisa.
- An institute's table has `tenant_id`, with Row-Level Security enabled and forced, a policy and an isolation test, in the migration that creates the table.
- A reference between two institute tables covers both `tenant_id` and `id`, so a row can never point to another institute's record. The referred table needs a unique key on (`tenant_id`, `id`).
- Common indexes start with `tenant_id`.

## Combined lectures

A teacher can have two batches at the same time only when a person says that it is a combined lecture. Without `combined: true`, the API refuses the batch with `TEACHER_BUSY` and saves nothing. `batches.combined` keeps the answer.
