"""
===========================================================================

test_action_deadline.py - a step past its deadline stops the build; the next build resumes

Real processes: a build (variant_steps.Runner in a child python) of two
steps, "quick" and "slow", where slow writes part of its output and then
outlives an action deadline. The child must exit
DEADLINE_STATUS with diagnostics naming slow and its stack; the next
build, without a deadline, must replay quick (its committed checkpoint),
run slow again, and never keep slow's partial file.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from core import action_deadline

SCRIPTS = Path(__file__).resolve().parents[2]

# The steps, as a module the child imports (the runner keys steps on their
# code, so they live in a real file).
STEPS = '''
import os, time
from pathlib import Path

COUNTS = Path(os.environ["DEADLINE_TEST_COUNTS"])


def count(name):
	with open(COUNTS, "a", encoding="utf-8") as handle:
		handle.write(name + "\\n")


def quick(variant):
	count("quick")
	target = Path(variant) / "extracted" / "quick.txt"
	target.parent.mkdir(parents=True, exist_ok=True)
	target.write_bytes(b"quick")
	return {"n": 1}


def slow(variant):
	count("slow")
	target = Path(variant) / "extracted" / "slow.txt"
	target.parent.mkdir(parents=True, exist_ok=True)
	target.write_bytes(b"partial")
	if os.environ.get("DEADLINE_TEST_HANG") == "1":
		time.sleep(60)
	target.write_bytes(b"finished")
	return {"n": 2}
'''

BUILD = '''
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
sys.path.insert(0, sys.argv[2])
from core import action_deadline
from variant import variant_steps
import deadline_steps
variant = Path(sys.argv[3])
(variant / "extracted").mkdir(parents=True, exist_ok=True)
runner = variant_steps.Runner(variant, ())
runner.register("quick", deadline_steps.quick, (str(variant),))
runner.register("slow", deadline_steps.slow, (str(variant),))
runner.load({"variant": str(variant)})
runner.begin()
runner.result(0)
# Arm the deadline after begin and the replayed first step: begin's code
# keying starts Node for the closure, and a busy host can spend seconds on
# it, so the deadline judges the hanging step, not that host cost.
action_deadline.configure()
runner.result(1)
runner.finish()
'''


class ActionDeadline(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		root = Path(self.temp.name)
		self.variant = root / "variant"
		self.modules = root / "modules"
		self.modules.mkdir()
		(self.modules / "deadline_steps.py").write_bytes(STEPS.encode("utf-8"))
		self.counts = root / "counts.txt"

	def tearDown(self):
		self.temp.cleanup()

	def build(self, deadline=None, hang=False):
		env = {key: value for key, value in os.environ.items() if key != action_deadline.DEADLINE_ENV}
		env["DEADLINE_TEST_COUNTS"] = str(self.counts)
		env["DEADLINE_TEST_HANG"] = "1" if hang else "0"
		if deadline is not None:
			env[action_deadline.DEADLINE_ENV] = str(deadline)
		return subprocess.run([sys.executable, "-c", BUILD, str(SCRIPTS), str(self.modules), str(self.variant)],
			env=env, capture_output=True, text=True, timeout=120)

	def runs(self):
		return self.counts.read_text(encoding="utf-8").split() if self.counts.exists() else []

	def test_a_step_past_its_deadline_stops_the_build_and_the_next_build_resumes(self):
		self.assertEqual(self.build().returncode, 0)
		self.assertEqual(self.runs(), ["quick", "slow"])
		# slow's code moves (quick's does not), so the next build reruns slow
		# alone; it hangs past the deadline. Five seconds is the owner's
		# incremental-action budget (#4337). This test's build arms the deadline
		# after begin and the replayed first step, so a slow host's code
		# keying cannot fire it in place of the hanging step.
		(self.modules / "deadline_steps.py").write_bytes(
			STEPS.replace('count("slow")', 'count("slow"); moved = True').encode("utf-8"))
		stopped = self.build(deadline=5, hang=True)
		self.assertEqual(stopped.returncode, action_deadline.DEADLINE_STATUS, stopped.stderr)
		self.assertIn("action slow: past its 5.0 s deadline", stopped.stderr)
		reports = list((self.variant / ".state" / action_deadline.DIAGNOSTICS_FOLDER).glob("slow-*.txt"))
		self.assertEqual(len(reports), 1)
		text = reports[0].read_text(encoding="utf-8")
		self.assertIn("action slow", text)
		self.assertIn("deadline_steps.py", text, "the stack of the stopped step is kept")
		self.assertEqual((self.variant / "extracted" / "slow.txt").read_bytes(), b"partial")

		resumed = self.build()
		self.assertEqual(resumed.returncode, 0, resumed.stderr)
		self.assertEqual((self.variant / "extracted" / "slow.txt").read_bytes(), b"finished",
			"the stopped step's partial output was not kept")
		self.assertEqual((self.variant / "extracted" / "quick.txt").read_bytes(), b"quick")
		self.assertEqual(self.runs(), ["quick", "slow", "slow", "slow"], "quick replayed from its checkpoint")

	def test_without_a_deadline_nothing_is_armed(self):
		self.assertIsNone(action_deadline.configure(None, environ={}))
		with action_deadline.Watch("x", Path(self.temp.name)) as watch:
			self.assertIsNone(watch.timer)

	def test_a_deadline_must_be_positive(self):
		with self.assertRaises(ValueError):
			action_deadline.configure(0)


if __name__ == "__main__":
	unittest.main()
