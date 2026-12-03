"""
===========================================================================

test_extraction_lock.py - Python producers and the outdoor builder share one lock

The outdoor builder (withOutdoorPublicationLock) holds the extracted tree it
reads; the client extraction and the variant build hold the tree they write
(extraction_lock.py). The two only exclude each other when both name the
same lock file, so this test asks node for the builder's name and runs the
builder against a tree a Python producer is holding.

	py -3 -B -m unittest scripts/test/python/test_extraction_lock.py

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path)
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from core import extraction_lock

REPO_ROOT = Path(__file__).resolve().parents[3]
NODE_TIMEOUT_S = 60

# Prints the builder's lock path for argv[3], then runs an outdoor action
# over the game tree laid at that root and reports whether the lock was
# free. The builder locks the roots of the tree it reads, so the probe
# installs the fixture's extracted tree as that tree's only overlay -
# the shape every migrated caller takes (no caller names an extracted
# root to the lock any more).
NODE_PROBE = """
const { outdoorRootLockPath, withOutdoorPublicationLock } = await import(process.argv[1]);
const { createGameTree, useBuildGameTree, EXTRACTED_LAYOUT } = await import(process.argv[2]);
const [ extracted, records, published ] = process.argv.slice(3);
useBuildGameTree(createGameTree({ archiveRoot: null, overlays: [{ root: extracted, folderOf: EXTRACTED_LAYOUT }] }));
const report = { lockPath: outdoorRootLockPath(extracted) };
try {
	await withOutdoorPublicationLock({ recordsRoot: records, publicRoot: published }, async () => {});
	report.acquired = true;
} catch (error) {
	report.acquired = false;
	report.error = String(error && error.message);
}
console.log(JSON.stringify(report));
"""


class ExtractionLockTest(unittest.TestCase):
	def setUp(self) -> None:
		self.node = shutil.which("node")
		if not self.node:
			self.skipTest("node is not on PATH")
		self.root = Path(tempfile.mkdtemp(prefix="sro-extraction-lock-"))
		self.extracted = self.root / "variant" / "extracted"
		self.extracted.mkdir(parents=True)

	def tearDown(self) -> None:
		shutil.rmtree(self.root, ignore_errors=True)

	def probe(self) -> dict:
		ledger = (REPO_ROOT / "scripts" / "build" / "world" / "outdoorRegionLedger.mjs").as_uri()
		game_tree = (REPO_ROOT / "scripts" / "lib" / "gameTree.mjs").as_uri()
		completed = subprocess.run(
			[self.node, "--no-warnings", "--input-type=module", "-e", NODE_PROBE, ledger, game_tree,
				str(self.extracted), str(self.root / "records"), str(self.root / "public")],
			cwd=REPO_ROOT, capture_output=True, text=True, encoding="utf-8",
			timeout=NODE_TIMEOUT_S, stdin=subprocess.DEVNULL,
		)
		self.assertEqual(completed.returncode, 0, completed.stderr)
		return json.loads(completed.stdout.strip().splitlines()[-1])

	def test_both_languages_name_the_same_lock_file(self) -> None:
		report = self.probe()
		self.assertEqual(Path(report["lockPath"]), extraction_lock.lock_path(self.extracted))

	def test_the_builder_is_refused_while_a_producer_writes_the_tree(self) -> None:
		with extraction_lock.hold_extraction(self.extracted, "test producer"):
			held = self.probe()
		self.assertFalse(held["acquired"], "the outdoor builder ran over a tree a producer was writing")
		self.assertTrue(self.probe()["acquired"], "the lock was not released with the producer")

	def test_a_second_producer_is_refused_at_once(self) -> None:
		with extraction_lock.hold_extraction(self.extracted, "first"):
			with self.assertRaises(extraction_lock.ExtractionBusy):
				with extraction_lock.hold_extraction(self.extracted, "second"):
					pass


if __name__ == "__main__":
	unittest.main()
