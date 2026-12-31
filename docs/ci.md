# CI checks

Every pull request into `Dev` or `main` must pass all of these. One failure blocks the merge. The same checks (except the pull request rules) run again on `Dev` and `main` after every merge, and on `main` every Monday.

## The checks

| No. | Job name on GitHub       | Fails when                                                                                                                   | Run it locally                                                    |
| --- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 1   | Pull request rules (Dev) | Wrong source branch, no Jira key, empty description, conflict markers                                                        | `bash .github/scripts/check-pull-request.test.sh` tests the rules |
| 2   | Lint and format          | Any lint or format error, or a skipped or focused test                                                                       | `pnpm lint`                                                       |
| 3   | Type check               | Any TypeScript error                                                                                                         | `pnpm typecheck`                                                  |
| 4   | Unit tests and coverage  | A test fails, or an app or package covers less than 80%                                                                      | `pnpm test`                                                       |
| 5   | Integration tests        | A test fails with real PostgreSQL, PgBouncer and both Redis                                                                  | `pnpm test:integration`                                           |
| 6   | Production build         | An app or image does not build, start, report healthy or run as non-root                                                     | `pnpm build`, then `pnpm images:check`                            |
| 7   | Secret scan              | Gitleaks finds a key, password or token in any commit                                                                        | `pnpm scan:secrets`                                               |
| 8   | Dependency scan          | A high or critical vulnerability, a licence that is not allowed, or a lockfile that does not match                           | `pnpm scan:dependencies`                                          |
| 9   | Code security scan       | Semgrep finds a serious unsafe pattern                                                                                       | `pnpm scan:code`                                                  |
| 10  | Docker image scan        | Grype finds a high or critical vulnerability that has a fix                                                                  | `pnpm images:check`, then `pnpm scan:images`                      |
| 11  | API contract             | `apps/api/openapi.json` is out of date, or a change breaks existing clients                                                  | `pnpm openapi:check`                                              |
| 12  | Integration tests        | A migration fails on an empty database or on the version in `main`, a released one was changed, or the schema does not match | `pnpm db:check`                                                   |
| 13  | Integration tests        | A table with institute data has no forced policy, or one institute can reach another's rows                                  | `pnpm test:integration`                                           |

The checks that run tools in containers need Docker. The first run downloads large scanner images and a vulnerability database.

`Branch owner` is one more workflow. It turns red after a wrong direct merge into a story or personal branch (see CLAUDE.md).

## The API contract

`apps/api/openapi.json` is written from the code by `pnpm openapi`. Commit it with every change to an endpoint. The check fails when the file does not match the code. It also compares it with the file in the target branch using [oasdiff](https://github.com/oasdiff/oasdiff) (Apache-2.0) and fails on a change that breaks existing clients. Such a change needs a new address, `/api/v2`. An answer may gain fields; removing or changing one breaks clients, and so does a new required field in a request. Locally the comparison is with `origin/Dev`; set `OPENAPI_BASE` to choose another commit.

## Tools

All are free for public and private repositories: [Gitleaks](https://github.com/gitleaks/gitleaks) (MIT), `pnpm audit` and `pnpm licenses`, [Semgrep Community Edition](https://semgrep.dev/products/community-edition) (LGPL-2.1; its rules are for [internal business use](https://semgrep.dev/legal/rules-license/), so they are downloaded at run time and never committed) and [Grype](https://github.com/anchore/grype) (Apache-2.0). The scanner images are pinned by digest in `infra/scripts/security-scan.mjs`.

CodeQL is not used: it is free only while the repository is public.

Gitleaks only receives security fixes now. Its author's newer project, Betterleaks, is the candidate when it has to be replaced.

## Licences

The allowed licences are listed in `infra/scripts/security-rules.mjs`. One rule is special: the `@img/sharp-*` packages, which Next.js uses for images, may be LGPL. They stay a separate library that we do not change.

## Security exceptions

An exception needs the owner's approval, a written reason and an end date. Add it to `security-exceptions.json` in the pull request that needs it:

```json
[
  {
    "tool": "dependencies",
    "id": "GHSA-xxxx-xxxx-xxxx",
    "reason": "The affected function is not used. A fix is expected in the next release.",
    "until": "2027-02-01",
    "approvedBy": "Kamran"
  }
]
```

| `tool`         | `id` is                                                  |
| -------------- | -------------------------------------------------------- |
| `secrets`      | The fingerprint that Gitleaks prints                     |
| `dependencies` | The GitHub advisory ID (GHSA)                            |
| `code`         | The Semgrep rule ID. It switches the rule off everywhere |
| `images`       | The CVE or GHSA ID that Grype prints                     |

After the end date the scan fails until the entry is removed or approved again. Comments such as `nosemgrep` or `gitleaks:allow` do not work, and audit settings in `pnpm-workspace.yaml` are refused.

## Branch protection

GitHub rulesets on `Dev` and `main` require a pull request, require the checks above, and block force pushes and deletion. A branch does not have to be up to date with its target, because code does not flow back from `Dev`; the checks that run on `Dev` and `main` after every merge catch two changes that break each other. Nobody can bypass them. A new job is added to the rulesets when it first reaches `Dev`.

Rulesets are free on a public repository. On a private repository they need a paid GitHub plan ([pricing](https://github.com/pricing)). Ask the owner before paying, and before making the repository private.

## Adding a check in a later story

1. Add a job to `.github/workflows/ci.yml` with a clear `name`. Do not add `paths`, `if:` or `needs` to it, because a skipped required check counts as passed.
2. Give it a command that also works locally, and add the command to the table above.
3. Break the thing it checks on purpose, in a throwaway draft pull request, and see it fail.
4. After the job has run once, add its name to the required status checks of the `Dev` and `main` rulesets (Settings → Rules → Rulesets).

A renamed job stays "expected" for ever in the rulesets, so change the name there at the same time.

| Later check       | Story       |
| ----------------- | ----------- |
| Permissions       | 10 (IMS-43) |
| Translations      | 31          |
| Browser tests     | 32          |
| Scheduling engine | 43          |
