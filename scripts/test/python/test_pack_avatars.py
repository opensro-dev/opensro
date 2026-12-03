"""
===========================================================================

test_pack_avatars.py - packing a newer client's avatars into the archive

A synthetic export tree covers selection, row and text normalization,
the model screen, closure exclusions, determinism and the pin the
importer verifies. The screen and the asset closure are faked at their
seams; the real ones run against the real export in the pack report.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import later_fixtures
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from cap110 import cap110_items as items
from cap110 import cap110_monsters
from content import alexandria_npcs as characters
import hashlib
import os
from content import pet_import
from content import pet_rows
from avatars import mall_avatar_import as importer
from avatars import avatar_archive
from avatars import pack_avatars as packer
from core import sro_pk2
from test_cap110_items import utf16
from test_mall_avatar_import import avatar, native_row
from test_pet_import import char_row, native_wolf, scroll
from core import build_env
from core import game_tree

FIRST_ID = 24371
GOOD = "ITEM_CREDDY_AVATAR_M_SUIT"
SCREENED = "ITEM_CREDDY_AVATAR_M_GHOST"
NO_TEXT = "ITEM_EVENT_AVATAR_W_BALL"
NATIVE_CODE = "ITEM_MALL_AVATAR_M_TURKEY"


# ================
# native_items
#
# The native client's item rows: one plain row and the avatar the
# export also carries (packed never, as native).
# ================
def native_items():
	return [native_row(10), avatar(NATIVE_CODE, 99)]


# ================
# export_text
#
# One export-shaped text row: 19 cells, the English text at index 9.
# ================
def export_text(key, english):
	return ["1", key, "ko"] + ["0"] * 6 + [english] + ["0"] * 9


# ================
# fake_screen
# ================
def fake_screen(refused):
	def screen(rows, archives, natives):
		return {code: "environment-mapped material" for code in refused}
	return screen


# ================
# fake_completeness
#
# Stands in for the closure walk: every row survives but the named.
# ================
def fake_completeness(dropped=()):
	def completeness(rows, archives, natives):
		kept = [row for row in rows if row[items.CODENAME] not in dropped]
		return kept, [{"code": code, "missing": ["missing Data resource: res/item/gone.bsr"]} for code in dropped]
	return completeness


# ================
# fake_copy
#
# Stands in for the importer's closure copy: writes the two resource
# files every row shares, one of them native-owned.
# ================
def fake_copy(rows, variant, archives):
	records = []
	for archive, path, origin in (("Data", "res/item/avatar.bsr", "later"), ("Media", "icon/item/native.ddj", "native")):
		if origin == "later":
			variant.write(f"{archive}/{path}", b"bytes of " + path.encode())
		records.append({"archive": archive, "path": path, "source": origin, "sha256": "x"})
	return records


class PackTests(unittest.TestCase):
	# ================
	# stage
	#
	# An export tree with a good row, a screened row, a textless row, a
	# native row and an over-wide row, and the native tree they pack
	# against.
	# ================
	def stage(self, root):
		export, native = root / "export", root / "native"
		text_root = export / "server_dep" / "silkroad" / "textdata"
		text_root.mkdir(parents=True)
		(export / "res" / "item").mkdir(parents=True)
		(export / "res" / "item" / "avatar.bsr").write_bytes(b"model")
		(export / "res" / "item" / "drop.bsr").write_bytes(b"drop")
		(export / "icon" / "item").mkdir(parents=True)
		(export / "icon" / "item" / "avatar.ddj").write_bytes(b"icon")
		rows = [
			avatar(GOOD, FIRST_ID) + ["", ""],
			avatar(SCREENED, FIRST_ID + 1),
			avatar(NO_TEXT, FIRST_ID + 2),
			avatar(NATIVE_CODE, FIRST_ID + 3),
			avatar("ITEM_CREDDY_AVATAR_M_WIDE", FIRST_ID + 4) + ["", "junk"],
		]
		later_fixtures.write_sharded(text_root, "itemdata.txt", {"ItemData_5000.txt": rows})
		texts = [export_text(key, "Suit") for code in (GOOD, SCREENED, NATIVE_CODE, "ITEM_CREDDY_AVATAR_M_WIDE")
			for key in ("SN_" + code, "SN_" + code + "_TT_DESC")]
		(text_root / "textdata_object.txt").write_bytes(utf16(texts))
		(text_root / "textdata_equip&skill.txt").write_bytes(utf16([]))
		base = later_fixtures.sharded("itemdata.txt", {"itemdata_5000.txt": native_items()})
		# The packer reads the native archives where they lie: the folder
		# that holds the client's .pk2 files.
		return export, pk2_fixture.native_client(native, pk2_fixture.text_files(base)).parent

	# ================
	# packed_rows
	# ================
	def packed_rows(self, path):
		with zipfile.ZipFile(path) as archive:
			names = archive.namelist()
			shard = archive.read("media/" + importer.tables.TEXTDATA + packer.SHARD_NAME)
		return names, importer.tables.table_rows(shard)

	# ================
	# test_pack_selects_normalizes_and_reports
	# ================
	def test_pack_selects_normalizes_and_reports(self):
		with tempfile.TemporaryDirectory() as folder:
			export, native = self.stage(Path(folder))
			output = Path(folder) / "opensro_avatars.zip"
			with patch.object(packer.shared, "copy_asset_closure", fake_copy):
				report = packer.pack(export, native, output, screen=fake_screen({SCREENED}), completeness=fake_completeness())
			self.assertEqual(report["rows"], 1)
			excluded = {entry["code"]: entry["missing"] for entry in report["excluded"]}
			self.assertEqual(excluded[SCREENED], ["environment-mapped material"])
			self.assertEqual(excluded[NO_TEXT], ["name text"])
			self.assertEqual(excluded["ITEM_CREDDY_AVATAR_M_WIDE"], ["row wider than the native layout"])
			self.assertNotIn(NATIVE_CODE, excluded)
			names, rows = self.packed_rows(output)
			self.assertEqual([row[items.CODENAME] for row in rows], [GOOD])
			self.assertTrue(all(len(row) == items.ITEM_COLUMNS for row in rows))
			self.assertIn("data/res/item/avatar.bsr", names)
			self.assertNotIn("media/icon/item/native.ddj", names)
			with zipfile.ZipFile(output) as archive:
				texts = importer.tables.table_rows(archive.read("media/" + importer.tables.TEXTDATA + "textdata_object.txt"))
			self.assertEqual(len(texts), 2)
			self.assertTrue(all(len(row) == importer.VSRO_TEXT_COLUMNS for row in texts))
			by_key = {row[1]: row for row in texts}
			self.assertEqual(by_key["SN_" + GOOD][characters.TEXT_ENGLISH_COLUMN], "Suit")

	# ================
	# test_pack_is_deterministic
	# ================
	def test_pack_is_deterministic(self):
		with tempfile.TemporaryDirectory() as folder:
			export, native = self.stage(Path(folder))
			first, second = Path(folder) / "a.zip", Path(folder) / "b.zip"
			with patch.object(packer.shared, "copy_asset_closure", fake_copy):
				one = packer.pack(export, native, first, screen=fake_screen(set()), completeness=fake_completeness())
				two = packer.pack(export, native, second, screen=fake_screen(set()), completeness=fake_completeness())
			self.assertEqual(one["sha256"], two["sha256"])
			self.assertEqual(first.read_bytes(), second.read_bytes())

	# ================
	# test_closure_exclusion_drops_only_its_row
	# ================
	def test_closure_exclusion_drops_only_its_row(self):
		with tempfile.TemporaryDirectory() as folder:
			export, native = self.stage(Path(folder))
			output = Path(folder) / "opensro_avatars.zip"
			with patch.object(packer.shared, "copy_asset_closure", fake_copy):
				report = packer.pack(export, native, output, screen=fake_screen(set()), completeness=fake_completeness({GOOD}))
			self.assertEqual(report["rows"], 1)
			_, rows = self.packed_rows(output)
			self.assertEqual([row[items.CODENAME] for row in rows], [SCREENED])

	# ================
	# test_completeness_drops_only_the_row_that_misses_a_file
	#
	# The walk itself: two rows share a model, each names its own
	# texture through it, and one texture is absent from both trees.
	# ================
	def test_completeness_drops_only_the_row_that_misses_a_file(self):
		rows = [avatar(GOOD, FIRST_ID), avatar(SCREENED, FIRST_ID + 1)]
		rows[1][items.MODEL] = "item/ghost.bsr"

		def dependencies(requests):
			if any("weapon" in request for request in requests):
				return [["res/item/avatar.bsr"], ["res/item/ghost.bsr"]]
			deps = {"res/item/avatar.bsr": ["res/item/good.ddj"], "res/item/ghost.bsr": ["res/item/gone.ddj"]}
			return [deps.get(request["path"], []) for request in requests]

		files = {"res/item/avatar.bsr": b"a", "res/item/ghost.bsr": b"g", "res/item/good.ddj": b"t",
			"res/item/drop.bsr": b"d", "icon/item/avatar.ddj": b"i"}
		blob = packer.FileBlob()
		index = {}
		archives = {name: (blob, index) for name in packer.shared.FOLDERS}
		natives = NoNativeFiles()
		with tempfile.TemporaryDirectory() as folder:
			for name, raw in files.items():
				path = Path(folder) / name.replace("/", "_")
				path.write_bytes(raw)
				index[name] = sro_pk2.Entry(name, blob.add(path, len(raw)), len(raw))
			with patch.object(packer.shared, "audit_outcomes", dependencies):
				surviving, dropped = packer.closure_completeness(rows, archives, natives)
		self.assertEqual([row[items.CODENAME] for row in surviving], [GOOD])
		self.assertEqual(dropped, [{"code": SCREENED, "missing": ["missing Data resource: res/item/gone.ddj"]}])

	# ================
	# test_the_importer_verifies_the_pin
	# ================
	def test_the_importer_verifies_the_pin(self):
		with tempfile.TemporaryDirectory() as folder:
			export, native = self.stage(Path(folder))
			output = Path(folder) / "opensro_avatars.zip"
			with patch.object(packer.shared, "copy_asset_closure", fake_copy):
				report = packer.pack(export, native, output, screen=fake_screen(set()), completeness=fake_completeness())
			pin = Path(folder) / "pins.json"
			pin.write_text(json.dumps({"format": importer.AVATARS_PIN_FORMAT, "sha256": report["sha256"]}), encoding="utf-8")
			archives, identities = avatar_archive.open_archive(output, pin)
			self.assertEqual(identities, {"archive": report["sha256"]})
			_, index = archives["Media"]
			self.assertIn(importer.tables.TEXTDATA + packer.SHARD_NAME, index)
			pin.write_text(json.dumps({"format": importer.AVATARS_PIN_FORMAT, "sha256": "0" * 64}), encoding="utf-8")
			with self.assertRaises(SystemExit):
				avatar_archive.open_archive(output, pin)
			self.assertEqual(sro_pk2.digest(output.read_bytes()), report["sha256"])


# ================
# pet_skill
#
# A later skilldata row: service, id, codename, MSKILL original at 6.
# ================
def pet_skill(identity, code, original=0):
	row = ["0"] * 118
	row[0], row[1], row[3], row[6] = "1", str(identity), code, str(original)
	return row


# ================
# fake_pet_closure
#
# Stands in for the resource closure: the model each request names is
# a later file, except a family whose model is "cos\\cat.bsr", whose
# closure fails as a missing texture would.
# ================
def fake_pet_closure(pending, variant, archives, posture=None):
	# The real audit refuses a later model's sound tracks and ambient
	# particles unless the importer declares the posture the pets need.
	if posture != packer.PET_POSTURE:
		raise ValueError(f"{sorted(pending)[0][1]}: sound closure requires an explicit importer")
	if ("Data", "res/cos/cat.bsr") in pending:
		raise ValueError("missing Data resource: res/cos/cat.ddj")
	records = []
	for archive, path in sorted(pending):
		if (archive, path.rsplit(".", 1)[-1]) not in (("Data", "bsr"), ("Media", "ddj")):
			continue
		variant.write(f"{archive}/{path}", b"model" if archive == "Data" else b"portrait")
		records.append({"archive": archive, "path": path, "source": "later", "sha256": "x"})
	return records


# ================
# NoNativeFiles
#
# A native client that holds none of the walked files (pack_avatars
# NativeFiles' read and names).
# ================
class NoNativeFiles:
	def read(self, archive, name):
		return None

	def names(self, archive):
		return set()


class ExportArchiveTests(unittest.TestCase):
	# ================
	# test_particles_folder_feeds_only_the_particles_archive
	#
	# A particle texture under the export's particles/ folder resolves at
	# its Particles.pk2 path, and Data/Media never see it.
	# ================
	def test_particles_folder_feeds_only_the_particles_archive(self):
		with tempfile.TemporaryDirectory() as temp:
			root = Path(temp)
			(root / "particles" / "textures").mkdir(parents=True)
			(root / "particles" / "textures" / "oura_25.ddj").write_bytes(b"glow")
			(root / "res").mkdir()
			(root / "res" / "spark.efp").write_bytes(b"efp")
			archives = packer.export_archives(root)
			blob, particles = archives["Particles"]
			self.assertEqual(sorted(particles), ["res/spark.efp", "textures/oura_25.ddj"])
			self.assertEqual(packer.sro_pk2.payload(blob, particles["textures/oura_25.ddj"]), b"glow")
			self.assertNotIn("textures/oura_25.ddj", archives["Data"][1])
			self.assertNotIn("particles/textures/oura_25.ddj", archives["Data"][1])


class PetPackTests(unittest.TestCase):
	# ================
	# stage
	#
	# The avatar export plus four pet kinds: a fresh dog, a cat whose
	# closure fails, a bird with no model in either tree, and the native
	# wolf. The native tree carries the wolf. goldpig adds the Gold Pig
	# and the Black Pig model only this archive ships (an archive kind).
	# ================
	def stage(self, root, goldpig=False):
		export, archive_root = PackTests.stage(self, root)
		text_root = export / "server_dep" / "silkroad" / "textdata"
		(export / "res" / "cos").mkdir(parents=True)
		(export / "res" / "cos" / "newpet.bsr").write_bytes(b"dog")
		(export / "res" / "cos" / "cat.bsr").write_bytes(b"cat")
		(export / "icon" / "cos").mkdir(parents=True)
		(export / "icon" / "cos" / "cos_p_dog.ddj").write_bytes(b"portrait")
		dog = char_row("COS_P_DOG", 9001)
		dog[characters.ICON_COLUMN] = "cos\\cos_p_dog.ddj"
		# The archive keeps the later 104-column layout: the default skill
		# sits at the later column, and it chains to 400 (MSKILL original).
		dog[characters.LATER_DEFAULT_SKILL_AT] = "500"
		skills = [pet_skill(500, "MSKILL_PET_DOG_BITE", 400), pet_skill(400, "MSKILL_PET_BASE"), pet_skill(300, "MSKILL_UNUSED")]
		(text_root / "skilldata.txt").write_bytes(utf16([["skilldata_5000.txt"]]))
		(text_root / "skilldata_5000.txt").write_bytes(utf16(skills))
		chars = [
			dog,
			char_row("COS_P_CAT", 9003, model="cos\\cat.bsr"),
			char_row("COS_P_BIRD", 9005, model="cos\\bird.bsr"),
			char_row("COS_P_WOLF_001", 6106),
		]
		scrolls = [scroll("ITEM_PET_DOG", 9002, "COS_P_DOG"), scroll("ITEM_PET_CAT", 9004, "COS_P_CAT"),
			scroll("ITEM_PET_BIRD", 9006, "COS_P_BIRD"), scroll("ITEM_PET_WOLF", 3000, "COS_P_WOLF")]
		names = {}
		if goldpig:
			for model in ("p_goldpig", "p_blackpig"):
				(export / "res" / "cos" / (model + ".bsr")).write_bytes(model.encode())
			chars.append(char_row("COS_P_GOLDPIG", 9007, model="cos\\p_goldpig.bsr"))
			scrolls.append(scroll("ITEM_COS_P_GOLDPIG_SCROLL", 9008, "COS_P_GOLDPIG"))
			names = {"SN_COS_P_GOLDPIG": "Gold Pig", "SN_ITEM_COS_P_GOLDPIG_SCROLL": "Gold Pig Summon Scroll"}
		later_fixtures.write_sharded(text_root, "characterdata.txt", {"CharacterData_5000.txt": chars})
		(text_root / "itemdata.txt").write_bytes(utf16([["ItemData_5000.txt"], ["ItemData_9000.txt"]]))
		(text_root / "ItemData_9000.txt").write_bytes(utf16(scrolls))
		texts = importer.tables.table_rows((text_root / "textdata_object.txt").read_bytes())
		texts += [export_text("SN_" + code, code.title()) for code in ("COS_P_DOG", "ITEM_PET_DOG", "COS_P_CAT", "ITEM_PET_CAT")]
		texts += [export_text(key, english) for key, english in names.items()]
		(text_root / "textdata_object.txt").write_bytes(utf16(texts))
		wolf_chars, wolf_items = native_wolf()
		base = later_fixtures.sharded("itemdata.txt", {"itemdata_5000.txt": native_items() + wolf_items})
		# A native tree always lists its skills; the dog's skills merge onto it.
		base["skilldata.txt"] = utf16([])
		base["textdataname.txt"] = utf16([])
		base.update(later_fixtures.sharded("characterdata.txt", {"characterdata_5000.txt": wolf_chars}))
		pk2_fixture.native_client(archive_root / "native", pk2_fixture.text_files(base))
		return export, archive_root

	# ================
	# pack
	# ================
	def pack(self, folder, goldpig=False):
		export, archive_root = self.stage(Path(folder), goldpig)
		output = Path(folder) / "opensro_avatars.zip"
		with patch.object(packer.shared, "copy_asset_closure", fake_copy), \
				patch.object(packer.shared, "copy_resource_closure", fake_pet_closure):
			report = packer.pack(export, archive_root, output, screen=fake_screen(set()), completeness=fake_completeness())
		return archive_root / "native", output, report

	# ================
	# test_pets_ride_the_archive_as_the_importer_selects_them
	# ================
	def test_pets_ride_the_archive_as_the_importer_selects_them(self):
		with tempfile.TemporaryDirectory() as folder:
			_native, output, report = self.pack(folder)
			self.assertEqual(report["pets"], ["COS_P_DOG"])
			excluded = {entry["family"]: entry["missing"] for entry in report["petsExcluded"]}
			self.assertEqual(excluded["COS_P_CAT"], ["missing Data resource: res/cos/cat.ddj"])
			self.assertEqual(excluded["COS_P_BIRD"], ["model"])
			self.assertNotIn("COS_P_WOLF", excluded)
			text = "media/" + importer.tables.TEXTDATA
			with zipfile.ZipFile(output) as archive:
				names = archive.namelist()
				chars = importer.tables.table_rows(archive.read(text + packer.PET_CHAR_SHARD))
				scrolls = importer.tables.table_rows(archive.read(text + packer.PET_ITEM_SHARD))
				manifest = importer.tables.table_rows(archive.read(text + "itemdata.txt"))
				texts = importer.tables.table_rows(archive.read(text + "textdata_object.txt"))
			self.assertEqual([row[characters.CODENAME_COLUMN] for row in chars], ["COS_P_DOG"])
			# The original identity rides; the importer assigns the built one.
			self.assertEqual(chars[0][characters.ID_COLUMN], "9001")
			self.assertEqual([row[items.CODENAME] for row in scrolls], ["ITEM_PET_DOG"])
			self.assertEqual([row[0] for row in manifest], [packer.SHARD_NAME, packer.PET_ITEM_SHARD])
			self.assertIn("data/res/cos/newpet.bsr", names)
			# The portrait (the character row's icon) rides with the model.
			self.assertIn("media/icon/cos/cos_p_dog.ddj", names)
			self.assertNotIn("data/res/cos/cat.bsr", names)
			self.assertTrue({"SN_COS_P_DOG", "SN_ITEM_PET_DOG"} <= {row[1] for row in texts})
			# The dog's default skill and its chain ride; an unrelated skill does not.
			with zipfile.ZipFile(output) as archive:
				packed = importer.tables.table_rows(archive.read(text + packer.PET_SKILL_SHARD))
			self.assertEqual(sorted(int(row[1]) for row in packed), [400, 500])

	# ================
	# test_an_archive_only_model_packs_as_its_inferred_kind
	#
	# The Black Pig model has no row anywhere; pet_inference's archive
	# kind builds it from the Gold Pig's rows, names it, and packs it.
	# Nullsfav (monsown.bsr) has no model in this export, so it is left
	# out as any model-less pet is.
	# ================
	def test_an_archive_only_model_packs_as_its_inferred_kind(self):
		with tempfile.TemporaryDirectory() as folder:
			_native, output, report = self.pack(folder, goldpig=True)
			self.assertIn("COS_P_BLACKPIG", report["pets"])
			excluded = {entry["family"]: entry["missing"] for entry in report["petsExcluded"]}
			self.assertEqual(excluded["COS_P_NULLSFAV"], ["model"])
			text = "media/" + importer.tables.TEXTDATA
			with zipfile.ZipFile(output) as archive:
				names = archive.namelist()
				chars = importer.tables.table_rows(archive.read(text + packer.PET_CHAR_SHARD))
				scrolls = importer.tables.table_rows(archive.read(text + packer.PET_ITEM_SHARD))
				texts = importer.tables.table_rows(archive.read(text + "textdata_object.txt"))
			black = [row for row in chars if row[characters.CODENAME_COLUMN] == "COS_P_BLACKPIG"]
			self.assertEqual(black[0][characters.MODEL_COLUMN], "cos\\p_blackpig.bsr")
			self.assertIn("ITEM_COS_P_BLACKPIG_SCROLL", [row[items.CODENAME] for row in scrolls])
			self.assertIn("data/res/cos/p_blackpig.bsr", names)
			english = {row[1]: row[characters.TEXT_ENGLISH_COLUMN] for row in texts}
			self.assertEqual(english["SN_COS_P_BLACKPIG"], "Black Pig")
			self.assertEqual(english["SN_ITEM_COS_P_BLACKPIG_SCROLL"], "Black Pig Summon Scroll")

	# ================
	# test_the_importer_takes_the_packed_pet
	#
	# End to end: the packed archive, pinned, is what pet_import's archive
	# pass reads, and it imports the dog.
	# ================
	def test_the_importer_takes_the_packed_pet(self):
		with tempfile.TemporaryDirectory() as folder:
			native, output, _report = self.pack(folder)
			pin = Path(folder) / "pins.json"
			pin.write_text(json.dumps({"format": importer.AVATARS_PIN_FORMAT,
				"sha256": hashlib.sha256(output.read_bytes()).hexdigest()}), encoding="utf-8")
			# The build imports into a variant over the native client.
			with patch.object(pet_import, "AVATARS_PIN_FILE", pin), \
					patch.dict(os.environ, {build_env.AVATARS_ZIP_ENV: str(output)}, clear=True), \
					game_tree.variant_tree(native, Path(folder) / "staged") as variant:
				imported = pet_import.add_archive_pets(variant)
				self.assertEqual([kind["family"] for kind in imported["added"]], ["COS_P_DOG"])
				self.assertTrue(variant.exists("Data/res/cos/newpet.bsr"))
				# The dog's default skill merged with its chain.
				merged = cap110_monsters.tree_skills(variant, "")
				# No own shard (the fortress import's call) reads the same rows.
				unowned = cap110_monsters.tree_skills(variant, None)
			self.assertTrue({"MSKILL_PET_DOG_BITE", "MSKILL_PET_BASE"} <= {row[3] for row in merged})
			self.assertEqual(unowned, merged)


if __name__ == "__main__":
	unittest.main()
