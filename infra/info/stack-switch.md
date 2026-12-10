# The stack's switch

The whole AWS stack can be torn down and built again from this repository, because the application
may sit unused for long stretches. `gh variable get STACK_ENABLED` says which state it is in:
`false` means torn down, and anything else, unset included, means it exists. This is a bigger
lever than [the web tier's switch](web-tier.md), which removes only the front door and keeps every
user, file and table.

## What goes, and what stays

| A teardown removes | It keeps |
|---|---|
| every bucket and everything in it, every object version included | the deploy role, its grants and the GitHub OIDC provider (`module.base`, IAM only, free) |
| the Cognito user pool, every account in it, both app clients and the hosted domain | the state bucket and its lock table, which were never in state ([bootstrap](../bootstrap/README.md)) |
| every Glue database the portal created, by the `portal-managed` Lake Formation tag | the Route 53 zone, which is a variable rather than a resource, and the domain |
| every Lambda, queue, pipe, state machine, schedule and log group the stack declares | Lake Formation's settings, reset to the deploy role as the only admin |
| the API, its domain and DNS records, both certificates | |
| both image registries and every image in them; both session tables and the KMS keys (deletion scheduled) | |

**Nothing it removes can be recovered.** A rebuild starts empty: no users, no files, no tables.

A teardown leaves some things it cannot delete and that cost nothing: inactive `dat-prod-spa` task
definition revisions, the KMS keys in their thirty-day pending-deletion window, and the
`/aws/ecs/containerinsights/dat-prod-spa/performance` log group if the web tier ever ran, and the
stack's Lake Formation grants. Those leave state rather than being revoked, because Lake Formation
refuses the revoke of a grant recorded as it was read back; they name only roles the teardown
deletes, so they grant nothing to anything that survives. They are left live on purpose, and a
rebuild recreates the roles under the same names, so a grant narrowed in code before a rebuild
would be widened again by the old one: revoke the old ones first (`aws lakeformation
list-permissions`, then revoke each exactly as listed) if a rebuild narrows any.

**A tagged Glue database is deleted only if the stack provably made it**: a shared space's database
carries a marker naming itself, and a user's cannot be older than the user pool. Any other tagged
database is kept and named in the job summary, because post-confirmation tags whatever database has
a new user's name.

## Tearing down

1. Take the PR queue lock: the variable flip must not race a merge's apply.
2. Switch it off so no merge rebuilds anything. `LAMBDA_BUILDS_ENABLED` goes off too:

   ```bash
   gh variable set STACK_ENABLED --body false
   gh variable set LAMBDA_BUILDS_ENABLED --body false
   ```

3. Dispatch the teardown. It refuses unless the variable is already `false` and the confirmation
   is exact:

   ```bash
   gh workflow run deploy-infra.yml --ref main -f action=teardown -f confirm='destroy dat-prod'
   ```

4. Watch it to green (`gh run watch <id> --exit-status`), then release the lock. Its last step
   fails if state holds anything but `module.base`.

**A failed teardown is dispatched again.** Every step reads what is left: the protections are
lifted only on resources still in state, the database sweep finds what still carries the tag, and
the destroy skips addresses already gone. Its first tofu step applies `module.base`, so a grant the
destroy turns out to need lands by editing the policy template, merging, and dispatching again —
no other apply runs while the stack is off.

How the job works, and why each step is where it is, is in the comments on the `teardown` job in
`.github/workflows/deploy-infra.yml`. The two traps it exists for: a destroy uses the values last
*applied*, so `destroy_protection = "false"` is applied before the destroy; and destroying Lake
Formation's settings would strip the deploy role's admin status before the shared-space location
grants are revoked, so the settings leave state first.

## Turning it back on

**This sequence has never been run end to end.** Expect to debug it the first time, and do the
whole of it under the PR queue lock, because a merge's apply landing between steps 2 and 4 waits
ten minutes for a Lambda image that does not exist yet and turns `main` red.

1. Check the names a teardown freed are still free. Five bucket names (`dat-prod-user-space`,
   `dat-prod-shared-space`, `dat-prod-athena-admin`, `dat-prod-archive`,
   `dat-prod-archive-audit`) and the Cognito domain prefix `dat-prod-portal` carry no account
   suffix, so anyone could have claimed them since. For each bucket, `aws s3api head-bucket
   --bucket <name>` must answer 404: a 403 means someone else owns it, and the rebuild must not go
   ahead until the name changes, because the deploy role still grants `s3:*` on those exact ARNs.
2. Switch it on:

   ```bash
   gh variable set STACK_ENABLED --body true
   gh variable set LAMBDA_BUILDS_ENABLED --body true
   ```

3. Create the two image registries, since nothing can push an image before they exist:

   ```bash
   gh workflow run deploy-infra.yml --ref main -f action=registries
   ```

4. Dispatch Deploy Lambda image on `main` with an empty tag, which builds the tip.
5. Dispatch Deploy Infrastructure on `main` (`action` defaults to `apply`). It waits for the tip's
   Lambda image and builds everything else. The analytics module's README warns that a
   from-scratch apply may need a second run for the Lake Formation admins; dispatch it again if
   the first leaves any of them out.
6. Dispatch Deploy Lambdas and Publish Config on `main`: the first points every function at the
   tip's image, the second writes the feature-flag document into the new user-space bucket. The
   one-shot migrations (Migrate system_settings, the ever-active backfill) have nothing to move in
   an empty stack and are not run.
7. If the portal itself is wanted, turn the web tier on per [web-tier.md](web-tier.md). Its Deploy
   SPA image dispatch rebuilds the SPA image, since `TF_VAR_spa_image_tag` names one deleted with
   its registry.

What changes on a rebuild: the user pool's ID and both client IDs, so a local dev setup that holds
the dev client ID, the dev session table or `/dat-prod/portal/dev-session-env` needs refreshing.
Every user signs up again.
