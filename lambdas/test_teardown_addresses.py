"""The teardown's reading of `tofu state list`, held to addresses shaped like the live state's.

Each case is an address shape the live state holds — a keyed root resource whose key has dots in
it, a for-each module, a module whose name starts with `base` or `data`, a data source inside a
module — because each of those is a shape a `grep` pattern got wrong before the parsing moved into
.github/scripts/teardown_addresses.py.

Attributes:
  SCRIPT: The script under test.
  STATE: A state listing with one address of every shape that matters.
"""

import importlib.util
import pathlib
import shutil
import subprocess

import pytest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / ".github" / "scripts" / "teardown_addresses.py"
STATE = """\
data.aws_caller_identity.current
aws_acm_certificate.api
aws_route53_record.api_certificate_validation["api.dataquarry.app"]
module.base.aws_iam_role.github_actions_deploy
module.base.aws_iam_openid_connect_provider.github_actions
module.base.data.aws_iam_policy_document.deploy
module.baseline.aws_sqs_queue.queue
module.data.aws_s3_bucket.user_space
module.data.aws_s3_bucket_policy.user_space
module.data_quality.module.plane.aws_sfn_state_machine.this
module.analytics.data.aws_iam_policy_document.lf
module.analytics.aws_athena_workgroup.portal
module.analytics.aws_lakeformation_data_lake_settings.this
module.analytics.aws_lakeformation_lf_tag.portal_managed
module.analytics.aws_lakeformation_permissions.provisioner_tag_associate["arn:aws:iam::1:role/a.b"]
module.planes["file-ops"].aws_sqs_queue.requests
module.session_store.aws_dynamodb_table.sessions
module.dev_session_store.aws_dynamodb_table.sessions
"""


def _load():
    """Imports the script as a module.

    Args:
      None.

    Returns:
      The loaded module.

    Raises:
      AssertionError: If the script cannot be loaded.
    """
    spec = importlib.util.spec_from_file_location("teardown_addresses", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _answer(mode: str, state: str = STATE) -> list[str]:
    """The script's answer for one mode over a listing.

    Args:
      mode: The mode.
      state: The listing.

    Returns:
      The answer.

    Raises:
      None.
    """
    return _load().answer(mode, state.splitlines())


def test_the_protected_resources_are_every_protected_type_outside_the_kept_module() -> None:
    """Both session tables and every protected type are found; the deploy role's module is not read.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If the selection differs.
    """
    assert _answer("protected") == [
        "module.data.aws_s3_bucket.user_space",
        "module.analytics.aws_athena_workgroup.portal",
        "module.session_store.aws_dynamodb_table.sessions",
        "module.dev_session_store.aws_dynamodb_table.sessions",
    ]


def test_detach_takes_the_settings_and_every_grant_and_nothing_else() -> None:
    """The keyed grant's key has dots and a colon in it, and the tag itself is destroyed, not detached.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If the detach list differs.
    """
    assert _answer("detach") == [
        "module.analytics.aws_lakeformation_data_lake_settings.this",
        'module.analytics.aws_lakeformation_permissions.provisioner_tag_associate["arn:aws:iam::1:role/a.b"]',
    ]


def test_the_destroy_never_targets_the_kept_module_and_reduces_keys_to_their_address() -> None:
    """Draining `next` the way the job does visits every top-level address once, never module.base.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If the deploy role's module is targeted, a module named after it is
        missed, or a keyed address is targeted with its key.
    """
    module = _load()
    remaining = STATE.splitlines()
    targets = []
    while next_target := module.answer("next", remaining):
        targets.append(next_target[0])
        remaining = [line for line in remaining if module.parse(line).top != next_target[0]]
    assert targets == [
        "aws_acm_certificate.api",
        "aws_route53_record.api_certificate_validation",
        "module.analytics",
        "module.baseline",
        "module.data",
        "module.data_quality",
        "module.dev_session_store",
        "module.planes",
        "module.session_store",
    ]


def test_left_sees_module_data_and_ignores_only_real_data_sources() -> None:
    """`module.data` is a module, not a data source, so its bucket left behind fails the final check.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If a module.data resource is hidden or a data source is counted.
    """
    left = _answer(
        "left",
        "data.aws_caller_identity.current\nmodule.base.aws_iam_role.r\nmodule.analytics.data.aws_iam_policy_document.lf\n"
        "module.data.aws_s3_bucket.user_space\n",
    )
    assert left == ["module.data.aws_s3_bucket.user_space"]


@pytest.mark.parametrize(
    ("argv", "stdin", "message"),
    [
        pytest.param(["next"], "module.x[\"open\n", "unbalanced address", id="unbalanced-key"),
        pytest.param(["next"], "module.x\n", "not a resource address", id="module-without-resource"),
        pytest.param(["sideways"], "", "unknown mode", id="unknown-mode"),
        pytest.param([], "", "usage", id="no-mode"),
    ],
)
def test_a_listing_it_cannot_read_fails_with_its_reason(argv: list[str], stdin: str, message: str) -> None:
    """A parse failure stops the step under `bash -e`, rather than reading as an empty state.

    Args:
      argv: The arguments after the script.
      stdin: The listing.
      message: Text the refusal must carry.

    Returns:
      None.

    Raises:
      AssertionError: If the script exits zero or refuses for another reason.
    """
    python = shutil.which("python3")
    assert python
    result = subprocess.run(  # noqa: S603
        [python, str(SCRIPT), *argv], input=stdin, capture_output=True, text=True, check=False
    )
    assert result.returncode == 2 and message in result.stderr, result.stderr


def test_an_empty_listing_answers_nothing() -> None:
    """An empty state is a finished teardown, and every mode says so with no output.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If any mode answers something.
    """
    assert [_answer(mode, "") for mode in ("protected", "detach", "next", "left")] == [[], [], [], []]
