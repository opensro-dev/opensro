"""
===========================================================================

test_pharaoh_temple_people.py - the Egypt temple guild agents (#5994)

Port-only, later-native (v1.696). The three guild agents stage on the
temple switch with stable identities, their chat rows, names and stands
inside the Temple region; a rebuild keeps them and the switch off
restores every shared table and removes the layer's own files.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import contextlib
import pk2_fixture
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import later_fixtures
from content import later_tables
from content import pharaoh_temple_people as people
from test_hunting2_import import later_row

LATER_IDS = {code: 40769 + index for index, code in enumerate(people.KINDS)}
PLACED = {
	"NPC_SD_GUILD_AGENT": ["-32752", "4378.3301", "67.470001", "4144.8301"],
	"NPC_SD_GUILD_AGENT2": ["-32752", "-4026.71", "70.519997", "-3190.73"],
	"NPC_SD_GUILD_AGENT3": ["-32752", "6353.9302", "69.849998", "-19.65"],
}
NATIVE_STAND = ["2005", "25000", "1.0", "2.0", "3.0"]
MODEL = "npc\\sd\\sd_guild_agent.bsr"


# ================
# write_later
# ================
def write_later(later):
	kinds, names, chat = [], [], []
	for code, identity in LATER_IDS.items():
		row = later_row(code, "SN_" + code, 1, identity=identity)
		row[0], row[52] = "1", MODEL
		kinds.append(row)
		names.append(["1", "SN_" + code, code, "", "", "", "", "", "", code])
		chat.append(["1", code, f"SN_{code}_BS", f"SN_{code}_QS"])
	later_fixtures.write_sharded(later, "characterdata.txt", {"characterdata_40800.txt": kinds})
	later_fixtures.write_sharded(later, "skilldata.txt", {"skilldata_40000.txt": []})
	(later / "textdata_object.txt").write_bytes(later_fixtures.utf16(names))
	for name in ("textdata_equip&skill.txt", "textdata_new.txt", "textquest_queststring.txt",
		"textquest_otherstring.txt", "textquest_speech&name.txt"):
		(later / name).write_bytes(later_fixtures.utf16([]))
	(later / "skilleffect.txt").write_bytes(later_fixtures.utf16(
		[["#section", "characterinfo"]] + [[code] + ["0"] * 12 for code in people.KINDS]
		+ [["#section", "skillaniset"]]))
	(later / "npcchat.txt").write_bytes(later_fixtures.utf16(chat))
	(later / "npcpos.txt").write_bytes(later_fixtures.utf16(
		[[str(LATER_IDS[code]), *cells] for code, cells in PLACED.items()]))


# ================
# write_variant
# ================
def write_variant(native, output):
	pk2_fixture.native_client(native, {})
	text = pk2_fixture.variant_text(output)
	text.mkdir(parents=True)
	for table in ("characterdata", "skilldata"):
		later_fixtures.write_sharded(text, table + ".txt", {table + "_5000.txt": []})
	(text / "textdataname.txt").write_bytes(later_fixtures.utf16([]))
	(text / "skilleffect.txt").write_bytes(later_fixtures.utf16([["#section", "characterinfo"], ["#section", "skillaniset"]]))
	(text / "npcchat.txt").write_bytes(later_fixtures.utf16([]))
	(text / "npcpos.txt").write_bytes(later_fixtures.utf16([NATIVE_STAND]))
	(text / "textquest.txt").write_bytes(later_fixtures.utf16([["1", "SN_NATIVE_BS", "k", "", "", "", "", "", "Native.", "", ""]]))
	return text


# ================
# PharaohTemplePeopleTest
# ================
class PharaohTemplePeopleTest(unittest.TestCase):
	def patched(self, later):
		read = later_tables.Archive.tree(later)
		pin = mock.patch.object(people.pin_file, "require_pinned_archives")
		pin.start()
		self.addCleanup(pin.stop)
		opened = mock.patch.object(later_tables.Archive, "open",
			side_effect=lambda root: contextlib.nullcontext(read))
		opened.start()
		self.addCleanup(opened.stop)

	# ================
	# test_stand_rows
	# ================
	def test_stand_rows(self):
		later = [["40770", "-32752", "1", "2", "3"], ["999", "1", "1", "1", "1"], ["40769", "25000"]]
		rows = people.stand_rows(later, {"40770": "NPC_SD_GUILD_AGENT2", "40769": "NPC_SD_GUILD_AGENT"},
			{"NPC_SD_GUILD_AGENT2": 401000, "NPC_SD_GUILD_AGENT": 401001})
		self.assertEqual(rows, [["401000", "-32752", "1", "2", "3"]])

	# ================
	# test_on_rebuild_and_off
	# ================
	def test_on_rebuild_and_off(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, later = base / "native", base / "out", base / "later"
			later.mkdir()
			write_later(later)
			text = write_variant(native, output)
			native_stands = (text / "npcpos.txt").read_bytes()
			self.patched(later)
			on = {people.build_env.V1696_ROOT_ENV: str(later), people.FLAG: "on"}
			first = people.add_pharaoh_temple_people(native, output, on)
			second = people.add_pharaoh_temple_people(native, output, on)
			self.assertEqual(first["characters"], second["characters"])
			self.assertEqual(set(first["characters"]), set(people.KINDS))
			self.assertEqual(first["chatCodes"], sorted(people.KINDS))
			stands = people.tables.table_rows((text / "npcpos.txt").read_bytes())
			self.assertEqual(stands[0], NATIVE_STAND)
			want = sorted([str(first["characters"][code]), *cells] for code, cells in PLACED.items())
			self.assertEqual(sorted(stands[1:]), want)
			chat = {row[1] for row in people.tables.table_rows((text / "npcchat.txt").read_bytes())}
			self.assertEqual(chat, set(people.KINDS))
			self.assertTrue((text / people.CHARACTER_SHARD).exists())
			people.add_pharaoh_temple_people(native, output, {})
			self.assertEqual(people.tables.table_rows((text / "npcpos.txt").read_bytes()),
				people.tables.table_rows(native_stands))
			self.assertEqual(people.tables.table_rows((text / "npcchat.txt").read_bytes()), [])
			for name in (people.CHARACTER_SHARD, people.SKILL_SHARD):
				self.assertFalse((text / name).exists(), name)
			self.assertFalse((output / people.MARKER).exists())

	# ================
	# test_no_client_reads_nothing
	# ================
	def test_no_client_reads_nothing(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, later = base / "native", base / "out", base / "later"
			later.mkdir()
			write_later(later)
			write_variant(native, output)
			self.patched(later)
			with mock.patch.object(people.pin_file, "require_pinned_archives") as pin:
				self.assertFalse(people.add_pharaoh_temple_people(native, output, {})["enabled"])
			pin.assert_not_called()

	# ================
	# test_the_layer_follows_the_temple_monsters
	# ================
	def test_the_layer_follows_the_temple_monsters(self):
		from variant import variant_later_layers
		layers = variant_later_layers.LATER_LAYERS
		keys = [key for key, _ in layers]
		self.assertEqual(keys.index("pharaohTempleMonsters") + 1, keys.index("pharaohTemplePeople"))
		self.assertIs(layers[keys.index("pharaohTemplePeople")][1], people.add_pharaoh_temple_people)
		self.assertNotIn("pharaohTemplePeople", variant_later_layers.VSRO_LAYERS)


if __name__ == "__main__":
	unittest.main()
