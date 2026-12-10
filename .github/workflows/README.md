# GitHub Actions Workflows

**Lambda builds can be switched off; every other deploy always runs.** *(On since 2026-11-14 for the Next.js arc, by Andrew's decision, and off again when the arc ends; `gh variable get LAMBDA_BUILDS_ENABLED` reads the current state.)* The jobs that build the Lambda fleet's image, prove it on a pull request, and point the functions at it run only while the repository variable `LAMBDA_BUILDS_ENABLED` is `true` (GitHub compares it in any case); otherwise `deploy-lambda-image.yml`'s `push`, `lambda-image.yml`'s `matrix` and all of `deploy-lambdas.yml` report as skipped. Off, the functions keep running the image they were last pointed at, and the infrastructure apply still runs on every merge: a function it creates starts from that same image, which `deploy-infra.yml` reads from the API function instead of waiting for this commit's. A change under `lambdas/` therefore reaches nothing in AWS until the switch is back on. `lambdas/test_lambda_builds_switch.py` holds the switch to exactly those jobs.

**Turning Lambda builds back on** is an order, not a variable. Set `LAMBDA_BUILDS_ENABLED` to `true`, then dispatch Deploy Lambda image on `main` (an empty tag builds the tip) and, once it is green, Deploy Lambdas, so the fleet runs the tip's code before the next merge builds and points on its own.

Every workflow in this directory, and what it is for. A count would rot — the row is the
record, so a workflow without one is a workflow nobody has described:

| File | Trigger | Purpose |
|---|---|---|
| `ci.yml` | PR → `main` | Web app: `tsc -b` and the build with `--analyze`, the bundle checks (`check:bundle`) and the check that no page hydrates the application graph (`check:pages`) (lint, format and the unit/component tests are DISABLED here and run in the local pre-push gate — `docs/process/ci-and-deploy-traps.md`). Those steps are **scoped**: a pull request touching none of `apps/portal/**`, `packages/**`, the root manifests, `.nvmrc`, this workflow, or the out-of-tree files the suite reads through `?raw` and `import.meta.glob` (the feature-flag document, `infra/main.tf`, two `lambdas/` modules, and every IAM policy template — scores of files reached by one glob) skips them. Leaving an out-of-tree read off that list is not a smaller saving but a silent one — the coupled file changes, the set-equality guard that would have caught it never runs, and the job is green. The scoping is per-STEP, not a workflow-level `paths:` filter, so the job always runs and always reports — a required check by that name can never sit pending. An unreachable base runs everything. Lambdas: the doc, contract, feature-flag and app-managed-path validators and the PR-queue corpora only (`ruff`, `mypy` and `pytest` are DISABLED here and run in the local pre-push gate); separate `lambdas` job, never scoped |
| `deploy-config.yml` | Push to `main` (paths: `config/**`, its own file, the flag validator, the configuration map and the resolver); manual dispatch | Validate the feature-flag document, then publish it to the user-space bucket — whose name it resolves from Terraform state through the same map |
| `deploy-infra.yml` | PR → `main` (paths: `infra/**`, its own file, and the scripts, fixtures and accept-list its steps read, each named in its `paths:` filter); push to `main` (same); manual dispatch (optional `skip_refresh` recovery input) | `tofu fmt -check` + `tofu plan` on PRs (posts plan as PR comment); `tofu apply` on merge |
| `security.yml` | PR → `main`; weekly (Mon 06:17 UTC); manual dispatch | Security scanning: Semgrep SAST, `npm audit` (runtime + full), `pip-audit`, gitleaks, Checkov, OWASP ZAP baseline. Semgrep, `pip-audit`, gitleaks and Checkov **block**; `npm audit` and ZAP report — see the `GATE_*` block in the workflow and `docs/security-baseline.md` (SPEC-138). Semgrep, gitleaks and Checkov run only through `.github/scripts/*-scan.sh`, which refuse configuration the scanner discovers |
| `deploy-lambdas.yml` | Push to `main` (paths: `lambdas/**`, `infra/modules/**`, the root `infra/*.tf` and `infra/planes/**` — a control plane's verbs are named by its root call — its own file, the probe table, `deploy-fleet.sh`, `point-lambda.sh`, `check-image-tag.sh`, `probe-cold-start.sh`); manual dispatch (optional `image_tag` **rollback** input) | Point **every** function at the fleet's container image, reconcile what was pointed by name, then invoke a sample and prove the deployed artefact starts |
| `spa-image.yml` | PR → `main` (paths: `apps/portal/**`, `packages/**`, the root manifests, `.nvmrc`, `.dockerignore`, the matrix script, both image workflows) | Builds the SPA image and runs the behaviour matrix — every response header, status and cache class, against a container started the way ECS starts it. **Before merge**, because a gate that runs after cannot block anything |
| `lambda-image.yml` | PR → `main` (paths: `lambdas/**`, `infra/modules/**`, the root `infra/*.tf` and `infra/planes/**`, the matrix script and its sweep, both image workflows) | Builds the Lambda fleet's container image and runs its behaviour matrix — every function's handler module imported inside the built image, through the real runtime bootstrap. **Before merge**, for the reason `spa-image.yml` gives |
| `deploy-lambda-image.yml` | Push to `main` (**no path filter**, like the SPA's but for a different reason — deliberately unfiltered because two downstream workflows name `github.sha` as this image's tag and fire on wider trigger sets, so a filter reds `main`); manual dispatch (`image_tag` reports an existing tag rather than rebuilding it) | Builds the Lambda fleet's image, proves it with the same matrix, and pushes it to ECR tagged by commit sha. **It points nothing**, and that is a split rather than an unfinished job: all 86 functions run this image, and `deploy-lambdas.yml` is what points them at it. The two fire on the same commit, so a deploy step here would race the pointing there |
| `backfill-ever-active.yml` | Manual dispatch only | One-shot backfill of the durable `everActive` field (SPEC-205) |
| `report-name-collisions.yml` | Manual dispatch only | One-shot, read-only report of names a user and a shared space share, slots no roster backs and inherited databases (SPEC-248). Fails on a collision or a failed read |
| `migrate-system-settings.yml` | Manual dispatch only, refused from any ref but `main` | One-shot move of `athenaresults/`, `archive/` and `shared_tables/` under a real `system_settings/` prefix (SPEC-220). Six modes; `copy` and `finish` are separated by the live checks, and **`finish` is the point of no return for the objects**. Runs a script from the checkout rather than invoking a Lambda, so it is the one workflow that installs `boto3`. The module itself refuses `copy`/`resolve`/`finish` until the FR-001 write switch has merged |
| `deploy-spa-image.yml` | Push to `main` (**no path filter** — it runs every time and decides what to DO by diffing this commit against the one the service is RUNNING, so the running image is the last commit that changed an input to it, not `main`'s tip); manual dispatch, which never skips (`image_tag` re-points at an existing image without rebuilding) | Build → matrix → push to ECR tagged by commit sha → register a task-definition revision → point the service → wait → **assert it settled on this run's revision and image**. `update-service` returns before anything runs, so waiting is what makes a bad image able to fail a deploy |

A path-filtered workflow's filters must name its own file and every file its `run:` blocks name; `lambdas/test_config_workflows.py` derives those and fails on an omission. A file only a script reaches — a module it imports, a table it reads — is kept in the filter by hand. `lambdas/test_config_workflows.py` also holds the two image deploys to the opposite, no filter on their push at all: a filter listing exactly the right files passes the omission check, and does its damage later, on `main`.

All deploy workflows authenticate to AWS via GitHub OIDC — no long-lived credentials are stored.

---

## First-Time Setup

### Prerequisites

1. SPEC-003 IaC has been applied (`tofu apply` completed successfully against a real AWS account).
2. The bootstrap state bucket and DynamoDB lock table exist (see `infra/bootstrap/README.md`).

### Step 1 — Capture IaC outputs

**Only the secrets below are captured by hand now.** The deploy workflows read every derived
*variable* straight from Terraform state: `deploy-config.yml` inits the backend and runs one
`tofu output -json`, mapping output names to configuration keys through
[`.github/config-outputs.json`](../config-outputs.json). Copying a derived value into a settings
page is no longer a setup step, and doing it anyway creates a second copy that nothing reconciles.

From `infra/` after a successful `tofu apply`:

```bash
tofu output github_actions_role_arn      # → AWS_DEPLOY_ROLE_ARN
tofu output spa_origin                   # → VITE_APP_URL (see the note below)
```

### Step 2 — Populate GitHub Actions Secrets

Go to **Settings → Secrets and variables → Actions → Secrets**.

| Secret | Value source |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | `tofu output github_actions_role_arn` |
| `TF_VAR_state_bucket` | Name of your bootstrap S3 state bucket |
| `TF_VAR_state_lock_table` | Name of your bootstrap DynamoDB lock table |

### Step 3 — Populate GitHub Actions Variables

Go to **Settings → Secrets and variables → Actions → Variables**.

> **Every variable here is an INPUT — something Terraform is *given*, not something it computes.**
> That is the whole test for whether a value belongs on this page. A derived value (a bucket name,
> a queue URL, the API's origin, the Cognito identifiers) is read from state by the deploy, so a
> variable holding one is a second copy that goes stale silently. An input cannot be read that way,
> because it cannot be read from the thing it configures.
>
> An unset variable interpolates to the **empty string**, which satisfies a required Terraform
> variable *and* overrides its default — so the guard is a `validation` block or an explicit
> `|| 'default'` in the workflow, never the absence of a default.

| Variable | Why it is an input | Notes |
|---|---|---|
| `AWS_REGION` | Names where the state lives, so it is needed to assume the role and read state **before** any output can be resolved | Must match the region of all provisioned resources |
| `VITE_APP_URL` | **No longer a Terraform input.** `variable "app_url"` is deleted and the three module blocks that consumed it take `local.spa_origin`, which Terraform builds from the subdomain and the parent domain | Its one remaining consumer is `security.yml`'s ZAP target. A stale value there does **not** fail the job — it scans a dead host and reports a clean baseline, the worst shape a security check can take. Set it to `tofu output spa_origin` |
| `VITE_MAX_UPLOAD_BYTES` | A policy number, not a resource attribute | Feeds `TF_VAR_max_upload_bytes`, which the container serves as `/config.json`'s `maxUploadBytes`. The `VITE_` prefix is historical: a production bundle reads no `VITE_` name |
| `TF_VAR_github_repo` | Scopes the OIDC trust policy | `owner/repo-name`; must match exactly |
| `TF_VAR_parent_domain`, `TF_VAR_spa_subdomain`, `TF_VAR_api_subdomain`, `TF_VAR_route53_zone_id` | The names and the zone you chose | Terraform builds the origins from them |
| `TF_VAR_spa_desired_count`, `TF_VAR_spa_image_tag` | Deployment knobs | Both carry `validation` blocks and a `|| 'default'` in the workflow |
| `LAMBDA_BUILDS_ENABLED` | The switch for the Lambda fleet's image build, its pull-request matrix and the pointing of every function at it. Off, the functions keep the image they run and a new function starts from it | `true`, in any case, turns them on; anything else, unset included, leaves those jobs skipped, manual dispatch too. Unset while feature work was paused for the move to the client environment; `true` since 2026-11-14 for the Next.js arc, until it ends |
| `STACK_ENABLED` | The whole stack's switch: whether the AWS stack exists at all. Off, every workflow that reaches AWS skips its AWS jobs, so no merge rebuilds what a teardown removed | Exactly `false` turns it off; unset or anything else means on. Set it to `false` BEFORE dispatching Deploy Infrastructure with `action: teardown`, which refuses otherwise. `infra/info/stack-switch.md` is the procedure, both ways |
| `TF_VAR_web_tier_enabled` | Whether the web tier exists, and so whether the portal is served at all: it is the only front door — a cost decision, not a resource attribute | Exactly `true` or `false`; unset means `true`. Read by `deploy-infra.yml`, `deploy-spa-image.yml` (skipped while `false`) and `security.yml` (its ZAP baseline skips with a warning while `false`). `infra/info/web-tier.md` is the procedure |
| `TF_VAR_verification_principal_arns` | Principals you nominate | **Unset by design.** Empty (the default) means the verification role is not created; every reference supplies `|| '[]'` |

That table is the whole set of `vars.*` any workflow reads — `lambdas/test_config_workflows.py`
fails when a workflow reads one it has no row for — and the row marked **unset by design** is
deliberately absent, with an explicit `||` fallback at every reference. It carries no count, because
the last one went stale when a workflow added names: derive the read set with
`grep -rhoE 'vars\.[A-Za-z0-9_]+' .github/workflows/*.yml | cut -d. -f2 | tr a-z A-Z | sort -u`
(uppercased, as GitHub stores them) and what is set with `gh variable list`. **A variable with no
reason in the middle column should not exist.**

**Every other `TF_VAR_*` variable must stay unset, because no workflow hands that variable to
Terraform.** Some of those inputs reach Terraform from somewhere else — `max_upload_bytes` from
`VITE_MAX_UPLOAD_BYTES`, `lambda_image_tag` from the commit — and the rest do not reach it at all.
The second kind includes `TF_VAR_project_name` and `TF_VAR_environment`, which resource names are
built from, and every name override `infra/variables.tf` declares with an empty default, such as
`TF_VAR_user_space_bucket_name` or `TF_VAR_workgroup_name`. `deploy-infra.yml` passes none of them
to the plan or the apply, so Terraform always builds from the defaults: `dat`, `prod`, and no
override. The workflows that address those resources write the same defaults out instead of
reading a variable, because reading one is what would have pointed them at resources Terraform
never built. Setting one fails the next **Deploy Infrastructure** plan or apply:
`.github/scripts/tf_var_guard.py` runs inside both and refuses any `TF_VAR_*` variable that run
does not hand to Terraform unchanged, under a name the module declares. **Renaming a deployment is
not a matter of setting these.** It would mean wiring them into both runs and renaming every
resource they touch — and even then not every name would move, because `infra/main.tf` builds
several of them, the user-space bucket and the Athena workgroup among them, with a literal `-prod-`
rather than `var.environment`.

**Retired names are still set and are waiting to be deleted. This is an outstanding action, not a
completed one** — they are what `gh variable list` shows beyond the read set. Six were retired by
the move to Terraform state: `API_BASE_URL`, the three `VITE_COGNITO_*` values, and the two
`VITE_S3_*` bucket names. Ten more had already stopped being read as the browser moved behind the
API: the eight queue URLs when the control-plane enqueues moved, `VITE_ATHENA_WORKGROUP` when the
catalog did, and `VITE_COGNITO_IDENTITY_POOL_ID` when the Identity Pool was retired. `VITE_ENVIRONMENT` lost its last reader with `deploy-app.yml`: a
production bundle reads no `VITE_` name (`npm run check:bundle`), and the feature-flag block is
chosen by `/config.json`'s `environment`, which the container renders from Terraform's
`var.environment`. Only the test runner still reads the name, as a `vi.stubEnv` stub; `next dev`
reads `/config.json` as production does. The list and the ordering are in
[`docs/testing/owed.md`](../../docs/testing/owed.md) — **delete them only after a green post-merge
`Deploy SPA image` and `Publish Config`**, because until then they are what a revert falls back to.
`Deploy App` is gone, so `Publish Config` is the only workflow still resolving configuration from
Terraform state — which is what makes re-pointing `.github/config-outputs.json` part of this
retirement, not a follow-up. The queue URLs are wired straight from each module's output onto the
API function by Terraform, with no repository variable and no build env in between.

### Step 4 — Trigger the first app deploy

Push a commit to `main` (or merge a PR). `deploy-spa-image.yml` builds the SPA image, proves it
against the container matrix, pushes it to ECR under the commit sha, and **points the service at
the new revision** — Terraform ignores `task_definition`, so a pipeline that only registers a
revision leaves the old task running.

The app loads at `spa_origin` once the rolling deployment finishes. There is no invalidation step
and no sync: the image IS the file set, so there is no reconciliation and no orphan class.

### Step 5 — Test the infra workflow

Open a PR that changes a file under `infra/`. The `deploy-infra.yml` `plan` job will run `tofu fmt -check -recursive` (fails the job if any `.tf` file is unformatted — run `tofu fmt -recursive` in `infra/` to fix), then `tofu plan`, posting the plan output as a comment on the PR. Merge the PR to trigger `plan` → `apply` automatically.

> To enforce this as a merge gate, mark the `deploy-infra.yml` `plan` job a **required status check** under **Settings → Branches → Branch protection rules** for `main`.

---

## Variable Derivation

Several workflow values are derived rather than stored as separate GitHub variables:

- `TF_VAR_aws_region` is set to `${{ vars.AWS_REGION }}` in the plan/apply steps — no separate variable needed. It no longer reaches `/config.json`: since SPEC-262 the browser calls no AWS service directly.
- The two bucket names reach `/config.json` through the **container
  entrypoint**, from the ECS task definition that root's `local.spa_runtime_config` renders. There is
  nothing to populate. `.github/scripts/resolve-config.sh` still reads the same Terraform outputs for
  `Publish Config`, and still refuses an absent or empty one by name.
- `VITE_IAM_ROLE_ARN` and `VITE_COGNITO_IDENTITY_POOL_ID` have both been **removed**. The first went when the Identity Pool took over credential issuance; the second went with the pool itself, once the browser stopped making AWS calls. The app handles neither a role ARN nor a pool id.
- `TF_VAR_state_bucket` and `TF_VAR_state_lock_table` are stored as **secrets** (not variables) because they are used both as OpenTofu input variables (scoping IAM permissions in `iam.tf`) and as backend configuration passed to `tofu init`.

### `deploy-lambdas.yml` (SPEC-012)

Terraform owns the Lambda *infrastructure* (function, execution role, log group, Cognito trigger); this workflow owns **which image each function runs**. On a push to `main` touching `lambdas/**` — or a manual dispatch, which additionally takes an `image_tag` to roll back — it calls `aws lambda update-function-code --image-uri` on every function. The function declares `ignore_changes = [image_uri]`, so a later `tofu apply` never reverts a CI deploy, and equally never moves the fleet forward: this workflow is the only thing that does.

- **Prerequisite:** the IaC must be applied first, and this commit's image must be in the registry — `deploy-lambda-image.yml` builds it on the same push, and both this workflow and `deploy-infra.yml`'s apply wait for the tag. While `LAMBDA_BUILDS_ENABLED` is off neither image workflow runs, and the apply uses the tag the fleet already runs.
- **Reuses** the existing `AWS_DEPLOY_ROLE_ARN` secret and `AWS_REGION` variable — no new required config.
- **Resource names are derived**, not stored: `{project}-{env}-{name}` for the function and `{project}-{env}-lambda` for the registry. `project`/`env` are `infra/variables.tf`'s defaults, `dat` and `prod`, written into the workflow — not repository variables, for the reason Step 3 gives.
- **Adding a lambda** needs Lambda builds on: while `LAMBDA_BUILDS_ENABLED` is off, the plan refuses a created function, because it would start from an image without its handler. To add one, create `lambdas/<name>/<module>.py`, add a `docker-lambda` module call under the owning Terraform module, and that is the whole registration — CI derives the fleet from those module calls, and no list under `.github/` names functions any more. A new **module** also needs a `function_names` output and a line in the root's `lambda_deployed_names`; a new **plane** additionally needs an invoke grant and a row in `.github/lambda-probes.json` — see [`lambdas/info/deployment.md`](../../lambdas/info/deployment.md).
- **The layer machinery is gone, in the repository and in AWS.** There is no layer table, no layer build script and no attach loop; what lands on `/opt/python` is decided by `lambdas/docker/assemble.py` reading the `lambdas/*-common/` directories, so there is no list a module can be missing from. The 923 published versions across ten layers were destroyed in CI, and the deploy role's layer grants came off in the apply after — that order being forced, since a grant removed first strands the versions with no identity able to reach them. `lambdas/test_no_layer_references.py` fails on a layer ARN, a layer IAM action, a layer API call, a `*_layer_name` declaration or a project-and-environment-qualified layer name reappearing in a workflow, a script or a `.tf` file — not on a bare suffix, which is also a source-directory name.
- **EVERY function is deployed, every run.** Narrowing to a diff was right while each function carried its own zip and its own layer ARNs; with one image for the whole fleet, "which functions changed" has no answer, and a function left un-pointed runs an older image and reports a stale build stamp while working perfectly. The `pointed` job reconciles by NAME rather than by count, because the names say which functions are running last week's image.
- **The deployed artefact is proved to start.** After pointing, a `probe` job invokes one function per plane and each standalone and fails on an `errorType` under `Runtime.`, on `Status: error` in the log, or on no anchored `^REPORT RequestId` line. That combination took three designs — the reasoning is in `lambdas/info/deployment.md`, and it matters because two simpler rules each passed a real init failure. Its population is derived from the deploy role's own invoke grants (`lambdas/test_cold_start_probe.py`), not hand-maintained.
- **Why one job running eight at a time:** a function deployed alone takes ~25s, nearly all of it waiting on Lambda's waiters, and GitHub bills every job's wall clock rounded up to a minute. One job per function paid that rounding per function; six shard jobs walking the fleet in sequence then billed ~45 minutes a run and were over half this repo's Actions spend. `.github/scripts/deploy-fleet.sh` points the fleet eight at a time in one job, gives every function its attempt however many fail, and records each function as it lands for the `pointed` job. The job's 20-minute timeout is the cost bound: idle functions each failing a five-minute waiter once held all six shards to their 30-minute timeout, and the same failure now costs one 20-minute job. A healthy run's deploy job measured 11.5 minutes and the whole workflow billed 16 minutes, against ~45 for the shards: slower per function (~57s at eight wide, against ~25s alone), but billed once. An early stop after N failures was tried and removed, because no rule for which failures count told a fleet-wide failure from a local one reliably. `lambdas/test_deploy_fleet.py` runs it over the real fleet and holds every function to exactly one attempt.
