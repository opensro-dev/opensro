"""
===========================================================================

test_variant_loose_bindings.py - a step answers for the code it kept, not its neighbours'

#5412's sink moved one import and two constants in build_env.py that no
step reads, and the next staging reran all 55 variant steps (2026-12-04):
a module's skeleton keyed every step that imported it, and the recorder
logged its own plumbing (build_env.start_hearing, build_env.answering)
as code every step ran. These cases hold the three answers on synthetic
modules, in milliseconds:

- a loose binding (a constant, an import, the docstring) keys a step only
  when code the step kept names it, through any file of its closure and
  through other loose bindings, to a fixpoint;
- what the recorders run inside a step is never the step's code, and a
  call the step itself makes to the same function still is;
- a step that reruns and leaves the effect it had is named and counted.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import ast
import contextlib
import importlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

from core import build_env
from test_variant_steps import forget_modules, run_build
from variant import variant_code
from variant import variant_recorder
from variant import variant_steps

# A step module: run() writes what shared.used() and shared.TITLE give.
STEP_MODULE = (
	"import shared\n\nCALLS = {'n': 0}\n\n\n"
	"def run(variant):\n"
	"\tCALLS['n'] += 1\n"
	"\tout = variant / 'extracted'\n"
	"\tout.mkdir(parents=True, exist_ok=True)\n"
	"\t(out / 'step.txt').write_text(f'{shared.used()} {shared.TITLE}')\n"
	"\treturn {'n': 1}\n"
)
# The shared module's defaults (shared_module).
SHARED_DEFAULTS = {"doc": "Shared helpers.", "imports": "", "limit": "1", "spare": "1", "base": "1",
	"title": "'a'", "body": "LIMIT + DERIVED"}
# A file the recorded step opens (the audit hook's plumbing runs on it).
OPENED_NAME = "opened.txt"


# ================
# shared_module
#
# The shared module's text: LIMIT and DERIVED (through BASE) are read by
# used(), TITLE by the step through an attribute, SPARE by nothing.
# ================
def shared_module(**values) -> str:
	value = {**SHARED_DEFAULTS, **values}
	return (
		f'"""{value["doc"]}"""\n{value["imports"]}'
		f"LIMIT = {value['limit']}\nSPARE = {value['spare']}\nBASE = {value['base']}\nDERIVED = BASE\n"
		f"TITLE = {value['title']}\n\n\n"
		f"def used():\n\treturn {value['body']}\n"
	)


# ================
# facts_of
# ================
def facts_of(text: str) -> dict:
	"""The facts of one module that ran nothing (only imported)."""
	return variant_code.tree_facts(variant_code.kept_tree(ast.parse(text), False, None))


class LooseBindings(unittest.TestCase):

	def test_a_binding_keys_only_when_kept_code_names_it_to_a_fixpoint(self):
		facts = facts_of("A = 1\nB = A\nC = 2\nimport os\n")
		self.assertEqual(variant_code.live_names([facts, variant_code.plain_facts("x")]) & {"A", "B", "C", "os"}, set())
		reader = {**variant_code.plain_facts("y"), variant_code.FACTS_NAMES: ["B"]}
		live = variant_code.live_names([facts, reader])
		self.assertEqual(live & {"A", "B", "C", "os"}, {"A", "B"})
		# C and the import key as nothing: the digest is the one without them.
		self.assertEqual(variant_code.facts_digest(facts, live), variant_code.facts_digest(facts_of("A = 1\nB = A\n"), live))

	def test_what_is_not_loose_stays_in_the_file_digest(self):
		cases = {
			"twice": "A = 1\nA = 2\n",
			"call": "A = make()\n",
			"dunder": "__all__ = ['x']\n",
			"star": "from os import *\n",
			"future": "from __future__ import annotations\n",
			"tuple": "A, B = 1, 2\n",
		}
		for name, text in cases.items():
			with self.subTest(name):
				self.assertEqual(facts_of(text)[variant_code.FACTS_BINDINGS], [])
		self.assertEqual(len(facts_of('"""doc"""\nA = 1\nimport os\n')[variant_code.FACTS_BINDINGS]), 3)

	def test_a_string_can_name_an_attribute(self):
		self.assertIn("LIMIT", variant_code.names_in(ast.parse("getattr(shared, 'LIMIT')")))
		self.assertNotIn("two words", variant_code.names_in(ast.parse("x = 'two words'")))


class StepReruns(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.addCleanup(self.temp.cleanup)
		self.variant = Path(self.temp.name) / "variant"
		self.repo = Path(self.temp.name) / "repo"
		self.scripts = self.repo / "scripts"
		self.scripts.mkdir(parents=True)
		(self.scripts / "stepmod.py").write_text(STEP_MODULE, encoding="utf-8")
		(self.scripts / "shared.py").write_text(shared_module(), encoding="utf-8")
		self.addCleanup(forget_modules, "stepmod", "shared")
		forget_modules("stepmod", "shared")
		sys.path.insert(0, str(self.scripts))
		self.addCleanup(sys.path.remove, str(self.scripts))
		import stepmod
		self.stepmod = stepmod
		self.steps = [("step", stepmod.run, (self.variant,))]
		run_build(self.variant, self.steps, repository_root=self.repo)

	# ================
	# build_after
	#
	# One build after the shared module is written with values; returns
	# how many times the step has run and what the build printed.
	# ================
	def build_after(self, **values) -> tuple[int, str]:
		(self.scripts / "shared.py").write_text(shared_module(**values), encoding="utf-8")
		# The step runs the module as it now is, as a fresh build process would.
		importlib.reload(sys.modules["shared"])
		printed = io.StringIO()
		with contextlib.redirect_stdout(printed):
			run_build(self.variant, self.steps, repository_root=self.repo)
		return self.stepmod.CALLS["n"], printed.getvalue()

	def test_a_binding_no_kept_code_reads_never_reruns_the_step(self):
		self.assertEqual(self.build_after(spare="2")[0], 1)
		self.assertEqual(self.build_after(spare="2", imports="import json\n")[0], 1)
		self.assertEqual(self.build_after(spare="2", imports="import json\n", doc="Other words.")[0], 1)

	def test_a_binding_kept_code_reads_reruns_the_step(self):
		self.assertEqual(self.build_after(limit="2")[0], 2)
		# Through DERIVED = BASE: a fixpoint, not one hop.
		self.assertEqual(self.build_after(limit="2", base="2")[0], 3)
		# Through an attribute of another module (shared.TITLE in stepmod).
		self.assertEqual(self.build_after(limit="2", base="2", title="'b'")[0], 4)

	def test_a_rerun_that_leaves_its_effect_is_named_and_counted(self):
		calls, printed = self.build_after(body="DERIVED + LIMIT")
		self.assertEqual(calls, 2)
		self.assertIn(f"step step: {variant_steps.SAME_EFFECT}", printed)
		self.assertIn(f"variant: 1 step(s) {variant_steps.SAME_EFFECT}", printed)
		calls, printed = self.build_after(body="DERIVED + LIMIT + 1")
		self.assertEqual(calls, 3)
		self.assertNotIn(variant_steps.SAME_EFFECT, printed)


class RecorderPlumbing(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.addCleanup(self.temp.cleanup)
		self.opened = Path(self.temp.name) / OPENED_NAME
		self.opened.write_text("x", encoding="utf-8")

	# ================
	# build_env_functions
	#
	# The functions of build_env.py a recorded run counts as its own.
	# ================
	def build_env_functions(self, run) -> list[str]:
		_, _, code, _, functions, _ = variant_recorder.record_run(run)
		located = str(Path(build_env.__file__).resolve())
		self.assertEqual(located in code, located in functions)
		return functions.get(located, [])

	def test_the_recorders_own_code_is_never_the_steps(self):
		self.assertEqual(self.build_env_functions(lambda: self.opened.read_text(encoding="utf-8")), [])

	def test_a_call_the_step_makes_itself_is_still_its_code(self):
		def run():
			self.opened.read_text(encoding="utf-8")
			return build_env.answering()

		self.assertIn("answering", self.build_env_functions(run))


if __name__ == "__main__":
	unittest.main()
