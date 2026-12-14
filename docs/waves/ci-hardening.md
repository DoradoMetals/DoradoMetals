# ci-hardening

One lane, the rules the three GitHub workflows and their helper scripts keep.
Tests first (ruling 153). No application code, no migration, no screen.
This lane merges before `dev` is merged to `master`.

The repository is public. A workflow file is therefore read, forked and
triggered by people we do not know, and every Actions log and artifact can be
downloaded by any GitHub account. Each rule below follows from that.

## A. `check` holds no secret

`check.yml` runs on every push to `dev` and `master` and on every pull
request. It names no `secrets.*` value and calls no action that derives one.

- The steps that reach a remote database leave the file: the `railway-env`
  step and `test:on-dev`. CI runs the lints, the typechecks and the frontend
  typecheck. A test run in CI comes back in its own lane, on a database that
  holds no production row (owner decision pending).
- Top-level `permissions: contents: read`. Every `actions/checkout` sets
  `persist-credentials: false`.
- `lint:workflows` (section E) is one of the lints the job runs.

## B. `deploy-staging` deploys only this repository's own `dev`

The deploy job runs in exactly two cases:

1. `workflow_dispatch` on `refs/heads/dev`.
2. A `workflow_run` of `check` that ended in `success`, whose own event was
   `push`, whose `head_branch` is `dev`, and whose
   `head_repository.full_name` equals `github.repository`.

Nothing else starts it: not a pull request's `check`, not a branch named
`dev` in another repository. The job checks out
`github.event.workflow_run.head_sha || github.sha` with
`persist-credentials: false`, under `permissions: contents: read`, and one
`concurrency` group (`deploy-staging`, no cancel in progress).

## C. `refresh-staging` leaves no dump behind

- The workflow uploads no artifact. The dump is written under
  `$RUNNER_TEMP`, and a step with `if: always()` deletes it.
- The `guard` job runs only on the default branch
  (`github.ref == 'refs/heads/master'`), so a dispatch from another branch
  does nothing.
- `api/scripts/refresh-staging.mjs`: when the script made its own temp
  directory (no `--dump-out`), it deletes that directory on every exit path.
  A `--dump-out` path inside the git work tree is refused before any
  connection is opened.
- `.gitignore` ignores `*.dump` and `*.dump.age`.
- The staging rollback copy is `staging_prev`, as today. Where the off-site
  production backup goes is the owner's decision and is not part of this lane.

## D. Pinned actions, pinned tools

- Every non-local `uses:` in `.github/` ends in a 40-hex commit id, with the
  tag as a trailing comment (`# v4.2.2`). The lane agent reads each id with
  `git ls-remote https://github.com/<owner>/<repo> refs/tags/<tag>` and
  writes the tag it resolved.
- The Railway CLI is installed by exact version (`@railway/cli@x.y.z`) in
  both places it is installed (`deploy-staging.yml`,
  `.github/actions/railway-env/action.yml`).
- Every workflow has a top-level `permissions:` block.
- `.github/dependabot.yml` watches `github-actions` weekly.

## E. `lint:workflows`

`api/scripts/lint-workflows.ts`, run as
`pnpm --filter @dorado/api lint:workflows`, with a `--self-test` like every
other lint (`lint:script-guards` requires one). It reads every file under
`.github/workflows/` and `.github/actions/` and refuses:

| rule | what it refuses |
|---|---|
| pinned-uses | a non-local `uses:` that does not end in `@<40 hex>` |
| pinned-cli | `npm i -g` (or `npm install -g`) of a package with no exact `@x.y.z` |
| permissions | a workflow with no top-level `permissions:` |
| no-persisted-token | an `actions/checkout` step without `persist-credentials: false` |
| pr-no-secrets | `secrets.` or the `railway-env` action in a workflow that has a `pull_request` trigger |
| workflow-run-own-push | a `workflow_run` workflow that checks out `head_sha` and whose job `if` does not name all of: `workflow_run.event == 'push'`, `workflow_run.head_repository.full_name == github.repository`, `workflow_run.conclusion == 'success'` |
| no-dump-artifact | `actions/upload-artifact` in a workflow that runs `pg_dump` or `uat:refresh`, and any artifact `path` that ends in `.dump` |
| default-branch-secrets | a `workflow_dispatch` workflow that reads `secrets.PROD_READONLY_DATABASE_URL` and has no job-level `if` on `github.ref == 'refs/heads/master'` in the first job that reads it |

The self-test holds one failing fixture and one passing fixture per rule, as
strings in the script. The lint joins the `api-lint` group in
`scripts/check.mjs` and the lint loop in `check.yml`.

**Red first:** the test agent writes the lint's rules and its self-test
fixtures and runs the lint on today's workflow files: every rule in the table
reports at least one line. Then the lane agent changes the workflows until the
lint is silent.

## F. `lint:script-guards` does not need a database

Five scripts' self-tests need a database: `encrypt-payout-details.ts`,
`verify-backfill.mjs`, `audit-query-paths.mjs`, `audit-non-finite.mjs`,
`audit-plaintext-secrets.ts`. They sit in a named map `REAL_NEEDS_DATABASE`
in `lint-script-guards.mjs` (a reason per entry, and the same `STALE-` check
the other maps have: an entry for a script that no longer needs a database, or
no longer exists, fails the lint).

- The default run does not execute those five. It prints one `deferred` line
  for each, always.
- `lint:script-guards -- --db-only` executes only those five.
- `scripts/check.mjs` runs `api:lint:script-guards:db` in the `dev-db` group.
- The lint's own `--self-test` gains the case: a script named in the map is
  deferred and printed, not run.

**Red first:**
`DATABASE_URL= DEV_DATABASE= pnpm --filter @dorado/api lint:script-guards`
exits non-zero today with five `SELF-TEST` lines. After the change it exits 0
with five `deferred` lines, and `--db-only` with the lane's `api/.env` runs
the five and exits 0.

## Rules added in the second round

Each rule is a test first (ruling 153).

1. **The main path refuses a dump path in the work tree.** A run of the
   script itself, `--from <url> --dump-out <repository root>/x.dump`, with
   no target named, exits non-zero and names the work tree; it does not name
   a missing connection variable, because it has not read one yet.
2. **The main path uses its own temp directory.** A `--from ... --commit`
   run with no `--dump-out`, a `PG_BIN` that holds a stand-in `pg_dump`
   which writes its file and exits 1, and a fresh `TMPDIR`, exits 1 and
   leaves `TMPDIR` empty.
3. **A signal is an exit path.** A SIGINT or a SIGTERM while the run is in
   progress removes the own temp directory; the process then exits 130 or
   143. The handlers are removed when the run returns.
4. **In CI the script prints labels and exit codes only.** When
   `GITHUB_ACTIONS` is `true`, the output of a child process (`pg_dump`,
   `pg_restore`, `migrate`, a verifier) goes to a file under `$RUNNER_TEMP`,
   pass or fail, and the script prints the step's label and its exit code.
   The script prints no database host and no port there. The workflow's
   `if: always()` step removes those files with the dump. Outside CI the
   script prints what it prints today.
5. **`workflow-run-own-push` reads how the terms join.** Inside the
   `workflow_run` case of a job `if`, the terms join by `&&` only. Every job
   of a `workflow_run` workflow that reads a secret (by name, by index, or
   through a local action that reads one) carries the three terms, with or
   without a checkout; a job with no `if` is a finding.
   `default-branch-secrets` reads the same way: the branch term is joined to
   the rest by `&&` at the top level.
6. **More that `lint:workflows` refuses:** the `pull_request_target`
   trigger; a `write` scope or `write-all` in a workflow that a
   `pull_request` starts; `toJSON(secrets)` and `secrets[...]` count as a
   secret read; `actions/cache` and `gh release upload` in a workflow that
   makes a dump; a job with no `timeout-minutes`. The three workflows get
   one: `check` 30, `deploy-staging` 20, `refresh-staging` 90.
7. **`--db-only` runs a self-test or nothing.** It runs a listed script
   only when the script's source holds the `--self-test` flag; a listed
   script without one is `STALE-DB` and is not started. Every reason in
   `REAL_NEEDS_DATABASE` is a non-empty string, and the lookups use
   `Object.hasOwn`.
8. **Two more path cases:** `<base>/link-to-sub/../x.dump` where the
   physical parent is in the tree, and a relative `x.dump` with the working
   directory in the tree. Both are refused.

Not in this round: where the `concurrency` group sits (a skipped run can
replace a pending deploy; it needs a look at a real run on GitHub); a GitHub
environment with a branch rule for the production secret (a repository
setting, the owner's); an off-site backup (the owner's decision).

## Rules added in the third round

Each rule is a test first (ruling 153). A lint rule gets one fixture that
fails without it and one good form that passes.

1. **In CI every child's output is kept, not printed.** Rule 4 of the second
   round holds for the `psql` calls and for the `pg_dump | pg_restore` clone
   of `test_ci` too. Two cases, in CI, with stand-in tools: a `psql` that
   fails and writes a marker line to stderr; and a clone whose `pg_restore`
   fails and writes a marker row. In each the script prints the label and
   the exit code, the marker is not in the script's output, and a file under
   `$RUNNER_TEMP/refresh-output` holds it. In CI the script prints no dump
   size.
2. **A signal stops the run.** A SIGINT or a SIGTERM sent to the script's
   own process only, while a child step runs, ends that child, starts no
   later step, removes the own temp directory and exits 130 or 143. The case
   is a main-path run with a stand-in `pg_dump` that writes its file and
   then waits: after the signal the exit code is 143, `TMPDIR` is empty, the
   stand-in is no longer running, and the stand-in `psql` and `pg_restore`
   were never started.
3. **The source is read from the environment.** `--from-env <NAME>` reads
   the source connection from the environment variable `<NAME>`; it and
   `--from` do not go together; an unset or empty variable is a refusal that
   names the variable and not its value. The workflow's refresh step uses
   it, so no connection string is on a command line of the workflow. A
   workflow `run` line that passes a `*_URL` variable or a secret as an
   argument is a finding (`no-secret-argument`).
4. **`workflow-run-own-push`, term by term.** The job `if` is read as its
   top-level `||` branches. Each branch holds either the three own-push
   terms (`workflow_run.event == 'push'`, `head_repository.full_name ==
   github.repository`, `conclusion == 'success'`), or `github.event_name ==
   'workflow_dispatch'`; a term counts only as a top-level `&&` term of its
   branch, written as that comparison and not inside `!`, `!=`, a function
   or a further comparison. Fixtures: the good `if` less each one of the
   three terms; a branch that is neither form; a negated term; a term inside
   a function.
5. **An `if` is an expression.** A job or step `if` is a bare expression,
   or exactly one `${{ }}` with nothing outside it; as a block scalar it is
   `>-` or `|-` (`unsound-if`). Fixtures: `if: >`, `if: |`, a quoted
   `${{ }}` with a trailing space, two `${{ }}` joined by `&&`.
6. **A secret read counts wherever it is written.** A secret in the
   workflow-level `env` is read by every job. A job that reads the
   production secret in any form (by name, by index, `toJSON(secrets)`,
   `secrets: inherit`) carries the default-branch term joined by `&&`, and
   every such job is judged, not the first; `always()` and `!cancelled()` in
   that `if` are a finding.
7. **A `workflow_run` job that takes the triggering run's code or files is
   judged.** A checkout of any `github.event.workflow_run.head_*` ref, or a
   download of the triggering run's artifacts, puts the job under
   `workflow-run-own-push`, secret or no secret.
8. **The dump has two steps.** `refresh:staging`, `uat:refresh` and
   `refresh-staging.mjs` each count as making a dump. In a workflow that
   makes a dump, only the step that makes it and the `if: always()` step
   that removes it name `DUMP_FILE` or a `.dump` path (`no-dump-artifact`).
9. **Known triggers, known actions.** `on` holds only `push`,
   `pull_request`, `workflow_run`, `workflow_dispatch` and `schedule`
   (`known-triggers`). `uses` names only `actions/checkout`,
   `actions/setup-node`, `pnpm/action-setup` or a local `./.github/actions/`
   path (`known-actions`); a new action is added to the list in the same
   change that first uses it.
10. **No event text in a script.** A `run` block holds no
    `${{ github.event.` and no `${{ github.head_ref` (`no-event-in-run`);
    the value goes through `env`.
11. **A tool is installed at an exact version.** A global install in any
    spelling (`npm i -g`, `npm install --global`, `npm --global install`,
    `pnpm add -g`, `yarn global add`), `npx` and `pnpm dlx` name an exact
    version; a download piped into a shell is a finding (`pinned-tools`).
12. **The lint refuses what its reader does not follow** (`plain-yaml`): an
    anchor or an alias; a flow sequence or flow mapping that does not close
    on its line; a `${{` that does not close on its line outside an `if`
    block scalar. The file header lists these as refused forms.
13. **The small job has a small limit.** `guard` in `refresh-staging.yml`
    has `timeout-minutes: 5`; the ceiling for it in the self-test is 5.
14. **Case names say what the cases check.** The `--db-only` fixture for a
    listed script with no `--self-test` reads `DATABASE_URL`, so it fails if
    it is started. The inherited-name case calls the lookup itself. Fixtures
    exist for `secrets: inherit`, `gh release create` and a job with a
    job-level `uses` (no `timeout-minutes` asked).

Not in this round: the three points left by the second round; connection
strings in the argument list of `pg_dump`, `psql` and `pg_restore` (as
before the lane); one-line flow mappings such as `with: { a: b }` (see rule 3 of
the fourth round).

## Rules added in the fourth round

1. **Every child's output is kept, the clone's too.** In CI the standard
   error of the clone `pg_dump` is kept under the output directory when the
   child passes and when it fails; its standard output is the dump and is
   never kept. Cases hold three paths: the `psql` try that fails, the clone
   `pg_dump` that passes, the clone `pg_restore` that passes.
2. **`--from-env` takes a Postgres URL only.** A value whose scheme is not
   `postgres:` or `postgresql:` is refused by the variable's name, never by
   its value, before any child starts. The same check holds for `--from`.
3. **A job and a step are block mappings.** `plain-yaml` refuses a flow
   mapping as a list item and as the value of `jobs`, of a job id or of
   `steps`. A flow mapping or flow sequence that closes on its line stays
   allowed as the value of any other key (`with: { a: b }`,
   `branches: [dev]`). The lint's header says the same.
4. **The job that makes the dump saves no cache.** In a job that reads the
   production secret, a known action with a `cache` input is a finding.
   `refresh-staging.yml` drops `cache: pnpm` from that job.
5. **Each sentence of rules 4, 6, 8 and 12 of the third round has a case
   that fails without it.** For each of the three own-push terms, the
   dispatch term and the master term: the term followed by a further
   comparison (`== false`) is not that term, and the term reached through a
   property of a function result is not that term. A bracket inside a quoted
   string does not hide a top-level `||`. `master && x || y` does not join
   the master term. The production secret read through a computed index is
   read. A step that names the dump only to remove it is exempt only with
   `if: always()`. An alias as a `run` value is refused.

Not in this round: the time a stopped child takes to end; the same-host
check for a source other than the production variable; connection strings
in a child's argument list; exact versions of the tools the refresh job
installs with `apt`.

## Rules added in the fifth round

1. **A flow value never starts a line.** `plain-yaml` refuses a line that
   holds only `-` (a comment after it changes nothing), and a line of
   structure (not the body of a block scalar) that starts with `{` or `[`.
   So a step, a job, the value of `steps` and the value of `jobs` are
   refused when the flow value stands on the line after its key, the same
   as on the key's own line. One case for each of the four forms, and each
   reports `plain-yaml`. The lint's header says the same.
2. **A tag is refused.** `plain-yaml` refuses a value or a list item that
   starts with `!` (`!!map`, `!!seq`, a named tag). A `!` inside a quoted
   string or inside an expression (`${{ !cancelled() }}`) is not a tag.
3. **The `cache` input is read in a one-line `with` too.** In a job that
   reads the production secret, `with: { node-version: 24, cache: pnpm }`
   on a known action is the same finding as the block form. The lint holds
   one copy of this rule: the check of the lint's own workflow files calls
   the same function as the rule.
4. **A source is a Postgres URL in the form the tools read.** `--from` and
   `--from-env` take a value that starts with exactly `postgres://` or
   `postgresql://`, in lower case, and holds no white space and no control
   character. Any other value is refused by the flag or the variable's
   name, never by any part of its value, before any child starts. This
   replaces the scheme check of rule 2 of the fourth round.
5. **Each sentence below has a case that fails without it.**
   - An `if` is read through every level of `||`: a group in brackets that
     holds its own `||` is read as its branches. A group whose one branch
     is `true` does not carry the three own-push terms.
   - A term inside the arguments of a function is not a top-level term,
     and that holds when `&&` joins it to other terms inside the call. One
     case for the own-push terms, one for the master term.
   - Rule 3 of the fourth round holds for every job id, not the first
     only: a second job written as a flow mapping is reported at its line.
   - Rule 4 of the fourth round holds on every trigger (a `schedule`-only
     workflow), for every known action and for every value of `cache`
     (`pnpm/action-setup` with `cache: true`).
   - When the clone `pg_dump` fails after it wrote part of the dump, no
     kept file and no printed line holds that part.
   - Outside CI no output directory is made.
   - A merge key (`<<`) is refused, with an alias and with a one-line
     flow value.
6. **The text that was checked is the text that is committed.** The
   lane's script files are formatted with the repository's prettier in the
   lane. Every command of the lane gives the same result after the format.

Not in this round: a `cache` input on a local action; a false
`known-triggers` finding for `on:` written as a one-line flow mapping; and
the four points the fourth round left out.

## Rules added in the sixth round

The reader follows a small part of YAML. These rules say what that part is,
so a form outside it is refused and not read a second way.

1. **A key is a plain name.** Every key the lint reads, on a line of
   structure or inside a one-line flow value, is a name of letters, digits,
   `_`, `-` and `.`, written plain or in quotes. `plain-yaml` refuses a key
   with any other text: a tag before the name, an anchor before the name, a
   `?` before the name, white space inside the name.
2. **The explicit forms are refused.** A line of structure that is `?` or
   starts with `? `, and a line of structure that is `:` or starts with `: `,
   is `plain-yaml`. The body of a block scalar is not a line of structure.
3. **A tag is refused inside a one-line flow value too.** Where a key, a
   value or an item starts inside `{ }` or `[ ]`, a `!` there is
   `plain-yaml`. A `!` inside a quoted string or inside `${{ }}` is not a
   tag, as before.
4. **A document marker.** `---` is allowed only as the first line of
   structure and alone on its line (a comment may follow). A `---` with a
   value on its line, a `---` after the first line of structure, and a `...`
   line are `plain-yaml`.
5. **An input name is compared without case.** GitHub gives an action its
   inputs without regard to case, so `CACHE` and `Cache` are `cache`: the
   `no-dump-artifact` rule reports each, in the block form and in a one-line
   `with`.
6. **`--from` and `--from-env`: what follows the prefix.** After
   `postgres://` or `postgresql://` the value holds 1 to 2,040 characters,
   each a printable ASCII character that is not a space, `'`, `"` or `\`. A
   real connection string writes any other character percent-encoded. Any
   other value is refused by the flag or the variable's name, before any
   child starts. So every value the script accepts is a value its output
   filter covers in full.
7. **A case for each of these sentences**, because the code holds them and a
   case must prove it:
   - a line that is only `-`, and one with a comment after the dash, each
     with block keys on the next lines: `plain-yaml`;
   - the body of a block scalar is not read as structure when the header
     carries an indentation indicator (`|2`), when it keeps the final line
     breaks (`|+`), and when the scalar is a list item (`- |`);
   - a tag before a key at the top level (`!!str jobs:`), a tag after a dash
     and before a key (`- !!str uses: ...`), the non-specific tag (`! `) and
     the verbatim tag (`!<...>`): `plain-yaml` each;
   - a scheme that only starts like the two (`postgresx://`,
     `postgresql+x://`): refused, both flags.
8. **The header says what the code does.** The lint's header lists every
   form `plain-yaml` refuses after this round, and no comment says the reader
   does a thing it does not do.
9. **Indentation is spaces.** `plain-yaml` refuses a line of structure
   whose leading white space holds a tab, in a workflow and in a composite
   action. The body of a block scalar is not structure. A tab after the
   first character of a line that is not white space changes nothing.
10. **A `${{ }}` expression ends at its `}}`.** Where the reader leaves
    out the text of an expression, it leaves out all of it up to the
    closing `}}`, also when the expression holds a `}`, a `{` or a `}}`
    inside a quoted string (`${{ format('}') }}`); a quoted string inside
    an expression is not searched for the end. A line where the reader finds `${{`
    and no closing `}}` on the same line of structure is `plain-yaml`.
11. **In a block scalar body an expression stays on one line.** In the
    body of a block scalar that is not the `if` of a job or a step, a
    `${{` with no closing `}}` on the same line is `plain-yaml`. So a
    value on a later line of that expression is never left unread: the
    file is refused. A folded `if` may hold one expression over several
    lines. A case for each: the production secret, the whole secrets
    context, a named secret and an event value on a middle line, in a
    `run` body and in a folded `env` value; and the secret on the opening
    line and on the closing line.

Not in this round: a continuation line of a multi-line plain or quoted
scalar that starts with `{`, `[` or `!`, or that holds a `: `, stays
refused (write the value on one line or as a block scalar); and what the
fifth round left out.

## Rules added in the seventh round

The sixth round said what the reader accepts. This round makes that part
smaller, so the lint and any YAML reader see the same lines, the same keys
and the same names.

1. **A file is printable ASCII.** A workflow or a composite action holds
   only the characters U+0020 to U+007E, the line feed, a carriage return
   directly before a line feed, and a tab where rule 9 of the sixth round
   allows one. Any other character anywhere in the file, in a comment and
   in the body of a block scalar too, is `plain-yaml`. So a line of the
   file is a line for every reader.
2. **One key grammar.** A key starts with a letter or `_`; letters,
   digits, `_` and `-` follow. It is written plain. `plain-yaml` refuses
   every other key: one that starts with a digit, `-` or `.`, one that
   holds a `.`, one in quotes. The check and the reader use one pattern,
   so a line is a key for both or for neither. This replaces the list of
   characters in rule 1 of the sixth round.
3. **The folded `if`.** Rule 11 of the sixth round lets one expression
   run over several lines only in the `if` of a job or of a step. A key
   named `if` in any other place (`env`, `with`, `defaults`, an input of a
   composite action) is an ordinary key, and rule 11 holds for its body.
4. **`secrets` is followed by a name.** In an expression, `secrets` is
   followed by `.` and a name that starts with a letter or `_`, with no
   white space between. Every other use (`secrets.*`, `secrets[`, the
   bare word as an argument, white space around the dot) reads every
   secret: the rules that count a secret and the rule for the production
   secret each count it.
5. **A context is read by its dotted name.** Inside an expression, and in
   an `if` value written without `${{ }}`, a `[` outside a quoted string
   is `plain-yaml`. A context name is compared without case, and white
   space around a dot changes nothing: `github . EVENT . workflow_run`
   is `github.event.workflow_run` for every rule that reads a context.
6. **An input that must be present is spelled as documented; an input
   that must be absent is found in every spelling.** On a checkout step
   `with` is a block mapping and holds the line
   `persist-credentials: false` in lower case; a one-line `with` or
   another spelling of the name is reported by `no-persisted-token`. The
   `cache` input is found without regard to case (rule 5 of the sixth
   round). This sentence replaces the general one in that rule.
7. **Cases for rule 6 of the sixth round.** A source URL with exactly
   one character after the prefix is accepted. A value that holds a
   space, and one that holds U+007F, is refused, each by both flags. One
   case runs the output filter: the stand-in for the child prints its
   arguments and fails, and the case reads the script's printed output
   and finds no part of the accepted value in it (the password in its
   percent-encoded form, the host, the long tail).
8. **A case for each sentence above**, and for each a case with the
   ordinary form beside it that is not refused: a file with a lone
   carriage return, with U+0085, U+2028, U+2029 and U+00A0, each between
   two steps and each in a comment; a key that starts with a digit with a
   block scalar after it and with an open flow after it, in the `env` of
   a job and of a checkout step; `if` as the name of an environment
   variable and of an input, folded, with a secret on a middle line;
   `secrets.*` in a `run` line, in an `env` value and inside `toJSON`;
   the index form of `github.event` on a checkout `ref` and in a `run`
   line, and the same names in upper case; a checkout with a one-line
   `with`.
9. **The header says what the code does** after this round, as rule 8 of
   the sixth round says.

Not in this round: what the sixth round left out.

## Rules added in the eighth round

The reader takes a line as a line and a value as its text. This round
refuses the forms where a YAML reader sees more than that, and makes three
rules read all of what they judge.

1. **A double-quoted value holds no backslash.** On a line of structure, a
   double-quoted value (of a key or of a list item) that holds `\` is
   `plain-yaml`: a YAML reader decodes an escape and the lint's reader
   does not. A single-quoted value, a plain value and the body of a block
   scalar hold a backslash as text and are read as before.
2. **A value starts on the line of its key and ends there.** `plain-yaml`
   refuses (a) a key with no value on its line whose next line of content
   is deeper and is neither a key line nor a list item: a plain or a
   quoted value on the next line, a block header (`|`, `>`) alone on its
   line; (b) a key with a plain or a quoted value on its line whose next
   line of content is deeper than the key: a continuation line. The same
   holds for a list item. A blank line and a comment line are not content.
   The body of a block scalar whose header stands on the line of its key
   is read as before.
3. **An expression in a run text is read wherever it stands.** GitHub puts
   the value of an expression into the run text before the shell starts.
   So `no-event-in-run`, and every rule that counts a secret, read a
   comment line of a run text and the text after a `#` too. The rules
   that read a command (a tool install, a dump, a secret as an argument)
   read commands as before. The text after a ` #` on a plain one-line
   `run:` value is a YAML comment: it is not part of the run text, and no
   rule reads it.
4. **A context is followed by a name.** This adds to rule 5 of the seventh
   round. Inside an expression and in an `if` written without `${{ }}`,
   outside a quoted string, each of these is `plain-yaml`: a `*` directly
   after a dot (`github.*`, `github.event.*`, `secrets.*`); a `.` or a `[`
   directly after a `)`, which reads a part of a function's result; the
   word `github` with no dot and name after it (`toJSON(github)`). White
   space changes nothing. `secrets.*` is still counted as every secret
   (rule 4 of the seventh round). So a rule that looks for a dotted name
   finds every read of it.
5. **A checkout `ref` under `workflow_run` reads the `github` context
   only.** In a workflow that `workflow_run` starts, a checkout whose
   `ref` holds an expression that reads any other context (`env`,
   `steps`, `needs`, `inputs`, `vars`, `matrix`) is judged as a checkout
   of the triggering run's code (rule 7 of the third round): the lint
   does not follow a value through another place.
6. **`persist-credentials: false` stands directly under the step's
   `with`.** The line counts only as a key of the checkout step's own
   `with` mapping, written plain with the value `false` in lower case.
   Under `env`, or one level deeper, or with `False`, or in quotes
   (`'false'`, `"false"`), or as `persist_credentials`, it does not
   count and `no-persisted-token` reports the step.
7. **More cases.** A composite action with a lone
   carriage return between two steps is `plain-yaml`. `SECRETS.` in
   capitals with the production secret's name, in a dispatch job with no
   `if`, is reported by `default-branch-secrets`. The index form
   `github['event']` in the body of a `run: |` block is `plain-yaml`.
   U+007F in a comment, U+0080 in a comment and a byte order mark at the
   start of a file are each `plain-yaml`. The character finding names the
   line the character stands on (the first line; a middle line).
8. **A case for each sentence above, and the ordinary form beside it that
   is not refused.** Refused or reported: an escape in the name of a
   secret, in the `$` of an expression, in a `run` value, in a checkout
   `ref` and in a `uses` value; a `run` value on the next line, plain and
   quoted; `|` alone on the line after `run:`; a continuation line of a
   `run` value and of an `env` value; an event expression in a comment
   line of a run text and after a `#`; a secret in a comment line of a
   run text in a pull request workflow; `github.event.*` on a checkout
   `ref` and `github.*` in a `run` line; a part of a `fromJSON` result on
   a checkout `ref` and in a `run` line; `toJSON(github)` in an `env`
   value; a checkout `ref` that reads `env` and one that reads a step
   output, each under `workflow_run` with no job `if`;
   `persist-credentials: false` under the step's `env` with no `with`,
   and under `env` beside a `with` that holds another input. Not refused:
   a double-quoted value with no backslash; a single-quoted value with a
   backslash; a backslash in a run block body; a key with a mapping
   below it and one with a list below it; the folded `if` of a job;
   `hashFiles('**/pnpm-lock.yaml')`; `github.event_name`, `github.sha`;
   `'github-actions[bot]'` as a quoted string; `always()` and
   `needs.guard.outputs.have-prod-url` in an `if`; the checkout `ref` of
   `deploy-staging.yml` with its job `if`; a checkout `ref` that reads
   `env` in a workflow that `push` starts.
9. **The header says what the code does** after this round. The
   `job-timeout` line names the job that calls another workflow, which
   needs no limit of its own. The comment at the reader of `on` names the
   pattern that reader uses.

## Rules added in the ninth round

The rules of the eighth round stand. This round makes two of them wider
and simpler, adds four, and adds a case for each condition a rule names.

1. **A line of structure holds no backslash beside a double quote.** A
   line of structure that holds both a `"` and a `\` is `plain-yaml`,
   wherever the two stand on it: in the value of a key, in a list item,
   in an item of a one-line flow value, in a key, in a comment at the end
   of the line. This takes the place of the test of rule 1 of the eighth
   round. A line with a backslash and no double quote, a line with a
   double quote and no backslash, a comment line, and every line of a
   block scalar body are read as before. A plain one-line `run` value
   that holds both is refused too: the command goes into a `run: |` block.
2. **A quoted value closes on its line.** A value of a key or of a list
   item that starts with `"` or with `'` ends with the same quote on that
   line, and only white space and a comment follow it; else `plain-yaml`.
   Inside single quotes a pair `''` is text and does not close the value.
   In a one-line flow value the count of `"` is even and the count of `'`
   is even; else `plain-yaml`. Each count takes every such character of
   the value, so `{ A: "it's" }` is refused.
3. **An input name is lower case.** A key directly under a step's `with`,
   or a name in a one-line `with`, that holds an upper-case letter is
   `plain-yaml`: the runner reads the names of inputs without case, and
   the rules read them in lower case.
4. **A checkout input stands on the line of its key.** Directly under the
   `with` of a checkout step, a block header (`|`, `>`) as the value of a
   key is `plain-yaml`.
5. **A checkout `repository` under `workflow_run`.** In a workflow that
   `workflow_run` starts, a checkout whose `repository` input holds any
   expression (`github.repository` too) is judged as a checkout of the triggering run's code, as
   rule 5 of the eighth round judges a `ref`.
6. **A run text reads three contexts.** In a run text, an expression that
   reads any context other than `github`, `runner` and `secrets` (for
   example `env`, `steps`, `needs`, `inputs`, `vars`, `matrix`, `job`) is
   `no-event-in-run`: the
   value can hold event text, and the lint does not follow a value
   through another place. The step gives the value to the shell in an
   `env` name and the run text reads `"$NAME"`. An `env` value, an `if`
   and an `outputs` value read these contexts as before.
7. **An event name is lower case.** An event name under `on` that holds
   an upper-case letter is `plain-yaml`, in each form the reader takes: a
   key, a list item, an item of a one-line list, a lone value.
8. **A case for each condition of the eighth round.** Refused or
   reported: `.` then white space then `*` after a context name on a
   checkout `ref` under `workflow_run`; `toJSON(GITHUB)` in capitals;
   `github` as the second argument of `format`; `env . SHA` with white
   space on a checkout `ref` under `workflow_run`;
   `persist-credentials: false` under a `with` that stands under the
   step's `env`. Not refused: `github.actor != 'github'` in an `if`;
   `'wip.*'` as a quoted string in `contains`; `GITHUB.sha` in capitals
   on a checkout `ref` under `workflow_run`; a checkout `ref` under
   `workflow_run` whose quoted string holds the word `env` and whose only
   context is `github`.
9. **A case for each condition of this round.** Rule 1: an escape that is
   not `\x`; the pair in a list item, in an item of a one-line `env`, in
   an item of a one-line `with`, in a quoted key, in a comment at the end
   of a line, in a plain one-line `run`; and beside each the ordinary
   form of the rule's last sentences. Rule 2: a double-quoted and a
   single-quoted value left open, with the next line at the key's column
   and with the next line deeper, on a `run`, on an input of a checkout
   and on a list item; text after the closing quote; a one-line flow
   value with one `"`; and the ordinary forms (a closed value with a
   comment after it, a single-quoted value with a pair inside). Rule 3:
   `Ref` and `Token` under `with`, and in a one-line `with`; an `env`
   name in capitals is not refused. Rule 4: `ref: >-` and `ref: |` on a
   checkout, with a `github` context and with an `env` context on the
   body line; a block scalar input on a step that is not a checkout is
   not refused. Rule 5: `repository` with an `env` expression and with a
   `github` expression; a `repository` with no expression, and the same
   expression in a workflow that `push` starts, are not reported.
   Rule 6: each of the six contexts in a block run text, one in a
   one-line `run`, one in a composite action, one in capitals and one
   with white space before the dot; `github.sha`, `runner.temp` and the
   three contexts in an `env` value are not reported. Rule 7:
   `PULL_REQUEST` and `Push`.
10. **The header says what the code does** after this round: the
    sentences on a double-quoted value, on where a value ends and on
    `no-persisted-token` hold for every form above.
11. **A context counts with or without a name after it.** In an
    expression of a run text, outside a quoted string, a word that does
    not stand directly after a dot is one of three things: a function
    name (a `(` follows it), a literal (`true`, `false`, `null`, a
    number), or a context. Rule 6 counts every such context. So
    `toJSON(env)`, `toJSON(inputs)`, `toJSON(steps)` and
    `contains(toJSON(needs), 1)` in a run text are `no-event-in-run`,
    and `toJSON(runner)` is not. Anywhere in an expression, and in an
    `if` written without `${{ }}`, the word `secrets` with no dot and
    name after it is `plain-yaml`, as the word `github` is (rule 4 of
    the eighth round). Cases: each of the four forms above is reported;
    `toJSON(runner)` in a run text is not reported; `toJSON(secrets)`
    in an `env` value is `plain-yaml`; `secrets.NAME` reads as before.
    Two more cases for rules 1 and 2: a plain one-line `run` that holds
    a `\` before its first `"` is `plain-yaml`; a one-line flow value
    that holds one `"` inside a plain item and closes on its line
    (`{ A: b"c }`) is `plain-yaml`.
12. **An expression holds no back slash outside a quoted string.**
    Anywhere in an expression, and in an `if` written without `${{ }}`,
    a `\` outside a quoted string is `plain-yaml`: the expression
    language has no such character there. A `\` inside a quoted string
    of an expression is text and is read as before. Cases, each
    `plain-yaml`: `${{ \env.T }}` in the body of a `run: |` block, in a
    single-quoted one-line `run` and in a plain one-line `run`;
    `ref: ${{ \env.SHA }}` on a checkout under `workflow_run`; a `\`
    before a function name; a `\` in an `if` written without
    `${{ }}`. Not reported: a `\` inside a quoted string of an
    expression in a block body; a `\` in a block body outside every
    expression. One more case for rule 11: white space around the dot
    of `github . sha` and `runner . temp` in a run text gives no
    finding.

## Out of scope

- Any GitHub repository setting, any secret, any Railway setting.
- What the nightly refresh does to the staging copy's rows.
- A CI test run on a database (its own lane, after the owner picks the
  database).
- The lint reads what this repository's own authors write, in the forms
  above. It is not the control that decides who may change a workflow or
  the lint itself: branch protection and the environment rules on GitHub
  are (`docs/waves/uat-env.md`).
- A command that the shell builds from parts inside a `run` text.

## Done

- `lint:workflows` and its self-test pass; `lint:script-guards`, its
  self-test and `--db-only` pass.
- `pnpm check` is green with the two new members.
- `CLAUDE.md` (the gate table and the lint table) and
  `docs/waves/uat-env.md` (the lines about the dump artifact) say what the
  files now do. The orchestrator writes those two edits at the merge.
