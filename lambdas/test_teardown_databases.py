"""Which tagged Glue databases the teardown may delete: only the ones the stack provably made.

Attributes:
  SCRIPT: The script under test.
  POOL_CREATED: The user pool's creation time every case compares against.
"""

import importlib.util
import pathlib

import pytest

SCRIPT = pathlib.Path(__file__).resolve().parent.parent / ".github" / "scripts" / "teardown_databases.py"
POOL_CREATED = "2026-06-11T15:18:16.123000-04:00"


def _decide(tagged: list[str], databases: list[dict]) -> list[tuple[str, str, str]]:
    """The script's verdicts for one catalog.

    Args:
      tagged: The tagged names.
      databases: The catalog listing.

    Returns:
      The verdicts.

    Raises:
      AssertionError: If the script cannot be loaded.
    """
    spec = importlib.util.spec_from_file_location("teardown_databases", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.decide(tagged, databases, POOL_CREATED)


def test_a_database_older_than_the_pool_is_kept_even_with_the_tag() -> None:
    """A sign-up named after another team's database tags it; the teardown must not delete it.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If the adopted database is deleted or a sign-up's database is kept.
    """
    verdicts = _decide(
        ["alice", "payments"],
        [
            {"Name": "alice", "CreateTime": "2026-07-01T10:00:00-04:00"},
            {"Name": "payments", "CreateTime": "2025-01-01T00:00:00+00:00"},
        ],
    )
    assert [(v, n) for v, n, _ in verdicts] == [("delete", "alice"), ("skip", "payments")]


def test_a_shared_space_is_known_by_its_marker_and_an_unlisted_name_stops_the_sweep() -> None:
    """The marker marks a shared space's database whatever its age; an unlisted name is a bad read.

    Args:
      None.

    Returns:
      None.

    Raises:
      AssertionError: If either verdict differs.
    """
    sales = {"Name": "sales", "CreateTime": "2024-01-01T00:00:00+00:00", "Parameters": {"dataquarry.shared-space": "sales"}}
    assert [(v, n) for v, n, _ in _decide(["sales"], [sales])] == [("delete", "sales")]
    with pytest.raises(LookupError, match="ghost carries the tag but is not in the catalog listing"):
        _decide(["sales", "ghost"], [sales])


@pytest.mark.parametrize(
    "created",
    [pytest.param("2026-07-01T10:00:00", id="no-timezone"), pytest.param("yesterday", id="not-a-time")],
)
def test_a_timestamp_it_cannot_compare_stops_the_sweep(created: str) -> None:
    """A comparison against an unreadable or zoneless time would be a guess, so it refuses.

    Args:
      created: The database's creation time.

    Returns:
      None.

    Raises:
      AssertionError: If the script decides anyway.
    """
    with pytest.raises(ValueError):
        _decide(["alice"], [{"Name": "alice", "CreateTime": created}])
