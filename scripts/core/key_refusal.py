"""
===========================================================================

key_refusal.py - the one refusal every key builder calls

A cache key must say what was read, never where it was read from or what
release happened to read it. Each key builder used to decide that alone,
and each drifted to a stand-in at least once: an absolute or checkout
path (#5492, #5456), a whole shared table so one new settings row reran
six lanes (#5499), a whole commit, a whole module closure (#5569).

Every builder now composes its parts through refuse_key_part: a part
that is an absolute path, a commit id, or the digest of a whole shared
table (build-settings.json, the published-ids pin) is refused with the
builder's name, so the next stand-in fails where it is written instead
of silently cold-keying every cache it reaches. refuse_shared_table is
the same refusal for a part still spelled as a file. The JavaScript twin
is scripts/build/shared/keyRefusal.mjs; keep the two in step.

===========================================================================
"""
from __future__ import annotations

import hashlib
import re
from pathlib import Path

from core.sro_paths import SCRIPTS_DATA

# [name shown in the refusal, file] for each shared table a key must
# never digest whole (their owners key them by answers and pins).
SHARED_TABLES = (
	("build-settings.json", SCRIPTS_DATA / "build-settings.json"),
	("published-identities.json", SCRIPTS_DATA / "published-identities.json"),
)
# The separators a composed part joins its tokens with (journal, rows).
TOKEN_SEPARATOR = re.compile(r"[\0\n|]")
# A token that opens as an absolute path: a drive, a UNC share, a root.
ABSOLUTE_PATH = re.compile(r"^([A-Za-z]:[\\/]|\\\\|/)")
# A whole token that is a commit id (git spells sha1 as 40 lower hex;
# 64 hex is a sha256 content digest and stays a lawful key part).
COMMIT_ID = re.compile(r"^[0-9a-f]{40}$")

# The shared tables' whole digests, read once per process.
_TABLE_DIGESTS: list[tuple[str, str]] | None = None


# ================
# shared_table_digests
#
# [(table name, sha256 of its whole bytes)] for each shared table a
# checkout holds; a table that cannot be read keys nothing and is skipped.
# ================
def shared_table_digests() -> list[tuple[str, str]]:
	global _TABLE_DIGESTS
	if _TABLE_DIGESTS is None:
		_TABLE_DIGESTS = [row for name, file in SHARED_TABLES if (row := _digest_row(name, file))]
	return _TABLE_DIGESTS


def _digest_row(name: str, file: Path) -> tuple[str, str] | None:
	try:
		return name, hashlib.sha256(file.read_bytes()).hexdigest()
	except OSError:
		return None


# ================
# refuse
#
# The refusal itself: it names the builder so a build log says whose key
# carried the stand-in and what to key instead.
# ================
def refuse(builder: str, reason: str, token: str) -> None:
	raise ValueError(f"{builder}: key part refused - {reason}: {token!r}")


# ================
# refuse_token
#
# One token of a key part against the three stand-ins.
# ================
def refuse_token(builder: str, token: str) -> None:
	if ABSOLUTE_PATH.match(token):
		refuse(builder, "an absolute path keys where content was read, not what was read", token)
	if COMMIT_ID.match(token):
		refuse(builder, "a commit id keys a whole checkout, not the content read", token)
	for name, digest in shared_table_digests():
		if token == digest:
			refuse(builder, f"the digest of the whole {name}; key its answers", token)


# ================
# refuse_key_part
#
# A key part a builder composed, refused when any token of it is an
# absolute path, a commit id, or a whole shared table's digest. Parts
# are split on the separators the builders join with (NUL, newline, |),
# so a stand-in hiding inside a composed part is refused too. Callers
# pass their raw part (a step's digest, a computed key), never a
# finished key.
# ================
def refuse_key_part(builder: str, part) -> None:
	for token in TOKEN_SEPARATOR.split(str(part)):
		refuse_token(builder, token)


# ================
# refuse_shared_table
#
# The whole-table refusal for a part still spelled as a file: keying a
# shared table whole is refused; its answers are the key.
# ================
def refuse_shared_table(builder: str, file) -> None:
	resolved = Path(file).resolve()
	for name, table in SHARED_TABLES:
		if resolved == table.resolve():
			refuse(builder, f"the whole {name} is no key part; key its answers", str(file))
