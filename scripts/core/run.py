"""
===========================================================================

run.py - runs one scripts/ module as a program

	python scripts/core/run.py <scripts/<package>/<module>.py> [arguments]

The one entry for every Python program under scripts/: it imports the
named module by its package name (vsro.import_vsro_arena_maps) and calls
its main(), with sys.argv as a direct run would have it. The modules carry
no __main__ block of their own, so a module imported by another and run
as a program is loaded once, under one name. The launchers name the
script by its path (pythonRun.mjs pythonScriptArgs puts this runner in
front), so a code key still sees which script a module runs.

The scripts ops runs by path (the release manifest: the variant import,
the variant build, the identity pin) keep their own __main__ block too.
PYTHONPATH must name scripts/ (pythonRun.mjs pythonEnvironment, or the
release manifest's pythonPath).

===========================================================================
"""
import importlib
import sys
from pathlib import Path

from core.sro_paths import SCRIPTS_ROOT

USAGE = "usage: python scripts/core/run.py <scripts/<package>/<module>.py> [arguments]"
EXIT_USAGE = 2


# ================
# module_name
#
# The package name of a script under scripts/: scripts/vsro/x.py -> vsro.x.
# ================
def module_name(script: str) -> str:
	path = Path(script).resolve()
	try:
		relative = path.relative_to(SCRIPTS_ROOT)
	except ValueError:
		raise SystemExit(f"run.py: {script} is not under {SCRIPTS_ROOT}") from None
	if relative.suffix != ".py" or len(relative.parts) < 2:
		raise SystemExit(f"run.py: {script} is not a module in a scripts/ package")
	return ".".join(relative.with_suffix("").parts)


# ================
# main
# ================
def main() -> int:
	if len(sys.argv) < 2:
		print(USAGE, file=sys.stderr)
		return EXIT_USAGE
	script = sys.argv[1]
	module = importlib.import_module(module_name(script))
	entry = getattr(module, "main", None)
	if not callable(entry):
		raise SystemExit(f"run.py: {module.__name__} has no main()")
	sys.argv = [str(Path(script)), *sys.argv[2:]]
	return entry()


if __name__ == "__main__":
	raise SystemExit(main())
