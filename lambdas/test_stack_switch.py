"""The stack switch: while STACK_ENABLED is false nothing reaches AWS but the teardown.

``STACK_ENABLED`` set to exactly ``false`` means the stack is torn down, and every job that assumes
the deploy role must then stay off, or the next merge to ``main`` rebuilds what the teardown
removed. The one job built to run while it is off is the teardown, which instead refuses while it
is on. The teardown can only empty what Terraform lets it destroy, so every resource type that
refuses a destroy while it holds anything carries ``destroy_protection``, and the teardown lifts
it on exactly those types. infra/info/stack-switch.md.

Attributes:
  ROOT: The repository root.
  WORKFLOWS: The directory the jobs are derived from.
  INFRA: The OpenTofu tree the protected resources are read from.
  SCRIPT: The script the teardown selects addresses from state with.
  GATE: The condition that keeps a job off while the stack is torn down.
  CREDENTIALS_ACTION: The action every job that reaches AWS uses to assume the deploy role.
  TEARDOWN: The one job that runs while the stack is off, as ``<workflow>:<job>``.
  PROTECTED_TYPES: The resource types whose destroy refuses unless a flag is applied first.
  PROTECTED_BLOCKS: How many resource blocks of those types the tree holds, frozen so a parse that
    loses them fails rather than passing over nothing.
"""

import importlib.util
import os
import pathlib
import re
import shutil
import subprocess
from typing import Any

import pytest
import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"
INFRA = ROOT / "infra"
SCRIPT = ROOT / ".github" / "scripts" / "teardown_addresses.py"
GATE = "vars.STACK_ENABLED != 'false'"
CREDENTIALS_ACTION = "aws-actions/configure-aws-credentials"
TEARDOWN = "deploy-infra.yml:teardown"
PROTECTED_TYPES = frozenset(
    {"aws_s3_bucket", "aws_ecr_repository", "aws_athena_workgroup", "aws_cognito_user_pool", "aws_dynamodb_table"}
)
PROTECTED_BLOCKS = 11


def _top_level(condition: str, operator: str) -> list[str]:
    """Splits an expression on an operator wherever it sits outside every parenthesis and quote.

    Args:
      condition: A job's ``if`` expression, without ``${{ }}``.
      operator: ``&&`` or ``||``.

    Returns:
      The parts, stripped, in order; one part when the operator never appears at the top level.

    Raises:
      None.
    """
    parts, depth, start, quoted, index = [], 0, 0, False, 0
    while index < len(condition):
        char = condition[index]
        if char == "'":
            quoted = not quoted
        elif not quoted and char in "()":
            depth += 1 if char == "(" else -1
        elif not quoted and depth == 0 and condition.startswith(operator, index):
            parts.append(condition[start:index].strip())
            start = index + len(operator)
            index += len(operator)
            continue
        index += 1
    parts.append(condition[start:].strip())
    return parts


def _gated(condition: str) -> bool:
    """Whether a job condition is false whenever the stack is switched off.

    The switch has to be a conjunct of the whole expression: with a ``||`` at the top level the
    other side can run the job alone.

    Args:
      condition: A job's ``if`` expression, without ``${{ }}``.

    Returns:
      True when the switch is one of the expression's top-level conjuncts.

    Raises:
      None.
    """
    condition = condition.strip()
    if len(_top_level(condition, "||")) > 1:
        return False
    return GATE in _top_level(condition, "&&")


def _documents() -> dict[str, dict[Any, Any]]:
    """Every workflow, parsed.

    Args:
      None.

    Returns:
      Each workflow's file name mapped to its document.

    Raises:
      None.
    """
    return {path.name: yaml.safe_load(path.read_text(encoding="utf-8")) for path in sorted(WORKFLOWS.glob("*.yml"))}


def _assumes_role(job: dict[Any, Any]) -> bool:
    """Whether a job assumes an AWS role in any of its steps.

    Args:
      job: The job, as YAML loads it.

    Returns:
      True when a step uses the credentials action.

    Raises:
      None.
    """
    return any(str(step.get("uses", "")).startswith(CREDENTIALS_ACTION) for step in job.get("steps") or [])


def _runnable_while_off(document: dict[Any, Any]) -> set[str]:
    """The jobs in one workflow that can still run while the stack is switched off.

    A job without the switch runs if it needs nothing, if its condition overrides the default skip
    propagation with a status function, or if any job it needs can itself run.

    Args:
      document: The parsed workflow.

    Returns:
      The names of the jobs the switch does not hold off.

    Raises:
      None.
    """
    jobs = document.get("jobs") or {}
    runnable: dict[str, bool] = {}

    def can_run(name: str) -> bool:
        if name not in runnable:
            job = jobs[name]
            condition = str(job.get("if", ""))
            if _gated(condition):
                runnable[name] = False
            else:
                needs = job.get("needs") or []
                needs = [needs] if isinstance(needs, str) else needs
                overrides = any(fn in condition.lower() for fn in ("always()", "failure()", "cancelled()"))
                runnable[name] = not needs or overrides or any(can_run(need) for need in needs)
        return runnable[name]

    return {name for name in jobs if can_run(name)}


@pytest.mark.parametrize(
    ("condition", "gated"),
    [
        pytest.param(GATE, True, id="alone"),
        pytest.param(f"always() && {GATE} && vars.LAMBDA_BUILDS_ENABLED == 'true'", True, id="middle-conjunct"),
        pytest.param(f"(github.event_name == 'push' || inputs.action == 'apply') && {GATE}", True, id="or-in-parens"),
        pytest.param(f"github.event_name == 'push' || {GATE}", False, id="top-level-or"),
        pytest.param(f"a && (b || {GATE})", False, id="inside-a-disjunct"),
        pytest.param("vars.STACK_ENABLED == 'false'", False, id="inverted"),
        pytest.param(f"x == '{GATE}'", False, id="inside-a-literal"),
        pytest.param("", False, id="no-condition"),
    ],
)
def test_the_gate_reader_counts_only_a_top_level_conjunct(condition: str, gated: bool) -> None:
    """The reader the next test depends on accepts the switch only where it binds the whole job.

    Args:
      condition: A job condition.
      gated: Whether the switch being off makes it false.

    Returns:
      None.

    Raises:
      AssertionError: If the reader misjudges the condition.
    """
    assert _gated(condition) is gated


def test_no_job_reaches_aws_while_the_stack_is_switched_off() -> None:
    """Every job that assumes the deploy role is held off by the switch, except the teardown.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If any other job that assumes a role can run while STACK_ENABLED is false,
        or if the sweep found too few such jobs to be reading the workflows at all.
    """
    reaching, loose = set(), []
    for name, document in _documents().items():
        runnable = _runnable_while_off(document)
        for job_name, job in (document.get("jobs") or {}).items():
            if not _assumes_role(job):
                continue
            reaching.add(f"{name}:{job_name}")
            if job_name in runnable and f"{name}:{job_name}" != TEARDOWN:
                loose.append(f"{name}:{job_name}")
    assert TEARDOWN in reaching and "deploy-infra.yml:apply" in reaching, f"the sweep lost known jobs: {sorted(reaching)}"
    assert loose == [], f"jobs that reach AWS while the stack is off: {loose}"


def _teardown_refusal() -> dict[Any, Any]:
    """The teardown job's first step, which must refuse before anything else runs.

    Args:
      None.

    Returns:
      The step, as YAML loads it.

    Raises:
      AssertionError: If the first step is not a shell step or a credentials step comes first.
    """
    steps = _documents()["deploy-infra.yml"]["jobs"]["teardown"]["steps"]
    assert "run" in steps[0], "the teardown's first step is not the refusal"
    return steps[0]


@pytest.mark.parametrize(
    ("stack_enabled", "confirm", "reason"),
    [
        pytest.param("false", "destroy dat-prod", None, id="off-and-confirmed"),
        pytest.param("", "destroy dat-prod", "Stack still on", id="switch-unset"),
        pytest.param("true", "destroy dat-prod", "Stack still on", id="switch-on"),
        pytest.param("False", "destroy dat-prod", "Stack still on", id="switch-not-exact"),
        pytest.param("false", "", "Not confirmed", id="unconfirmed"),
        pytest.param("false", "destroy dat-prod ", "Not confirmed", id="confirmation-not-exact"),
    ],
)
def test_the_teardown_refuses_unless_switched_off_and_confirmed(
    stack_enabled: str, confirm: str, reason: str | None
) -> None:
    """The teardown's first step runs on and refuses with its reason, never on a bare exit code.

    Args:
      stack_enabled: The repository variable's value.
      confirm: The dispatch's confirm input.
      reason: The refusal's title, or None when the teardown may go ahead.

    Returns:
      None.

    Raises:
      AssertionError: If the step goes ahead when it should refuse, refuses when it should not, or
        refuses for the other reason.
    """
    step = _teardown_refusal()
    assert step["env"] == {"STACK_ENABLED": "${{ vars.STACK_ENABLED }}", "CONFIRM": "${{ inputs.confirm }}"}
    bash = shutil.which("bash")
    assert bash, "bash is not on PATH"
    result = subprocess.run(  # noqa: S603
        [bash, "-e", "-c", step["run"]],
        env={**os.environ, "STACK_ENABLED": stack_enabled, "CONFIRM": confirm},
        capture_output=True,
        text=True,
        check=False,
    )
    if reason is None:
        assert result.returncode == 0, result.stdout
    else:
        assert result.returncode != 0 and f"title={reason}::" in result.stdout, result.stdout


def _resource_bodies() -> list[tuple[str, str, str]]:
    """Every resource block of a protected type under infra/, with its body.

    Args:
      None.

    Returns:
      For each block: its file relative to infra/, its address as ``type.name``, and its body.

    Raises:
      None.
    """
    blocks = []
    pattern = re.compile(r'^resource\s+"(\w+)"\s+"(\w+)"\s*\{', re.MULTILINE)
    for path in sorted(INFRA.rglob("*.tf")):
        if ".terraform" in path.parts:
            continue
        text = path.read_text(encoding="utf-8")
        for match in pattern.finditer(text):
            if match.group(1) not in PROTECTED_TYPES:
                continue
            depth, index = 1, match.end()
            while depth:
                depth += {"{": 1, "}": -1}.get(text[index], 0)
                index += 1
            blocks.append((str(path.relative_to(INFRA)), f"{match.group(1)}.{match.group(2)}", text[match.end() : index]))
    return blocks


def test_every_resource_that_refuses_a_destroy_carries_the_protection_switch() -> None:
    """A bucket, registry, workgroup, user pool or table without the switch stops the teardown.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If any such block does not read ``var.destroy_protection``, or the tree no
        longer holds the frozen number of them.
    """
    blocks = _resource_bodies()
    assert len(blocks) == PROTECTED_BLOCKS, (
        f"found {len(blocks)} protected blocks, not {PROTECTED_BLOCKS}: give a new one the switch, then move the count"
    )
    unprotected = [f"{file}: {address}" for file, address, body in blocks if "var.destroy_protection" not in body]
    assert unprotected == [], f"resources a teardown cannot destroy: {unprotected}"


def test_the_teardown_lifts_the_protection_on_exactly_the_protected_types() -> None:
    """The teardown finds what to unprotect by type, so the script's types must be these.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If the script that selects the resources names a different set of types.
    """
    spec = importlib.util.spec_from_file_location("teardown_addresses", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert module.PROTECTED_TYPES == PROTECTED_TYPES


def test_only_the_teardown_lifts_the_destroy_protection() -> None:
    """Lifting the protection on an ordinary apply would let any later destroy empty every bucket.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If any workflow other than the teardown job sets the variable, or the
        teardown does not set it to exactly false.
    """
    setters = []
    for name, document in _documents().items():
        for job_name, job in (document.get("jobs") or {}).items():
            scopes = [job.get("env") or {}] + [step.get("env") or {} for step in job.get("steps") or []]
            if any("TF_VAR_destroy_protection" in scope for scope in scopes):
                setters.append(f"{name}:{job_name}")
        if "TF_VAR_destroy_protection" in (document.get("env") or {}):
            setters.append(f"{name}:<workflow>")
    assert setters == [TEARDOWN], setters
    assert _documents()["deploy-infra.yml"]["jobs"]["teardown"]["env"]["TF_VAR_destroy_protection"] == "false"


EXPECTED_LIFT = {
    "aws_s3_bucket": r"force_destroy\s*=\s*!var\.destroy_protection\s*$",
    "aws_athena_workgroup": r"force_destroy\s*=\s*!var\.destroy_protection\s*$",
    "aws_ecr_repository": r"force_delete\s*=\s*!var\.destroy_protection\s*$",
    "aws_cognito_user_pool": r'deletion_protection\s*=\s*var\.destroy_protection\s*\?\s*"ACTIVE"\s*:\s*"INACTIVE"\s*$',
    "aws_dynamodb_table": r"deletion_protection_enabled\s*=\s*var\.destroy_protection\s*$",
}


def test_each_protection_points_the_right_way() -> None:
    """Protection on means refusing a destroy; a reversed expression would empty production on apply.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If any block's expression is not the one for its type, the root reads the
        variable any way but `== "true"`, or a module call holding a protected resource does not
        pass the root's value.
    """
    wrong = [
        f"{file}: {address}"
        for file, address, body in _resource_bodies()
        if not re.search(EXPECTED_LIFT[address.split(".")[0]], body, re.MULTILINE)
    ]
    assert wrong == [], f"protections not written as expected: {wrong}"
    root = (INFRA / "main.tf").read_text(encoding="utf-8")
    assert re.search(r'^\s*destroy_protection\s*=\s*var\.destroy_protection\s*==\s*"true"\s*$', root, re.MULTILINE)
    owning = {pathlib.Path(file).parts[1] for file, _, _ in _resource_bodies()}
    calls = re.finditer(
        r'^module\s+"(\w+)"\s*\{\n\s*source\s*=\s*"\./modules/([\w-]+)"\n(.*?)^\}',
        "".join(path.read_text(encoding="utf-8") for path in sorted(INFRA.glob("*.tf"))),
        re.MULTILINE | re.DOTALL,
    )
    unwired = [
        name
        for name, source, body in (call.groups() for call in calls)
        if source in owning and not re.search(r"^\s*destroy_protection\s*=\s*local\.destroy_protection\s*$", body, re.MULTILINE)
    ]
    assert len(owning) == 10, f"the module sweep found {sorted(owning)}"
    assert unwired == [], f"module calls that never lift their protection: {unwired}"


FAKE_TOFU = r"""#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
case "$1" in
  output)
    echo pool-1
    ;;
  state)
    if [ "$2" = list ]; then
      [ -z "${FAKE_FAIL_LIST:-}" ] || exit 1
      cat "$FAKE_STATE"
    else
      address="${@: -1}"
      grep -vxF -- "$address" "$FAKE_STATE" > "$FAKE_STATE.new" || true
      mv "$FAKE_STATE.new" "$FAKE_STATE"
    fi
    ;;
  apply)
    if [ "$2" = -refresh-only ] && [ -n "${FAKE_FAIL_REFRESH:-}" ]; then exit 1; fi
    ;;
  destroy)
    [ -z "${FAKE_STUCK:-}" ] || exit 0
    for word in "$@"; do
      case "$word" in -target=*) target="${word#-target=}" ;; esac
    done
    python3 "$FAKE_DROP" "$target"
    ;;
esac
"""

FAKE_AWS = r"""#!/usr/bin/env bash
echo "aws $*" >> "$FAKE_LOG"
case "$1 $2" in
  "lakeformation get-lf-tag") exit 0 ;;
  "lakeformation search-databases-by-lf-tags") echo '["alice", "payments", "sales"]' ;;
  "glue get-databases")
    if [ -n "${FAKE_CATALOG:-}" ]; then echo "$FAKE_CATALOG"; exit 0; fi
    echo '[{"Name": "alice", "CreateTime": "2026-07-01T10:00:00-04:00"},
           {"Name": "payments", "CreateTime": "2025-01-01T00:00:00+00:00"},
           {"Name": "sales", "CreateTime": "2026-08-01T00:00:00+00:00", "Parameters": {"dataquarry.shared-space": "sales"}}]' ;;
  "cognito-idp describe-user-pool") echo "2026-06-11T15:18:16.123000-04:00" ;;
esac
"""

FAKE_DROP = """import importlib.util, os, sys
spec = importlib.util.spec_from_file_location("t", os.environ["TEARDOWN_SCRIPT"])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
path = os.environ["FAKE_STATE"]
lines = open(path).read().splitlines()
kept = [line for line in lines if module.parse(line).top != sys.argv[1]]
open(path, "w").write("".join(line + "\\n" for line in kept))
"""

HARNESS_STATE = """\
data.aws_caller_identity.current
aws_acm_certificate.api
aws_route53_record.api_certificate_validation["api.dataquarry.app"]
module.base.aws_iam_role.github_actions_deploy
module.base.data.aws_iam_policy_document.deploy
module.data.aws_s3_bucket.user_space
module.analytics.aws_athena_workgroup.portal
module.analytics.aws_lakeformation_data_lake_settings.this
module.analytics.aws_lakeformation_permissions.provisioner_tag_associate["arn:aws:iam::1:role/a"]
module.planes["file-ops"].aws_sqs_queue.requests
"""


def _step(name: str) -> dict[Any, Any]:
    """One teardown step, found by the start of its name.

    Args:
      name: The start of the step's name.

    Returns:
      The step, as YAML loads it.

    Raises:
      AssertionError: If no step or more than one starts with the name.
    """
    steps = [s for s in _documents()["deploy-infra.yml"]["jobs"]["teardown"]["steps"] if s.get("name", "").startswith(name)]
    assert len(steps) == 1, f"{len(steps)} teardown steps start with {name!r}"
    return steps[0]


def _run_step(tmp_path: pathlib.Path, name: str, state: str, **fake: str) -> tuple[subprocess.CompletedProcess, str, str]:
    """Runs one teardown step's script under `bash -e` with a fake `tofu` over a state listing.

    Args:
      tmp_path: A scratch directory.
      name: The start of the step's name.
      state: The listing the fake `tofu` starts from.
      **fake: Switches for the fake, such as FAKE_FAIL_LIST or FAKE_STUCK.

    Returns:
      The finished process, the listing afterwards, and every `tofu` invocation, one per line.

    Raises:
      AssertionError: If bash is not on PATH.
    """
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    (bin_dir / "tofu").write_text(FAKE_TOFU)
    (bin_dir / "tofu").chmod(0o755)
    (bin_dir / "aws").write_text(FAKE_AWS)
    (bin_dir / "aws").chmod(0o755)
    (tmp_path / "drop.py").write_text(FAKE_DROP)
    state_file, log = tmp_path / "state", tmp_path / "log"
    state_file.write_text(state)
    log.write_text("")
    bash = shutil.which("bash")
    assert bash, "bash is not on PATH"
    step = _step(name)
    result = subprocess.run(  # noqa: S603
        [bash, "-e", "-c", step["run"]],
        cwd=ROOT / step.get("working-directory", "."),
        env={
            **os.environ,
            "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}",
            "REPO_VARS": "{}",
            "TF_VAR_github_repo": "owner/repo",
            "FAKE_STATE": str(state_file),
            "FAKE_LOG": str(log),
            "FAKE_DROP": str(tmp_path / "drop.py"),
            "TEARDOWN_SCRIPT": str(SCRIPT),
            "GITHUB_STEP_SUMMARY": str(tmp_path / "summary"),
            "ROLE_ARN": "arn:aws:iam::1:role/deploy",
            **fake,
        },
        capture_output=True,
        text=True,
        check=False,
        timeout=60,
    )
    return result, state_file.read_text(), log.read_text()


def test_the_steps_drain_everything_but_the_deploy_role(tmp_path: pathlib.Path) -> None:
    """Detach, destroy and the final check, run in order, leave the deploy role and data sources.

    Args:
      tmp_path: A scratch directory.

    Returns:
      None.

    Raises:
      AssertionError: If a step fails, the deploy role's module is ever targeted, the Lake
        Formation resources are not taken out of state, or anything else is left.
    """
    detached, state, log = _run_step(tmp_path, "Take the Lake Formation", HARNESS_STATE)
    assert detached.returncode == 0, detached.stderr
    assert "aws_lakeformation" not in state and log.count("state rm") == 2
    destroyed, state, log = _run_step(tmp_path, "Destroy everything", state)
    assert destroyed.returncode == 0, destroyed.stdout + destroyed.stderr
    assert "-target=module.base" not in log and log.count("destroy ") == 5
    assert state.splitlines() == [
        "data.aws_caller_identity.current",
        "module.base.aws_iam_role.github_actions_deploy",
        "module.base.data.aws_iam_policy_document.deploy",
    ]
    proved, _, _ = _run_step(tmp_path, "Prove only the deploy role", state)
    assert proved.returncode == 0 and "title=Torn down::" in proved.stdout, proved.stdout + proved.stderr


@pytest.mark.parametrize(
    "name",
    ["Apply the deploy role", "Take the Lake Formation", "Destroy everything", "Prove only the deploy role"],
)
def test_a_failed_state_listing_fails_every_step_that_reads_it(tmp_path: pathlib.Path, name: str) -> None:
    """A listing that fails must stop the step, never read as an empty, finished state.

    Args:
      tmp_path: A scratch directory.
      name: The start of the step's name.

    Returns:
      None.

    Raises:
      AssertionError: If the step exits zero or reports an empty state.
    """
    result, _, log = _run_step(tmp_path, name, HARNESS_STATE, FAKE_FAIL_LIST="1")
    assert result.returncode != 0, result.stdout
    assert log.splitlines()[-1] == "state list", f"the step failed somewhere else: {log}"
    assert not any(t in result.stdout for t in ("title=Nothing", "title=Torn down")), result.stdout


def test_a_target_that_survives_its_destroy_stops_the_loop(tmp_path: pathlib.Path) -> None:
    """A destroy that leaves its target would otherwise loop until the job's timeout.

    Args:
      tmp_path: A scratch directory.

    Returns:
      None.

    Raises:
      AssertionError: If the step does not fail with its reason after one destroy.
    """
    result, _, log = _run_step(tmp_path, "Destroy everything", HARNESS_STATE, FAKE_STUCK="1")
    assert result.returncode != 0 and "title=Destroy left a target::" in result.stdout, result.stdout
    assert log.count("destroy ") == 1


def test_the_final_check_sees_a_bucket_left_in_module_data(tmp_path: pathlib.Path) -> None:
    """`module.data` holds the user-space bucket, and a check that reads it as a data source passes it.

    Args:
      tmp_path: A scratch directory.

    Returns:
      None.

    Raises:
      AssertionError: If the check passes with the bucket still in state.
    """
    result, _, _ = _run_step(
        tmp_path, "Prove only the deploy role", "module.base.aws_iam_role.r\nmodule.data.aws_s3_bucket.user_space\n"
    )
    assert result.returncode != 0 and "title=Resources remain::" in result.stdout, result.stdout
    assert "module.data.aws_s3_bucket.user_space" in result.stdout


def test_everything_the_destroy_depends_on_runs_before_it() -> None:
    """The protections, the database sweep and the detach must precede the destroy, and fresh credentials it.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If a step is out of order.
    """
    names = [s.get("name", "") for s in _documents()["deploy-infra.yml"]["jobs"]["teardown"]["steps"]]
    destroy = next(i for i, n in enumerate(names) if n.startswith("Destroy everything"))
    for before in ("Apply the deploy role", "Delete the portal's Glue", "Take the Lake Formation"):
        assert next(i for i, n in enumerate(names) if n.startswith(before)) < destroy, before
    assert names[destroy - 1].startswith("Refresh AWS credentials")


def test_the_sweep_deletes_only_the_databases_the_stack_made(tmp_path: pathlib.Path) -> None:
    """A tagged database older than the user pool is kept and named; the summary precedes any delete.

    Args:
      tmp_path: A scratch directory.

    Returns:
      None.

    Raises:
      AssertionError: If an adopted database is deleted, a stack database is kept, or the job
        summary is missing the verdicts.
    """
    result, _, log = _run_step(tmp_path, "Delete the portal's Glue", "")
    assert result.returncode == 0, result.stdout + result.stderr
    deleted = [line.split()[-1] for line in log.splitlines() if line.startswith("aws glue delete-database")]
    assert deleted == ["alice", "sales"]
    assert "title=Database kept::payments:" in result.stdout
    assert "skip payments" in (tmp_path / "summary").read_text()


def test_a_tagged_database_missing_from_the_listing_stops_the_sweep(tmp_path: pathlib.Path) -> None:
    """An incomplete listing would orphan databases the destroy can no longer find, so it is red.

    Args:
      tmp_path: A scratch directory.

    Returns:
      None.

    Raises:
      AssertionError: If the step goes green or deletes anything.
    """
    result, _, log = _run_step(
        tmp_path, "Delete the portal's Glue", "", FAKE_CATALOG='[{"Name": "alice", "CreateTime": "2026-07-01T10:00:00+00:00"}]'
    )
    assert result.returncode != 0 and "payments carries the tag but is not in the catalog listing" in result.stderr
    assert "delete-database" not in log and "grant-permissions" not in log


def test_every_destroy_is_preceded_by_a_refresh_of_its_target(tmp_path: pathlib.Path) -> None:
    """A rerun after a partial destroy must drop what is already gone before deleting the rest.

    Args:
      tmp_path: A scratch directory.

    Returns:
      None.

    Raises:
      AssertionError: If any destroy is not immediately preceded by a refresh-only apply of the
        same target.
    """
    result, _, log = _run_step(tmp_path, "Destroy everything", HARNESS_STATE)
    assert result.returncode == 0, result.stdout + result.stderr
    lines = [line for line in log.splitlines() if line.startswith(("apply", "destroy"))]
    destroys = [i for i, line in enumerate(lines) if line.startswith("destroy")]
    assert destroys
    for i in destroys:
        target = lines[i].split("-target=")[-1]
        assert i > 0 and lines[i - 1].startswith("apply -refresh-only") and lines[i - 1].endswith(f"-target={target}")


def test_a_refresh_that_fails_warns_and_the_destroy_still_runs(tmp_path: pathlib.Path) -> None:
    """A half-destroyed config can fail a refresh-only plan that the destroy would not, so it warns.

    Args:
      tmp_path: A scratch directory.

    Returns:
      None.

    Raises:
      AssertionError: If a failed refresh stops the drain or goes unreported.
    """
    result, _, log = _run_step(tmp_path, "Destroy everything", HARNESS_STATE, FAKE_FAIL_REFRESH="1")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "title=Refresh skipped::" in result.stdout
    assert sum(line.startswith("destroy") for line in log.splitlines()) == 5
