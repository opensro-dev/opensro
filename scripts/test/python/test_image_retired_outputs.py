"""
===========================================================================

test_image_retired_outputs.py - a converted image leaves with its source

A later layer switched off (the Battle Arena's minimap tiles) takes its
source images out of the extracted tree, but the converted PNGs stayed in
.generated/intermediate/images, and the minimap publisher then refused a
converted tile with no retail source. A full conversion run now deletes
the PNGs its previous manifest listed that it no longer produces, and
leaves every file it never wrote (another writer's) alone. convert_images
refuses to run unless its roots sit in SCRATCH (as
test_image_conversion_jobs.py).

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import atexit
import importlib
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

SCRATCH = Path(tempfile.mkdtemp(prefix="sro-retire-"))
# Removed at exit even when no test here runs: discover imports this module
# for every filtered or sharded run, and tearDownClass runs only with the class.
atexit.register(shutil.rmtree, SCRATCH, True)
SCRATCH_ENV = {"SRO_GAME_ROOT": str(SCRATCH / "game"), "SRO_GENERATED_ROOT": str(SCRATCH / "generated")}
TOUCHED_ENV = [*SCRATCH_ENV, "SRO_BUILD_JOBS", "SRO_FORCE_IMAGE_CONVERT"]
from core import sro_paths  # noqa: E402

convert_images = None


# ================
# bind_roots
# ================
def bind_roots():
	importlib.reload(sro_paths)
	module = sys.modules.get("core.convert_images")
	return importlib.reload(module) if module else importlib.import_module("core.convert_images")


# ================
# convert
#
# One full run (no filters), as the asset build's --convert-list run is.
# ================
def convert(*arguments) -> None:
	os.environ["SRO_BUILD_JOBS"] = "1"
	sys.argv = ["convert_images.py", *arguments]
	if convert_images.convert() != 0:
		raise AssertionError("conversion failed")


class ImageRetiredOutputsTest(unittest.TestCase):
	@classmethod
	def setUpClass(cls) -> None:
		global convert_images
		cls.saved_env = {name: os.environ.get(name) for name in TOUCHED_ENV}
		os.environ.update(SCRATCH_ENV)
		os.environ.pop("SRO_FORCE_IMAGE_CONVERT", None)
		convert_images = bind_roots()
		for root in (convert_images.EXTRACTED_ROOT, convert_images.OUTPUT_ROOT, convert_images.MANIFEST_PATH):
			if not Path(root).resolve().is_relative_to(SCRATCH.resolve()):
				raise RuntimeError(f"convert_images is bound to {root}, outside the scratch root {SCRATCH}")

	@classmethod
	def tearDownClass(cls) -> None:
		for name, value in cls.saved_env.items():
			if value is None:
				os.environ.pop(name, None)
			else:
				os.environ[name] = value
		bind_roots()
		shutil.rmtree(SCRATCH, ignore_errors=True)

	def setUp(self) -> None:
		shutil.rmtree(SCRATCH / "game", ignore_errors=True)
		shutil.rmtree(SCRATCH / "generated", ignore_errors=True)
		self.sources = convert_images.EXTRACTED_ROOT / "Media_extracted" / "minimap"
		self.sources.mkdir(parents=True)
		for name in ("kept", "retired"):
			Image.new("RGBA", (8, 8), (10, 20, 30, 255)).save(self.sources / f"{name}.tga")
		self.images = convert_images.OUTPUT_ROOT / "Media_extracted" / "minimap"
		self.foreign = convert_images.OUTPUT_ROOT / "Map_extracted" / "sun" / "lens.png"

	def test_a_source_that_left_takes_its_png_and_nothing_else(self) -> None:
		convert()
		self.foreign.parent.mkdir(parents=True)
		self.foreign.write_bytes(b"another writer's image")
		(self.sources / "retired.tga").unlink()
		convert()
		self.assertTrue((self.images / "kept.png").exists())
		self.assertFalse((self.images / "retired.png").exists())
		self.assertEqual(self.foreign.read_bytes(), b"another writer's image")

	def test_a_filtered_run_retires_nothing(self) -> None:
		convert()
		(self.sources / "retired.tga").unlink()
		convert("kept")
		self.assertTrue((self.images / "retired.png").exists())


if __name__ == "__main__":
	unittest.main()
