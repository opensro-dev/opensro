"""
===========================================================================

content_imports.py - which content imports a game-data tree carries (test support)

The Python twin of the marker rule scripts/lib/expandedBuild.mjs owns
(CONTENT_IMPORTS): a content import is an extracted/.opensro-<name>.json
marker other than .opensro-preparation.json. An importer writes its
marker while its SRO_* switch is on and reaps it when off, so the
markers name exactly what the tree carries.

A test that pins the native tree calls require_native_tree: on a tree
with imports it skips naming them, and fails under
SRO_REQUIRE_GAME_DATA=1 - the Go data tests' rules
(clientdata.RequireNativeGameData, #4992), mirrored for the Python
tests (#5000). Only tests ask this, so the module lives with them, not in
the variant package the build keys its steps by.

===========================================================================
"""
import os
import re
from pathlib import Path

from core.sro_paths import EXTRACTED_ROOT

MARKER = re.compile(r"^\.opensro-(.+)\.json$")
PREPARATION_MARKER = ".opensro-preparation.json"
REQUIRE_ENV = "SRO_REQUIRE_GAME_DATA"


# ================
# content_imports
#
# The content imports an extracted/ root carries, sorted; empty for a
# native tree, or for a root no build has made yet.
# ================
def content_imports(root):
	root = Path(root)
	if not root.is_dir():
		return []
	names = [marker_name(entry) for entry in root.iterdir()]
	return sorted(name for name in names if name)


# ================
# marker_name
#
# The content import one entry of extracted/ marks, or None: the
# preparation marker and anything that is not a marker file mark none.
# ================
def marker_name(entry):
	if not entry.is_file() or entry.name == PREPARATION_MARKER:
		return None
	match = MARKER.match(entry.name)
	return match.group(1) if match else None


# ================
# require_native_tree
#
# Hold a test to a native tree (the extraction sro_paths names, or
# root): pass on one, skip naming the imports on one built with them,
# and fail instead under SRO_REQUIRE_GAME_DATA=1 - the Go rules, so a
# required run reads a red test as the wrong tree, not a broken one.
# ================
def require_native_tree(test, root=None):
	imports = content_imports(EXTRACTED_ROOT if root is None else root)
	if not imports:
		return
	reason = (f"the test needs a native game-data tree, but it was built with the content imports "
		f"{', '.join(imports)}; build one with every SRO_* switch off")
	if os.environ.get(REQUIRE_ENV) == "1":
		test.fail(f"{reason} ({REQUIRE_ENV}=1 requires matching data)")
	test.skipTest(f"{reason} (set {REQUIRE_ENV}=1 to fail instead of skip)")
