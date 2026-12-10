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
  GATE: The condition that keeps a job off while the stack is torn down.
  CREDENTIALS_ACTION: The action every job that reaches AWS uses to assume the deploy role.
  TEARDOWN: The one job that runs while the stack is off, as ``<workflow>:<job>``.
  PROTECTED_TYPES: The resource types whose destroy refuses unless a flag is applied first.
  PROTECTED_BLOCKS: How many resource blocks of those types the tree holds, frozen so a parse that
    loses them fails rather than passing over nothing.
"""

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
    """The teardown finds what to unprotect by type, so its list of types must be this one.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If the lifting step names a different set of types, or names none.
    """
    steps = _documents()["deploy-infra.yml"]["jobs"]["teardown"]["steps"]
    runs = [step["run"] for step in steps if "lift the destroy protections" in step.get("name", "")]
    assert len(runs) == 1, "the protection-lifting step is gone or duplicated"
    listed = re.search(r"\(((?:aws_\w+\|?)+)\)", runs[0])
    assert listed, "the lifting step no longer reads types from state"
    assert set(listed.group(1).split("|")) == PROTECTED_TYPES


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
