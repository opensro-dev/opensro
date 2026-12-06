"""
===========================================================================

test_variant_replay_proof.py - a 30-second synthetic proof that an
unchanged build replays fully (#5570)

The only older proof of "no wasted rebuild" was a full rehearsal: 40+
minutes on a shared PC, about six tries a day, regressions found a day
late. This fixture is the same claim at synthetic scale: three steps, a
few files and one settings table, small enough for CI. Each of the five
cases must pass against the builder as it stands and FAIL against a
deliberately over-keyed builder (the mutation check): one whose every
step key also hashes the whole settings table, the whole tool tree, the
staging's absolute path and the journal's current bytes. A case that
still passes against that builder proves nothing.

The five cases (ops#625 item 3):
  1. an unchanged second build replays every step;
  2. the same build in a second checkout folder replays every step;
  3. an unrelated settings row added replays every step;
  4. an unrelated tool file changed replays every step;
  5. one step's read file changed reruns exactly that step.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import contextlib
import hashlib
import importlib
import io
import json
import os
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from core import build_env
from variant import variant_journal
from variant import variant_steps

# The step names the fixture registers, in build order.
STEP_COPY, STEP_JOIN, STEP_LEAF = "copy", "join", "leaf"
ALL_STEPS = {STEP_COPY, STEP_JOIN, STEP_LEAF}
# The settings row the copy step names in its code (build-settings.json's
# run block; the hearing keys the step on its answer alone).
READ_ROW = "SRO_PETS"
# The settings row no step names: adding it must move nothing.
UNREAD_ROW = "SRO_UNRELATED_PROOF_ROW"
# Source bytes each fixture file starts with; a case rewrites one.
TABLE_BYTES = b"rows\n"
LEAF_BYTES = b"leaf\n"
LEAF_BYTES_CHANGED = b"leaf, changed\n"
TOOL_SOURCE = "export const value = 1;\n"
UNRELATED_SOURCE = "export const other = 1;\n"
UNRELATED_SOURCE_CHANGED = "export const other = 2;\n"

# The step module every fixture checkout carries. Its copy step names
# its tool script, so the script is part of its code key; the unrelated
# script beside it is named by nothing. Written with tabs like the
# modules it stands for.
STEPMOD_SOURCE = (
	"from core import build_env\n\n"
	"CALLS = {}\n"
	"TOOL_SCRIPT = \"tool.mjs\"\n\n\n"
	"def run_copy(source, variant):\n"
	"\tCALLS[\"copy\"] = CALLS.get(\"copy\", 0) + 1\n"
	"\trows = build_env.run_rows()\n"
	"\tout = variant / \"extracted\"\n"
	"\tout.mkdir(parents=True, exist_ok=True)\n"
	"\t(out / \"copied.txt\").write_bytes((source / \"table.txt\").read_bytes())\n"
	"\treturn {\"tool\": TOOL_SCRIPT, \"pets\": rows.get(\"SRO_PETS\", \"\")}\n\n\n"
	"def run_join(variant):\n"
	"\tCALLS[\"join\"] = CALLS.get(\"join\", 0) + 1\n"
	"\tout = variant / \"extracted\"\n"
	"\t(out / \"joined.txt\").write_bytes((out / \"copied.txt\").read_bytes().upper())\n"
	"\treturn {\"done\": True}\n\n\n"
	"def run_leaf(source, variant):\n"
	"\tCALLS[\"leaf\"] = CALLS.get(\"leaf\", 0) + 1\n"
	"\tout = variant / \"extracted\"\n"
	"\tout.mkdir(parents=True, exist_ok=True)\n"
	"\t(out / \"leaf.txt\").write_bytes((source / \"leaf.txt\").read_bytes())\n"
	"\treturn {\"done\": True}\n"
)

# The over-keyed builder's extra key material sources, named by the
# build in flight (over_keyed_key reads them).
OVER_KEY: dict = {}
# The builder's own key function, wrapped by over_keyed_key.
REAL_PARTS_KEY = variant_steps.parts_key


# ================
# over_keyed_key
#
# The deliberately over-keyed builder (the mutation): a step's key is
# its own, then rehashed with the whole settings table, every tool file
# in the checkout, the staging's absolute path and the journal's bytes
# as they stand. Anything a step never read still moves its key, and
# the journal moves every build, so no two builds ever agree.
# ================
def over_keyed_key(name, parts):
	material = hashlib.sha256()
	table = OVER_KEY["table"]
	if table.exists():
		material.update(table.read_bytes())
	scripts = OVER_KEY["scripts"]
	for path in sorted(scripts.rglob("*")):
		if path.is_file():
			material.update(str(path.relative_to(scripts)).encode("utf-8"))
			material.update(path.read_bytes())
	material.update(str(OVER_KEY["variant"].resolve()).encode("utf-8"))
	journal = variant_journal.journal_path(OVER_KEY["variant"])
	if journal.exists():
		material.update(journal.read_bytes())
	return hashlib.sha256((REAL_PARTS_KEY(name, parts) + material.hexdigest()).encode("utf-8")).hexdigest()


# ================
# new_fixture
#
# One synthetic checkout at root: its step module and tool scripts, one
# settings table (the real build-settings document), one source root
# per source-reading step (the narrow roots the real builder registers,
# one input folder per step), and the staging its builds write to.
# ================
def new_fixture(root: Path) -> dict:
	scripts = root / "scripts"
	(scripts / "data").mkdir(parents=True)
	(scripts / "stepmod.py").write_text(STEPMOD_SOURCE, encoding="utf-8")
	(scripts / "tool.mjs").write_text(TOOL_SOURCE, encoding="utf-8")
	(scripts / "unrelated.mjs").write_text(UNRELATED_SOURCE, encoding="utf-8")
	table = scripts / "data" / "build-settings.json"
	document = json.loads(build_env.BUILD_ROWS.read_text(encoding="utf-8"))
	table.write_text(json.dumps(document), encoding="utf-8")
	stage = root / "stage"
	(stage / "table").mkdir(parents=True)
	(stage / "leaf").mkdir(parents=True)
	(stage / "table" / "table.txt").write_bytes(TABLE_BYTES)
	(stage / "leaf" / "leaf.txt").write_bytes(LEAF_BYTES)
	variant = root / "variant"
	(variant / "extracted").mkdir(parents=True)
	return {"root": root, "scripts": scripts, "table": table, "stage": stage, "variant": variant}


# ================
# load_stepmod
#
# The fixture's own step module, taken out of sys.modules first so a
# moved or rewritten checkout loads its own copy and its CALLS counter
# starts at nothing for this build.
# ================
def load_stepmod(fixture: dict):
	sys.modules.pop("stepmod", None)
	sys.path.insert(0, str(fixture["scripts"]))
	try:
		return importlib.import_module("stepmod")
	finally:
		sys.path.remove(str(fixture["scripts"]))


# ================
# run_build
#
# One whole build of the fixture, the way build_variant drives the
# runner. Over-keyed swaps the builder's key function for the mutation.
# Returns the steps that ran (the step module's own counter).
# ================
def run_build(fixture: dict, stepmod, over_keyed=False) -> set:
	OVER_KEY.update(table=fixture["table"], scripts=fixture["scripts"], variant=fixture["variant"])
	table_root = fixture["stage"] / "table"
	leaf_root = fixture["stage"] / "leaf"
	runner = variant_steps.Runner(fixture["variant"], [table_root, leaf_root], repository_root=fixture["root"])
	runner.register(STEP_COPY, stepmod.run_copy, (table_root, fixture["variant"]), roots=(table_root,))
	runner.register(STEP_JOIN, stepmod.run_join, (fixture["variant"],))
	runner.register(STEP_LEAF, stepmod.run_leaf, (leaf_root, fixture["variant"]), roots=(leaf_root,))
	runner.load({"variant": str(fixture["variant"]), "stage": str(fixture["stage"])})
	with contextlib.ExitStack() as stack:
		stack.enter_context(mock.patch.object(build_env, "BUILD_ROWS", fixture["table"]))
		if over_keyed:
			stack.enter_context(mock.patch.object(variant_steps, "parts_key", over_keyed_key))
		stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
		runner.begin()
		for index in range(len(ALL_STEPS)):
			runner.result(index)
		runner.finish()
	return set(stepmod.CALLS)


# ================
# change_nothing
# ================
def change_nothing(fixture: dict):
	pass


# ================
# move_fixture
#
# The whole fixture under a second folder, the old one gone: the same
# commit checked out elsewhere.
# ================
def move_fixture(fixture: dict):
	root = fixture["root"]
	moved = root.with_name(root.name + "-elsewhere")
	os.rename(root, moved)
	for key in ("scripts", "table", "stage", "variant"):
		fixture[key] = moved / fixture[key].relative_to(root)
	fixture["root"] = moved


# ================
# add_settings_row
#
# One row no step names joins the settings table's run block.
# ================
def add_settings_row(fixture: dict):
	document = json.loads(fixture["table"].read_text(encoding="utf-8"))
	document[build_env.RUN_BLOCK] = {**document[build_env.RUN_BLOCK], UNREAD_ROW: "steers nothing"}
	fixture["table"].write_text(json.dumps(document), encoding="utf-8")


# ================
# change_unrelated_tool
#
# A tool file no step names, rewritten.
# ================
def change_unrelated_tool(fixture: dict):
	(fixture["scripts"] / "unrelated.mjs").write_text(UNRELATED_SOURCE_CHANGED, encoding="utf-8")


# ================
# change_leaf_file
#
# The one source file only the leaf step reads, rewritten.
# ================
def change_leaf_file(fixture: dict):
	(fixture["stage"] / "leaf" / "leaf.txt").write_bytes(LEAF_BYTES_CHANGED)


class VariantReplayProof(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		# Resolved, as the relocation tests resolve theirs: a short temp
		# name (RUNNER~1 on CI) must not spell two folders one.
		self.base = Path(self.temp.name).resolve()

	def tearDown(self):
		self.temp.cleanup()
		sys.modules.pop("stepmod", None)

	# ================
	# prove
	#
	# One case, both builders: the mutation lands between two builds of
	# a fresh fixture, and the steps that ran are compared with what the
	# case promises. The real builder must keep the promise; the
	# over-keyed one must break it, or the case proves nothing.
	# ================
	def prove(self, mutate, expected: set):
		outcomes = {}
		for label, over_keyed in (("real", False), ("over-keyed", True)):
			fixture = new_fixture(self.base / label)
			try:
				first = run_build(fixture, load_stepmod(fixture), over_keyed)
				self.assertEqual(first, ALL_STEPS, f"{label} builder: the first build runs every step")
				mutate(fixture)
				outcomes[label] = run_build(fixture, load_stepmod(fixture), over_keyed)
			finally:
				sys.modules.pop("stepmod", None)
		self.assertEqual(outcomes["real"], expected, "the builder as it stands")
		self.assertNotEqual(outcomes["over-keyed"], expected, "the over-keyed builder must break this case")

	def test_an_unchanged_second_build_replays_every_step(self):
		self.prove(change_nothing, set())

	def test_a_second_checkout_folder_replays_every_step(self):
		self.prove(move_fixture, set())

	def test_an_unrelated_settings_row_replays_every_step(self):
		self.prove(add_settings_row, set())

	def test_an_unrelated_tool_file_replays_every_step(self):
		self.prove(change_unrelated_tool, set())

	def test_one_read_file_reruns_exactly_its_step(self):
		self.prove(change_leaf_file, {STEP_LEAF})


if __name__ == "__main__":
	unittest.main()
