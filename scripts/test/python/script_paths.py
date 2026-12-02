"""
===========================================================================

script_paths.py - the one owner of the Python test tree's import path

Every test module here imports the scripts it tests as the scripts tree
does (#5038): a root module by name (cap110_monsters), a subfolder one by
package (from build import generate_loot_catalog). Both resolve from
scripts/, which `unittest discover -s scripts/test/python` does not put on
sys.path: it adds only this folder.

Each module used to insert its own folder. #3410: six modules inserted
none and imported only because a sibling, run earlier in the full
discovery, had done it for them; run alone they failed at import. Now
every test module starts with `import script_paths` and this file is the
one place. It also clears the published character pin
for the test process (see below).

===========================================================================
"""

import os
import sys
from pathlib import Path

# The published identity pin (published_ids.published): a fixture names
# its own, so the real one never reserves ids in a test tree.
os.environ["SRO_PUBLISHED_IDENTITIES"] = ""

SCRIPTS = Path(__file__).resolve().parents[2]
if str(SCRIPTS) not in sys.path:
	sys.path.insert(0, str(SCRIPTS))
