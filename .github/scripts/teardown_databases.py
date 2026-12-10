#!/usr/bin/env python3
"""Decides which `portal-managed` Glue databases the teardown may delete.

The tag alone does not prove the stack created a database: post-confirmation tags whatever database
has the new user's name, and it treats an existing one as its own, so a sign-up named after another
team's database would tag it too. A database counts as the stack's only when the stack demonstrably
made it — a shared space carries a marker naming itself, and a user's database cannot be older than
the user pool whose sign-ups create them. Anything else is skipped and named, never deleted. This is
evidence rather than proof: a database made later by someone else and adopted would pass, and the
marker can be written by anyone who can update a database. In an account whose only Lake Formation
admins are this stack's roles, that is accepted.

Usage:
    teardown_databases.py TAGGED_JSON DATABASES_JSON POOL_CREATED

    TAGGED_JSON is the list of names the tag search returned, DATABASES_JSON the `DatabaseList` of
    `aws glue get-databases`, and POOL_CREATED the user pool's ISO 8601 creation time. Prints one
    line per tagged database, `delete <name>` or `skip <name> <reason>`.

Attributes:
    SHARED_SPACE_MARKER: The database parameter a shared space's database carries, set to its own
        name, by `lambdas/shared-space-create/create_space.py`.
"""

import datetime
import json
import sys

SHARED_SPACE_MARKER = "dataquarry.shared-space"


def _when(value: str) -> datetime.datetime:
    """Parses an AWS CLI timestamp, refusing one without a timezone.

    Args:
        value: The timestamp, ISO 8601.

    Returns:
        The time, timezone-aware.

    Raises:
        ValueError: If the value does not parse or carries no timezone, which would make the
            comparison meaningless.
    """
    parsed = datetime.datetime.fromisoformat(value.strip())
    if parsed.tzinfo is None:
        raise ValueError(f"timestamp without a timezone: {value}")
    return parsed


def decide(tagged: list[str], databases: list[dict], pool_created: str) -> list[tuple[str, str, str]]:
    """Each tagged database's verdict.

    Args:
        tagged: The names carrying the `portal-managed` tag.
        databases: The catalog's databases, as `get-databases` lists them.
        pool_created: When the user pool was created.

    Returns:
        For each tagged name, in order: the verdict (`delete` or `skip`), the name, and the reason.

    Raises:
        ValueError: On a timestamp that does not parse.
        LookupError: If a tagged name is missing from the listing. The listing is then incomplete,
            and the destroy deletes the tag that is the only way to find the database again, so
            this stops the sweep rather than skipping it.
    """
    since = _when(pool_created)
    by_name = {database["Name"]: database for database in databases}
    verdicts = []
    for name in tagged:
        database = by_name.get(name)
        if database is None:
            raise LookupError(f"{name} carries the tag but is not in the catalog listing")
        if (database.get("Parameters") or {}).get(SHARED_SPACE_MARKER) == name:
            verdicts.append(("delete", name, "a shared space's database"))
        elif "CreateTime" not in database:
            verdicts.append(("skip", name, "the catalog gives no creation time"))
        elif _when(database["CreateTime"]) >= since:
            verdicts.append(("delete", name, "created after the user pool"))
        else:
            verdicts.append(("skip", name, "older than the user pool, so not created by a sign-up"))
    return verdicts


def main(argv: list[str]) -> int:
    """Prints the verdicts for the arguments on the command line.

    Args:
        argv: The command line.

    Returns:
        The exit status: 0 with verdicts printed, 2 on a usage or input error, 3 when a tagged
        database is missing from the listing.

    Raises:
        None.
    """
    if len(argv) != 4:
        print("usage: teardown_databases.py TAGGED_JSON DATABASES_JSON POOL_CREATED", file=sys.stderr)
        return 2
    try:
        tagged = json.loads(argv[1])
        databases = json.loads(argv[2])
        if not isinstance(tagged, list) or not isinstance(databases, list):
            raise TypeError("both lists must be JSON arrays")
        verdicts = decide(tagged, databases, argv[3])
    except (ValueError, KeyError, TypeError) as error:
        print(f"teardown_databases: {error}", file=sys.stderr)
        return 2
    except LookupError as error:
        print(f"teardown_databases: {error}", file=sys.stderr)
        return 3
    for verdict, name, reason in verdicts:
        print(f"{verdict} {name} {reason}" if verdict == "skip" else f"{verdict} {name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
