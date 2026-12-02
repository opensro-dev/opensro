# ===========================================================================
#
# named_variables.py - the SRO_* variables checked-in code can read
#
# The Python twin of scripts/lib/namedVariables.mjs, for the variant stamp.
# A variable no checked-in file spells cannot change what a build produces,
# so a cache key hashes only the named ones; each new operator-machine
# variable otherwise started a cold key (#5038). Outside a git checkout
# there is no list, and callers keep every SRO_* variable.
#
# ===========================================================================
import functools
import subprocess
from pathlib import Path

NAME_PATTERN = "SRO_[A-Z0-9_]+"
GREP_ARGS = ("git", "grep", "-h", "-o", "-w", "-I", "-E", "--untracked", NAME_PATTERN, "--", ":!*.md")
# git grep exits 1 when nothing matches: an empty list, not a failure.
GREP_NO_MATCH = 1


# ================
# named_variables
#
# The SRO_* names spelled in the checkout at repo_root, or None when it
# is not a git checkout. One grep per process and root.
# ================
@functools.cache
def named_variables(repo_root: Path):
	try:
		run = subprocess.run(GREP_ARGS, cwd=repo_root, capture_output=True, text=True, encoding="utf-8")
	except OSError:
		return None
	if run.returncode == GREP_NO_MATCH:
		return frozenset()
	if run.returncode != 0:
		return None
	return frozenset(line for line in run.stdout.splitlines() if line)


# ================
# is_named_variable
# ================
def is_named_variable(repo_root: Path, name: str) -> bool:
	names = named_variables(Path(repo_root))
	return names is None or name in names
