# IMS

Institute Management System for academies, schools and colleges in Pakistan. This repository holds every part of the product. The rules for working in it are in [CLAUDE.md](CLAUDE.md), and the design is in [artifacts.md](artifacts.md).

## What you need

| Tool                                          | Version                                       | Check           |
| --------------------------------------------- | --------------------------------------------- | --------------- |
| Node.js                                       | 24 LTS                                        | `node -v`       |
| pnpm                                          | 10 or newer. It switches to 12.31.0 by itself | `pnpm -v`       |
| Docker Desktop, or Docker Engine with Compose | Running, not only installed                   | `docker info`   |
| Git                                           | Any recent version                            | `git --version` |

You need about 5 GB of free disk space. To get pnpm, run `npm install --global pnpm@12.31.0`.

## First run

```sh
git clone https://github.com/kamrandebugging/ims.git
cd ims
pnpm install
pnpm services:up
pnpm --filter @ims/db db:deploy
pnpm dev
```

Run `db:deploy` again after every pull that adds a database migration. `pnpm --filter @ims/db db:seed` adds two made-up institutes to work with ([database guide](docs/database.md)).

`pnpm dev` creates the missing `.env` files, starts the Docker services, waits until they are healthy, and then starts the three apps. The first run takes longer, because it downloads the Docker images.

| App    | Address                             | Purpose                                               |
| ------ | ----------------------------------- | ----------------------------------------------------- |
| web    | http://localhost:3000               | Next.js                                               |
| api    | http://localhost:3001/api/v1/health | NestJS API                                            |
| worker | http://localhost:3002/health        | Background jobs. This port only answers health checks |

`/health` says that the process is running. `/health/ready`, on the API and worker, also checks the services they need.

Press `Ctrl+C` to stop the apps. The Docker services keep running until `pnpm services:down`.

## Common commands

| Command                  | What it does                                                 |
| ------------------------ | ------------------------------------------------------------ |
| `pnpm dev`               | Start everything                                             |
| `pnpm build`             | Build every app and package                                  |
| `pnpm lint`              | Check code rules and formatting                              |
| `pnpm format`            | Fix the formatting                                           |
| `pnpm typecheck`         | Check the types                                              |
| `pnpm test`              | Unit tests. They need no Docker services                     |
| `pnpm test:integration`  | Tests against the real local PostgreSQL, PgBouncer and Redis |
| `pnpm db:check`          | Check the database migrations. Needs the services            |
| `pnpm openapi`           | Write the API document from the code                         |
| `pnpm openapi:check`     | See that it is current and breaks no client                  |
| `pnpm images:check`      | Build the three Docker images and see that they are healthy  |
| `pnpm scan:secrets`      | Look for keys and passwords in the commits                   |
| `pnpm scan:dependencies` | Check packages for vulnerabilities and licences              |
| `pnpm scan:code`         | Look for unsafe code                                         |
| `pnpm scan:images`       | Check the built images for vulnerabilities                   |
| `pnpm services:up`       | Start the Docker services and wait until they are healthy    |
| `pnpm services:down`     | Stop them. The data stays                                    |
| `pnpm services:status`   | Show their health                                            |

## Checks before a merge

Every pull request runs eleven checks, and all must pass. [docs/ci.md](docs/ci.md) lists them, how to run each one on your computer, how security exceptions work and how to add a check. Before you push, run:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
```

## Writing backend code

- **Input:** give every body, query and route parameter a Zod schema from `packages/contracts`: `@Body({ schema })`. An input without one is refused, and so is a field that the schema does not have.
- **Output:** name the success shape with `@ApiOkResponse({ standardSchema })`, then run `pnpm openapi` and commit `apps/api/openapi.json`.
- **Errors:** throw `AppError` from `@ims/server`. Its words are sent to the user. The message of any other error is never sent.
- **Logs:** use the NestJS `Logger`. Lines are JSON with the request number; phone numbers and secrets are removed.
- **Institute data:** read and write it only inside `withInstitute(db, tenantId, ...)` from `@ims/db`. In the worker, build job handlers with `instituteProcessor`. A query without an institute fails.
- **Audit:** for a change an institute must be able to trace (fees, attendance corrections, permissions, support access), call `recordAudit(tx, ...)` from `@ims/db` in the same transaction.
- **Events:** work that happens after a change (a message, a receipt) is saved with `addOutboxEvent` from `@ims/db`, inside the same transaction as the change. Never add a job to a queue directly. The worker sends the event, also after Redis was down. Put ids in the payload, never names or phone numbers, and write every job handler so that running it twice does nothing new.
- **Access:** every endpoint says who may use it, with one of `@Public()`, `@Authenticated()` (any member, for their own account) or `@RequirePermission('staff.manage')`. One that says nothing lets nobody in. Another company's server uses `@SignedWebhook(YourSignatureGuard)`.
- **Scope and branches:** with `@RequirePermission`, take `@CurrentAccess()`. When its `scope` is `own`, return only the person's own batches, children or self. Put `await branchScope(tx, access, query.branch_id)` on the branch column of every list, total, report and export, and check a single record with `assertInBranch`.
- **A new right** goes into `PERMISSIONS` and the default roles in `packages/contracts`, a new migration, and the permission table in the tests.
- **Changing requests:** every `POST`, `PUT`, `PATCH` and `DELETE` needs the header `x-ims-client`, or it is refused as a forged request. Before a refund, a key change or a role change, add `@RequiresRecentPassword()`.

Outside production, the API documentation is at <http://localhost:3001/api/v1/docs>.

## Structure

```text
apps/
  web/        Next.js
  api/        NestJS API
  worker/     NestJS worker
  scheduler/  Python scheduling service (story 43)
packages/
  db/         Prisma schema, migrations, seed, database client
  contracts/  Zod schemas and types shared by the apps
  server/     What the API and worker share: errors, logs, request numbers
  ui/         React components
  config/     Lint and TypeScript settings
infra/        Docker services and scripts
```

## Local services

All ports are open to your own computer only.

| Service     | Port | Purpose                                                       |
| ----------- | ---- | ------------------------------------------------------------- |
| PostgreSQL  | 5434 | Main database. Only migrations connect here directly          |
| PgBouncer   | 6432 | Every connection from the API and worker, in transaction mode |
| redis-queue | 6381 | Jobs. It never drops data and saves it to disk                |
| redis-cache | 6382 | Cache. It drops old entries when it is full                   |

There are two database users. `ims_migrator` owns the tables and runs migrations. `ims_app` is used by the apps and cannot create tables or bypass Row-Level Security. The worker switches to the `ims_relay` role for one job only: reading the outbox of every institute. The login switches to the `ims_auth` role to list the institutes of one person, before an institute is chosen.

A database created before these roles existed needs each missing one once, before `db:deploy`:

```sh
pnpm services:up
docker compose --env-file .env -f infra/compose.yaml exec postgres psql -U postgres -d ims -f /docker-entrypoint-initdb.d/20-relay-role.sql
docker compose --env-file .env -f infra/compose.yaml exec postgres psql -U postgres -d ims -f /docker-entrypoint-initdb.d/20-auth-role.sql
```

## Messages and login codes on your computer

With `MESSAGE_PROVIDER=mock` in `apps/worker/.env`, the worker sends nothing and keeps each message for 10 minutes. Read the newest one, for example a teacher's login code or a password reset link:

```sh
docker compose --env-file .env -f infra/compose.yaml exec redis-queue redis-cli lindex mock:messages 0
```

## WhatsApp and payments

No real provider is connected on a developer's computer. WhatsApp, JazzCash, Easypaisa and 1BILL use mock providers locally, which arrive with the stories that need them. A mock sends no message and moves no money. Mocks must be impossible to enable in production.

Use fake data only. Never copy real student, parent or fee data to your computer.

## Settings and secrets

- Each `.env.example` file is safe to commit. Its passwords work only on your own computer.
- The real `.env` files are ignored by Git. Never commit one, and never paste a real key into an example file, a test or Jira.
- If a new setting appears in an `.env.example`, add it to your `.env` yourself. `pnpm dev` never changes an existing file.

## Versions

Dependencies use exact versions from the tech stack document, without `^`. Commit `pnpm-lock.yaml` with every change. Do not install `prisma` without a version, because the newest one is 8.

## Common problems

| Problem                               | What to do                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `failed to connect to the docker API` | Start Docker Desktop and wait until it says it is running                                                          |
| `port is already allocated`           | Another program uses the port. Change it in the root `.env`, and in the `.env` files of the apps and `packages/db` |
| `EADDRINUSE` on 3000, 3001 or 3002    | An old copy is still running. Stop it, then run `pnpm dev` again                                                   |
| `password authentication failed`      | The database keeps the passwords from its first start. Put the old values back in `.env`                           |
| `Wrong or missing settings`           | Compare the app's `.env` with its `.env.example`                                                                   |
| `Unsupported engine`                  | Install Node.js 24                                                                                                 |
