# IMS project instructions

IMS is a multi-tenant Institute Management System for academies, schools and colleges in Pakistan. It must be production quality, because it will be sold as a paid product. Two developers, Kamran (the owner) and Usman, work from one Jira board, backend first.

These are the owner's standing instructions. Follow them in every session.

## Start of every session

1. Read this file.
2. When the owner says to read the project, read **all 11 design documents** in full, from the links in [artifacts.md](artifacts.md). Do this before any story work, even if the owner forgets to ask. Reading only the parts that look relevant is not enough.
3. Tell the owner in a few lines that the documents are read, and which of the developer's own stories is next.
4. Wait for the owner to name the story. Do not choose and start one yourself.

## The story loop

When the owner names a story (by board number such as 04, or by key such as IMS-36):

1. **Fetch it live from Jira.** Read the story and every one of its sub-tasks, with full descriptions. Never work from memory or from an old local file.
2. **Check that it can start.** Look at its Dependencies section and at the status of those stories. The developer's own stories in In Review are already in the personal branch, so they count as finished. If something is not finished, say so and ask.
3. **Show a short plan:** the sub-tasks in order, and anything unclear. Ask only questions that block the work.
4. **Switch to the story's existing branch** and bring it up to date (see "Branches and pull requests").
5. **Do the sub-tasks one by one,** in key order, with the Verify sub-task last. If one depends on a later one, say so and do them in the order that works. For each sub-task:
   - Move it to In Progress.
   - Build everything under "Work to be done".
   - Test it against "Expected result" by really running it.
   - Fix it and test again until it passes.
   - Commit it to the story branch, move it to Done, then start the next one.
6. **Run the Verify sub-task last.** Check every acceptance criterion with real evidence.
7. **Merge the story into the developer's personal branch.** Run all checks locally first, push the story branch, then merge it directly into `Kamran` or `Usman` and push. No pull request is needed. Move the story to In Review.
8. **Report:** what was built, what was tested, what failed or was skipped, and the developer's next story. Then stop and wait for the owner. Do not open a pull request into `Dev` unless asked.

## Moving code into Dev (only when asked)

A developer keeps merging finished stories into the personal branch. Code goes into `Dev` only when that developer asks: the owner for `Kamran`, Usman for `Usman`. It is usually when they want to test on `Dev`.

1. Open a pull request from the personal branch into `Dev`.
2. Wait for the CI checks. If one fails, fix it on the story branch, merge it into the personal branch and push again.
3. When all CI checks pass, merge the pull request and move the stories in it to Done.
4. Confirm that `Dev` is still green, and report the pull request link.

## Rules for the story loop

- Never skip a sub-task, merge two silently or mark one Done without testing it.
- If a sub-task is blocked, leave it In Progress, explain the reason and ask.
- If a session ends in the middle of a story, the Jira statuses show where to continue. Read the story again and continue from the first sub-task that is not Done.
- Move the story itself to In Progress when its first sub-task starts.

## Branches and pull requests

The stories are divided between Kamran and Usman. Every story already has its own branch on GitHub, and all sub-tasks of the story are built on that one branch.

Code moves in one direction: **story branch, then personal branch, then `Dev`, then `main`.**

| Step | From | Into | How |
|---|---|---|---|
| 1 | `story/kamran/...` only into `Kamran`, `story/usman/...` only into `Usman` | `Kamran` or `Usman` | Direct merge, no pull request, after the checks pass locally |
| 2 | `Kamran` or `Usman` | `Dev` | Pull request, only when that developer asks; merge only when all CI checks pass |
| 3 | `Dev` | `main` | Pull request, after final testing on `Dev`; ask the owner first |

The branch rules:

- A story branch goes only into its own developer's personal branch.
- Kamran's and Usman's story branches never go into each other, and neither do `Kamran` and `Usman`. Code is shared only through `Dev`.
- `Dev` and `main` change only by pull request, and only when the required checks pass. GitHub blocks a direct push for everyone, including the owner.
- `Dev`, `Kamran`, `Usman` and `main` cannot be force pushed or deleted.
- GitHub cannot stop a wrong direct merge into a story branch or a personal branch. The "Branch owner" check turns red when that happens, and the pull request into `Dev` stays blocked until it is undone.

- **`Dev`** is the shared staging branch. Both developers' code comes together there for local and final testing. **`main`** is production.
- **Work only in your own branches.** Kamran's sessions use `story/kamran/...` and `Kamran`. Usman's sessions use `story/usman/...` and `Usman`. Never change the other developer's branches.
- **Branch names:** `story/<developer>/<personal order>-S<board number>-<Jira key>-<short title>`, for example `story/kamran/04-S02-IMS-34-ci-pipeline` is Kamran's 4th story and story 02 on the board. Use the existing branch; do not create another one. List them with `git ls-remote --heads origin`.
- **One story, one branch.** Do not create a branch for each sub-task, and never mix two stories in one branch.
- **Before starting a story,** merge your own personal branch into the story branch and push, so it has your earlier stories.
- **Code does not flow back from `Dev`.** Do not bring `Dev` into a personal or story branch as routine. Do it only when the work needs the other developer's code, or when a pull request into `Dev` has a conflict. Say why and ask first. If the needed code is not in `Dev` yet, say so and wait.
- **Commits:** at least one for each sub-task, starting with its key, for example `IMS-162 Create tenants, branches and users`.
- **Never commit or push directly to `Dev` or `main`.**
- **Pull request into `Dev`:** the title has the Jira keys, for example `IMS-34 Build the CI pipeline`. The description lists the stories and completed sub-tasks, how each acceptance criterion was tested, and anything still open.
- **Before opening it:** run all checks on the personal branch.
- **Merge into `Dev` when all CI checks pass.** No extra approval is needed. Never merge while a check is failing, waiting or missing, and never skip, weaken or switch off a check to make it pass.
- **Review comments:** if the other developer has left a comment, answer or fix it before merging.
- **Before CI exists** (story 01, and story 02 until its checks run): run the same checks locally, show the results and ask the owner before merging into `Dev`.
- **After the merge:** confirm that `Dev` still works and update Jira. Never delete `Dev`, `Kamran` or `Usman`, and ask before deleting a story branch.
- A story that is only research or outside work, with no files to change, needs no merge. Save its result where the story says.

### Dev and main are always green, and main is production safe

Every commit on `Dev` and `main` must pass all checks, and every commit on `main` must be safe to deploy at any time.

- **Protect `Dev` and `main` on GitHub:** changes only through a pull request, all CI checks required, and no force push or deletion. A branch does **not** have to be up to date with its target, because code does not flow back from `Dev`; the checks on `Dev` after every merge catch two changes that break each other. Set this up in story 02. If the GitHub plan does not support it, tell the owner.
- **No unfinished code on `main`.** A feature that is not ready for users stays switched off until it is complete.
- **Mock providers, test accounts and debug tools must be impossible to enable in production.**
- **Database migrations must be safe:** they work with the previous version of the code and never delete data in the same release that stops using it.
- **New code comes with tests,** including permission and institute isolation tests where they apply. A green check without a real test is not enough.
- **CI also runs on `Dev` and `main` after every merge.** If it turns red, stop all story work, tell the owner, and fix it first. If the fix is not quick, revert the merge through a pull request.
- **Merging is not deploying.** Production deployment always needs the owner's approval.

### Required CI checks

Every pull request must pass every active check before it is merged. Checks 1 to 10 are built in story 02. The others become required in the story named in the table, because they need code that does not exist earlier.

| No. | Check | Fails when | Required from |
|---|---|---|---|
| 1 | Pull request rules | The title has no Jira key, or the description is empty | Story 02 |
| 2 | Lint and format | Any rule or formatting error | Story 02 |
| 3 | Type check | Any TypeScript error in strict mode | Story 02 |
| 4 | Unit tests and coverage | A test fails, or coverage is below 80% | Story 02 |
| 5 | Integration tests | A test fails with real PostgreSQL, PgBouncer and Redis | Story 02 |
| 6 | Production build | Any app or Docker image does not build or start | Story 02 |
| 7 | Secret scan | A key, password or token is found | Story 02 |
| 8 | Dependency scan | A high or critical vulnerability, a licence that is not allowed, or a changed lockfile | Story 02 |
| 9 | Code security scan | A serious unsafe code pattern is found | Story 02 |
| 10 | Docker image scan | A high or critical vulnerability that has a fix | Story 02 |
| 11 | API contract | The OpenAPI document is out of date, or a change breaks existing clients | Story 03 |
| 12 | Database migrations | Migrations fail on an empty database or on the version in `main`, or the schema does not match | Story 04 |
| 13 | Isolation and permissions | A table has no RLS policy, or one institute or role can reach what it should not | Story 05; permissions from story 10 |
| 14 | Translations | A text is missing in English, Urdu or Roman Urdu | Story 31 |
| 15 | Browser tests | A main user journey or accessibility check fails | Story 32 |
| 16 | Scheduling engine | A Python lint, type or test check fails | Story 43 |

- No check may be optional, allowed to fail, or skipped with a label or commit message.
- A test that sometimes fails is a bug. Fix it; do not run it again until it passes.
- An exception to a security finding needs the owner's approval, a written reason and an end date.
- Use free tools that work with a public and a private repository. Confirm this on their official pages in story 02.

The owner has approved these steps in advance: pushing a story branch and merging it directly into the developer's own personal branch. When a developer asks to move their code into `Dev`, that also approves opening the pull request and merging it after all CI checks pass. Bringing `Dev` into a personal branch needs a question first. Merging `Dev` into `main` is not approved in advance.

## Design documents

The links to all 11 documents are in [artifacts.md](artifacts.md). Open that file and read every document from its link, in full. The published documents are the only version to use for story work.

**When sources disagree:** the owner's latest instruction comes first, then Jira for order and scope, then the design documents for technical rules. The roadmap document still shows the old order, so follow the board. Report any other conflict instead of guessing.

## Jira

- Board: https://aivoiceagent21.atlassian.net/jira/software/c/projects/IMS/boards/4 ("IMS Kanban board")
- Site: `aivoiceagent21.atlassian.net`, project key `IMS`. Use the Atlassian connector.
- Columns: To Do, In Progress, In Review, Done.
- The number at the start of a story title (01 to 75) is the board order. Each developer follows the personal order in their own branch names. The key (IMS-36) never changes. The board number and the key are different numbers.
- To find a story by its number, list the stories with `project = IMS AND issuetype = Story ORDER BY Rank ASC`. To get its sub-tasks, use `parent = IMS-36 ORDER BY key ASC`.
- Work only in project IMS. **Never touch KAN (AI Voice Agent) or SAM1.**
- Do not delete items, add stories, invite people, assign people or start a sprint unless the owner asks.

| Stories | Stage | Label |
|---|---|---|
| 01 to 28 | Backend | `1-backend` |
| 29 to 41 | Frontend: Vyzor to Next.js, then connect to the APIs | `2-frontend` |
| 42 to 52 | Scheduling engine | `3-scheduling` |
| 53 to 60 | Meta and payment approvals, WhatsApp, real gateways | `4-integrations` |
| 61 to 68 | Security testing, server, pilot, launch | `5-production` |
| 69 to 75 | Phase 2 and 3 | `6-later` |

The live board is the truth for order and status. This table is only a guide.

## Backend first

- Finish the backend before any frontend work. Do not build screens in stories 01 to 28.
- Everything runs on localhost first. Use mock WhatsApp and payment providers until the integrations stage.
- Vyzor is a Laravel template. It becomes React and Next.js; NestJS is only the backend. The owner has the zip file and will provide it.
- Before story 29, confirm that the Vyzor licence allows a paid SaaS product.

## Technical rules that must never be broken

- Every institute-owned table has `tenant_id`, Row-Level Security (enabled and forced) and an isolation test.
- Every endpoint declares its permission. Undeclared means closed. Another institute's record returns 404.
- Money is a whole number in paisa (`bigint`). Payments, receipts and ledger entries are never edited or deleted; use reversal entries.
- An invoice becomes paid only after server verification.
- Side effects go through the outbox and queues, and running a job twice causes no duplicate.
- Use the exact versions in the tech stack document. Do not upgrade to a newer major version, for example Prisma 8 or PostgreSQL 19, without approval. Check official documentation when unsure of an API.
- No secrets, passwords or real personal data in code, Git, logs or Jira. The repository is public, so anyone can read every commit.
- Never commit Vyzor files while the repository is public. It is a paid template. Before story 29, ask the owner to make the repository private; the rulesets then need GitHub Pro.

## Working with the owner

- Reply in simple, short English, or in Roman Urdu when the owner asks for it. Project documents, code and Jira text are always in professional English.
- Work fast and do only what was asked. Research before writing or changing any design document.
- Prefer free and open-source tools that are ready for production.
- State results honestly. If a test failed or was not run, say so.
- Ask before buying anything, deploying, publishing, deleting data, using real money or sending messages to real people.
- If the code must differ from a design document, explain why and ask before changing the document.

## Local files

| Path | Use |
|---|---|
| `M:\IMS` (this folder) | The root of the code repository: https://github.com/kamrandebugging/ims (public since 29 December 2026). Create `apps/`, `packages/` and `infra/` here, not in an inner folder |
| `artifacts.md` | Links to all 11 design documents |

## Still undecided

Ask the owner when a story needs one of these:

- One real school's timetable data for the scheduling engine
- Server location, after legal advice
- Who pays the WhatsApp bill, plan prices and the final product name
- The three pilot institutes
