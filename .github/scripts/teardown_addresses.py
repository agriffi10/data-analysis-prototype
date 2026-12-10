#!/usr/bin/env python3
"""Reads `tofu state list` on stdin and answers the one question the teardown step asks of it.

The teardown job in deploy-infra.yml needs four different cuts of the same state listing, and each
was a `grep` pipeline that went wrong in its own way: `grep -q` closing the pipe killed `tofu` and
skipped a step silently, `(^|\\.)data\\.` read `module.data.` as a data source and hid the user-space
bucket from the final check, and a failed listing read as an empty one. Parsing an address properly
once, here, is what the fixture tests in `lambdas/test_teardown_addresses.py` hold.

The listing is passed in rather than read here, so the job captures it with `STATE=$(tofu state
list)`, where a failure stops the step under `bash -e`.

Usage:
    python3 teardown_addresses.py protected|detach|next|left <<< "$STATE"

Attributes:
    PROTECTED_TYPES: The resource types that refuse a destroy unless `destroy_protection` was
        applied off first.
    DETACHED_TYPES: The Lake Formation types that leave state instead of being destroyed. The data
        lake settings would strip the deploy role's admin status before later revokes, and the
        permissions hold what Lake Formation read back rather than what was granted, so their
        revoke is refused ("Revoking Tag permissions on Tags that grantee does not have
        permissions on").
    KEPT_MODULE: The one module the teardown never touches.
"""

import sys
from dataclasses import dataclass

PROTECTED_TYPES = frozenset(
    {"aws_s3_bucket", "aws_ecr_repository", "aws_athena_workgroup", "aws_cognito_user_pool", "aws_dynamodb_table"}
)
DETACHED_TYPES = frozenset({"aws_lakeformation_data_lake_settings", "aws_lakeformation_permissions"})
KEPT_MODULE = "base"


@dataclass(frozen=True)
class Address:
    """One resource address from a state listing, split into what the teardown decides on.

    Attributes:
        text: The address exactly as listed.
        modules: The module names it sits under, outermost first, instance keys removed.
        data: Whether it is a data source.
        type: The resource type.
        top: The address a `-target` destroys it by: `module.<outermost>` or `<type>.<name>`.
    """

    text: str
    modules: tuple[str, ...]
    data: bool
    type: str
    top: str


def _segments(text: str) -> list[str]:
    """Splits an address on the dots that separate its parts, never on one inside a key.

    Args:
        text: The address.

    Returns:
        The parts, each keeping its `[...]` instance key.

    Raises:
        ValueError: If a bracket or a quote is left open.
    """
    parts, current, depth, quoted = [], [], 0, False
    for char in text:
        if quoted:
            if char == '"' and not (current and current[-1] == "\\"):
                quoted = False
        elif char == '"':
            quoted = True
        elif char == "[":
            depth += 1
        elif char == "]":
            depth -= 1
        elif char == "." and depth == 0:
            parts.append("".join(current))
            current = []
            continue
        current.append(char)
    if depth or quoted:
        raise ValueError(f"unbalanced address: {text}")
    parts.append("".join(current))
    return parts


def parse(text: str) -> Address:
    """Parses one line of `tofu state list`.

    Args:
        text: The address.

    Returns:
        The parsed address.

    Raises:
        ValueError: If the address does not have a type and a name after its module path.
    """
    parts = _segments(text)
    modules = []
    while len(parts) >= 2 and parts[0] == "module":
        modules.append(parts[1].split("[", 1)[0])
        parts = parts[2:]
    data = bool(parts) and parts[0] == "data"
    if data:
        parts = parts[1:]
    if len(parts) != 2:
        raise ValueError(f"not a resource address: {text}")
    resource_type, name = parts
    top = f"module.{modules[0]}" if modules else f"{resource_type}.{name.split('[', 1)[0]}"
    return Address(text, tuple(modules), data, resource_type, top)


def answer(mode: str, lines: list[str]) -> list[str]:
    """The addresses one mode asks for, in a stable order.

    Args:
        mode: `protected` (resources whose protection must be lifted), `detach` (Lake Formation
            resources to take out of state), `next` (the one top-level address to destroy next),
            or `left` (every managed resource the teardown should have removed).
        lines: The state listing, one address per line.

    Returns:
        The answer, one address per element; empty when there is nothing.

    Raises:
        ValueError: On an unknown mode or an address that does not parse.
    """
    addresses = [parse(line.strip()) for line in lines if line.strip()]
    managed = [a for a in addresses if not a.data and (not a.modules or a.modules[0] != KEPT_MODULE)]
    if mode == "protected":
        return [a.text for a in managed if a.type in PROTECTED_TYPES]
    if mode == "detach":
        return [a.text for a in managed if a.type in DETACHED_TYPES]
    if mode == "next":
        tops = sorted({a.top for a in managed})
        return tops[:1]
    if mode == "left":
        return [a.text for a in managed]
    raise ValueError(f"unknown mode: {mode}")


def main(argv: list[str]) -> int:
    """Prints the answer for the mode named on the command line.

    Args:
        argv: The command line.

    Returns:
        The exit status: 0 on an answer, 2 on a usage or parse error.

    Raises:
        None.
    """
    if len(argv) != 2:
        print("usage: teardown_addresses.py protected|detach|next|left", file=sys.stderr)
        return 2
    try:
        result = answer(argv[1], sys.stdin.read().splitlines())
    except ValueError as error:
        print(f"teardown_addresses: {error}", file=sys.stderr)
        return 2
    for line in result:
        print(line)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
