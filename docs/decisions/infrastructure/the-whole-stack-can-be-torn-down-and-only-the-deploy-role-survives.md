---
type: Decision
title: "The whole stack can be torn down, and only the deploy role survives it"
description: "**`STACK_ENABLED=false` holds every job that assumes the deploy role off, and Deploy Infrastructure's `teardown` dispatch destroys everything but `module.base`** — data, users and Glue databases included, unrecoverably. **A destroy uses the values last APPLIED**, so `destroy_protection = \"false\"` is applied first, and a bucket, registry, workgroup, user pool or table that does not read it stops the teardown: `lambdas/test_stack_switch.py` holds all five types to it. **Destroying the Lake Formation settings strips the deploy role's admin status mid-destroy**, so they leave state first. The way back has never run end to end."
---

On 2026-12-10 Andrew said he no longer needs the application and wants everything torn down, with
the Terraform kept so he can build it again on demand. With the web tier already off, what was left
cost about $2.50 a month before credits. He chose the full teardown over quiescing the stack (which
would have kept users and data) and over keeping the data buckets outside state (which would have
made a rebuild import them), knowing the rebuild starts empty and has never been exercised.

**What survives, and why.** `module.base` — the deploy role, its grants and the GitHub OIDC
provider — is IAM only and costs nothing, and without it no CI run could build anything again. The
state bucket, its lock table and the Route 53 zone were never in state. Everything else goes.

**Why a repository variable, not a Terraform one.** The danger after a teardown is not Terraform
but the next merge: Deploy Infrastructure applies on every push that touches `infra/**`, and an
apply against empty state builds the whole stack back. So the switch is read by the workflows, the
same convention as `TF_VAR_web_tier_enabled`: unset means on, exactly `false` means off. The
teardown refuses to run unless it is already off.

**Why the teardown lives in Deploy Infrastructure.** It shares the `deploy-infra` concurrency group
with every apply, so nothing applies beside it, and it reuses the environment block every tofu step
must carry, which `lambdas/test_config_workflows.py` holds identical across steps.

**The traps it is built around:**

- **A destroy uses the values last applied.** `force_destroy` set in config but never applied does
  nothing, so the job applies `destroy_protection = "false"` to the protected resources first —
  only those still in state, because a targeted apply on a destroyed address creates it again.
- **OpenTofu 1.8 has no `-exclude`.** The destroy targets every other top-level address, one per
  command: the lock-wait check reads `-target="$address"` and refuses an expanded list it cannot
  see into. `module.base` takes only constructed strings, so no destroy reaches it as a dependent.
- **Lake Formation's settings would go too early.** `module.analytics` depends on
  `module.shared_spaces`, which depends on `module.shared_space_storage`, so the settings are
  destroyed before that module's location grants are revoked, by a role that is then no longer an
  admin, and a re-run finds the settings already gone. They leave state before the destroy, and
  the last step resets the admins to the deploy role alone. Every Lake Formation grant leaves
  state with them: each holds what Lake Formation read back rather than what was granted, and
  the provisioner tag grant's revoke is refused outright (infra/modules/analytics/README.md).
- **Every cut of the state listing is one tested script.** Four `grep` pipelines each failed
  differently in review — a SIGPIPE skipped a step, `module.data` read as a data source, a failed
  listing read as empty — so `.github/scripts/teardown_addresses.py` parses addresses once, and
  `lambdas/test_stack_switch.py` runs the steps themselves against a fake `tofu`.
- **The Glue databases were never Terraform's.** The provisioning Lambdas create one per user and
  per shared space and tag each `portal-managed`; the job finds them by the tag while it still
  exists, grants itself DROP (admin status does not carry it on another role's database) and
  deletes them. **The tag is not proof of ownership**: post-confirmation adopts and tags any
  existing database named like a new user, so `.github/scripts/teardown_databases.py` deletes only
  a database carrying a shared space's marker or younger than the user pool, and names the rest.
- **The role's session is an hour.** The credentials are fetched again just before the destroy.

**Do NOT** set `TF_VAR_destroy_protection` anywhere but the teardown job, or give a new bucket,
registry, workgroup, user pool or table no `destroy_protection` input.

## History

### 2026-12-10

- **Settled:** entered the register.
