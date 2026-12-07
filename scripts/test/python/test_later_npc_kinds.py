"""
===========================================================================

test_later_npc_kinds.py - a map layer's NPC kinds stage as character rows

Port-only, not native (#3648, #3910). The Styria Clash and the Battle
Arena layers stage the later client's arena NPC kinds so the client can
draw what the server stands. These tests pin what is this module's own:
a codename the tree already holds is listed and left on its row (the
collision path: the VSRO import's manager), the rest are converted, a
codename the later client lacks refuses by name, the layer owns exactly
the chat rows it added and its off reap removes exactly those, and each
layer hands its kinds to the engine's map-world pass. The Battle Arena
also stages the Flag rule's carrier buff by codename, with the effect
rows the v1.696 client keeps in its split tables, and its off reap
removes both.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import contextlib
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import alexandria_npcs as characters
from content import battle_arena_import as arena
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
from content import later_npc_kinds
from content import later_tables
from content import later_world_import
from content import styria_import as styria
from core import game_tree
from test_hunting2_import import archive_bytes, utf16

# The carrier buff's v1.696 skilldata row (31201) and the native event
# buff it stands beside (v1.150 30611), in the 118-cell layout.
FLAG_BUFF = "SKILL_BATTLE_ARENA_FLAG_GET_01"
FLAG_BUFF_BASE = "SKILL_BATTLE_ARENA_FLAG_GET"
EVENT_BUFF_BASE = "SKILL_EVENT_FLAG_GET"
SKILL_COLUMNS = 118
ICON_COLUMN, NAME_COLUMN = 61, 62
PARAMS_AT = 69


# ================
# later_row
#
# A later-client characterdata row (the VSRO width) for one codename.
# ================
def later_row(code, row_id):
	row = ["0"] * characters.VSRO_CHARACTER_COLUMNS
	row[0], row[characters.ID_COLUMN], row[2] = "1", str(row_id), code
	return row


# ================
# text
#
# The game path of one textdata table.
# ================
def text(name):
	return pk2_fixture.text_path(name)


# ================
# read_chat
# ================
def read_chat(variant):
	return [row[1] for row in tables.table_rows(variant.read(text("npcchat.txt"))) if len(row) > 1]


# ================
# skill_row
#
# A skilldata row: service, id, group, codename, name, basic code, the
# buff's icon, name symbol and bbuf/dura 60000 params.
# ================
def skill_row(identity, code, base):
	row = ["0"] * SKILL_COLUMNS
	row[0], row[1], row[2], row[3], row[4], row[5] = "1", str(identity), "921", code, "x", base
	row[ICON_COLUMN], row[NAME_COLUMN] = "skill\\etc\\flagwar_buff.ddj", "SN_SKILL_EVENT_FLAG_BUFF"
	row[PARAMS_AT:PARAMS_AT + 3] = ["1650619750", "1685418593", "60000"]
	return row


# ================
# aniset_cells
#
# A v1.150 skillaniset2 row's cells after the base name, overlap FALSE.
# ================
def aniset_cells():
	return ["0", "FALSE", "0", "DEFAULT"] + ["none"] * 8 + ["0", "0,0,0,0", "ONE"] + ["none"] * 7 + ["0", "1"]


# ================
# effect_set_cells
#
# A skilleffectset row's cells after the base name: the flag on the back.
# ================
def effect_set_cells():
	return ["ACT_L", "0", "FALSE", "none", "none", "0", "0", "0", "0", "1", "0,0", "AT_LOOP", "MOV_NONE,0,0,0",
		"0,0,0", "false,0,0,0,0,false", "Res\\NPC\\NPC\\", "getflag.bsr", "Bip01 Spine", "0,0,1.5", "none", "0,0,0",
		"none", "990", "none", "none", "none"]


# ================
# later_aniset
#
# A v1.696 skillaniset row: a serial after the service cell, overlap 0.
# ================
def later_aniset(service, serial, base):
	cells = aniset_cells()
	cells[1] = "0"
	return [service, str(serial), "flag", base] + cells


# ================
# later_effect_set
#
# A v1.696 skilleffectset row: service and serial before the name.
# ================
def later_effect_set(service, serial, base):
	return [service, str(serial), "flag", base] + effect_set_cells()


# ================
# section_rows
#
# The data rows of one skilleffect.txt section (raw, the table's bytes).
# ================
def section_rows(raw, name):
	rows, section = [], None
	for line in tables.decode_table(raw).splitlines():
		cells = line.split("\t")
		if cells[0] == "#section":
			section = cells[1].lower()
		elif section == name and line:
			rows.append(cells)
	return rows


# ================
# LaterNpcKindsTest
# ================
class LaterNpcKindsTest(unittest.TestCase):
	def test_a_held_codename_keeps_its_row_and_the_rest_convert(self):
		later = {code: later_row(code, 26790 + index) for index, code in enumerate(arena.NPC_KINDS)}
		standing, refs = later_npc_kinds.select_npc_kinds("battle-arena", arena.NPC_KINDS,
			{"NPC_BATTLE_ARENA_MANAGER", "NPC_SOMEONE_ELSE"}, later)
		self.assertEqual(standing, ["NPC_BATTLE_ARENA_MANAGER"])
		self.assertEqual(sorted(refs), sorted(set(arena.NPC_KINDS) - {"NPC_BATTLE_ARENA_MANAGER"}))
		# Converted to the v1.150 layout, the name cell set to the unused marker.
		for code, row in refs.items():
			self.assertEqual(row[2], code)
			self.assertEqual(row[characters.NAME_STRING_COLUMN], characters.UNUSED_NAME)

	def test_a_kind_the_later_client_lacks_refuses_by_name(self):
		with self.assertRaisesRegex(ValueError, "NPC_BATTLE_ARENA_EXCHANGER"):
			later_npc_kinds.select_npc_kinds("battle-arena", ["NPC_BATTLE_ARENA_EXCHANGER"], set(), {})

	def test_a_fully_held_set_stages_nothing(self):
		standing, refs = later_npc_kinds.select_npc_kinds("styria", styria.NPC_KINDS, set(styria.NPC_KINDS), {})
		self.assertEqual(standing, sorted(styria.NPC_KINDS))
		self.assertEqual(refs, {})

	def test_the_layer_owns_only_the_chat_rows_it_added(self):
		chat = cap110.encode_rows([["1", "NPC_BATTLE_ARENA_MANAGER", "SN_VSRO_BS", "xxx"], ["1", "NPC_CH_SMITH", "SN_A", "xxx"]])
		with tempfile.TemporaryDirectory() as temp:
			native = pk2_fixture.native_client(Path(temp) / "client" / "native", {text("npcchat.txt"): chat})
			with game_tree.variant_tree(native, Path(temp) / "out") as variant:
				self.check_owned_chat(variant)

	# ================
	# check_owned_chat
	# ================
	def check_owned_chat(self, variant):
		later = later_tables.Archive.of({"npcchat.txt": cap110.encode_rows([
			["1", "NPC_BATTLE_ARENA_MANAGER", "SN_NPC_SD_ARENA_MANAGER_BS", "SN_NPC_SD_ARENA_MANAGER_PS"],
			["1", "NPC_BATTLE_ARENA_EXCHANGER", "SN_NPC_SD_ARENA_CHANGER_BS", "SN_NPC_SD_ARENA_CHANGER_PS"],
			["1", "NPC_UNRELATED", "SN_X", "SN_Y"]])})
		owned = later_world_import.merge_layer_chat(later, variant,
			{"NPC_BATTLE_ARENA_MANAGER", "NPC_BATTLE_ARENA_EXCHANGER"}, [])
		# The manager the tree already talks for keeps its own row.
		self.assertEqual(owned, ["NPC_BATTLE_ARENA_EXCHANGER"])
		self.assertEqual(read_chat(variant), ["NPC_BATTLE_ARENA_MANAGER", "NPC_CH_SMITH", "NPC_BATTLE_ARENA_EXCHANGER"])
		# A rebuild with the same prior adds the row once.
		owned = later_world_import.merge_layer_chat(later, variant, {"NPC_BATTLE_ARENA_EXCHANGER"}, owned)
		self.assertEqual(read_chat(variant).count("NPC_BATTLE_ARENA_EXCHANGER"), 1)
		# The off reap removes exactly the owned rows.
		later_world_import.reap_layer_chat(variant, owned)
		self.assertEqual(read_chat(variant), ["NPC_BATTLE_ARENA_MANAGER", "NPC_CH_SMITH"])

	def test_each_layer_hands_its_kinds_to_the_map_pass(self):
		for module, add, kinds, skills in (
			(arena, arena.add_battle_arena, arena.NPC_KINDS, ("SKILL_BATTLE_ARENA_FLAG_GET_01",)),
			(styria, styria.add_styria, styria.NPC_KINDS, ()),
		):
			with self.subTest(layer=module.__name__), \
				mock.patch.object(later_world_import, "open_variant", lambda *args: contextlib.nullcontext("variant")), \
				mock.patch.object(later_world_import, "add_map_world", return_value={"enabled": True}) as add_world, \
				mock.patch.object(later_npc_kinds, "stage_npc_kinds", return_value={"characters": {}}) as stage:
				add("n", "o", v1696_root="r")
				build_kinds = add_world.call_args.kwargs["build_kinds"]
				build_kinds({"prior": True}, "resolved-root")
				spec, variant, root, codes, prior = stage.call_args.args
				self.assertIs(spec, module.SPEC)
				self.assertEqual((variant, root, prior), ("variant", "resolved-root", {"prior": True}))
				self.assertEqual(codes, kinds)
				self.assertEqual(stage.call_args.kwargs.get("extra_skills", ()), skills)

	def test_the_arena_layer_stands_every_flag_kind(self):
		# The server's Flag kinds (battlearena.FlagKindCodenames) and the
		# officers must all be staged, or the client cannot draw them.
		for code in (
			"NPC_BATTLE_ARENA_MANAGER", "NPC_BATTLE_ARENA_EXCHANGER", "NPC_BATTLE_ARENA_FLAGWAR_FLAG",
			"NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_BLUE", "NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_BLUE",
			"NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_RED", "NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_RED",
			"NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_WHITE", "NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_WHITE",
		):
			self.assertIn(code, arena.NPC_KINDS)
		self.assertIn("NPC_BATTLE_ARENA_BOX", styria.NPC_KINDS)


# ================
# LayerSkillTest
# ================
class LayerSkillTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A native client holding the native event buff (its row, its name,
	# its effect rows), a variant over it, and a fake v1.696 root whose
	# skilldata carries the carrier buff and a decoy, with the effect rows
	# in the split tables (a disabled copy of each among them) and
	# skilleffect.txt a lone "0". The variant closes with the test, before
	# its scratch folder goes.
	# ================
	def fixture(self):
		base = Path(self.enterContext(tempfile.TemporaryDirectory()))
		v1696 = base / "v1696"
		v1696.mkdir()
		native = pk2_fixture.native_client(base / "client" / "native", pk2_fixture.text_files({
			"characterdata.txt": utf16([["characterdata_5000.txt"]]),
			"characterdata_5000.txt": utf16([]),
			"skilldata.txt": utf16([["skilldata_35000.txt"]]),
			"skilldata_35000.txt": utf16([skill_row(30611, "SKILL_EVENT_FLAG_GET_01", EVENT_BUFF_BASE)]),
			"textdataname.txt": utf16([["1", "SN_SKILL_EVENT_FLAG_BUFF", "flag"]]),
			"npcchat.txt": utf16([]),
			"skilleffect.txt": utf16([
				["#section", "characterInfo"],
				["#section", "skillaniset2"], ["1", "flag", EVENT_BUFF_BASE] + aniset_cells() + [""],
				["#section", "skilleffectset"], ["flag", EVENT_BUFF_BASE] + effect_set_cells() + [""]]),
		}))
		variant = game_tree.variant_tree(native, base / "output")
		self.addCleanup(variant.close)
		media = {
			"characterdata.txt": utf16([]),
			"characterinfo.txt": utf16([]),
			"textdata_object.txt": utf16([]),
			"npcchat.txt": utf16([]),
			"skilldata.txt": utf16([["skilldata_31300.txt"]]),
			"skilldata_31300.txt": utf16([skill_row(31201, FLAG_BUFF, FLAG_BUFF_BASE),
				skill_row(31202, "SKILL_DECOY_01", "SKILL_DECOY")]),
			"skilleffect.txt": utf16([["0"]]),
			"skillaniset.txt": utf16([["Skillaniset_2300.txt"]]),
			"skillaniset_2300.txt": utf16([later_aniset("1", 2229, EVENT_BUFF_BASE), later_aniset("1", 2230, FLAG_BUFF_BASE),
				later_aniset("0", 2231, FLAG_BUFF_BASE), later_aniset("1", 2232, "SKILL_DECOY")]),
			"skilleffectset.txt": utf16([["Skilleffectset_5200.txt"]]),
			"skilleffectset_5200.txt": utf16([later_effect_set("1", 5126, EVENT_BUFF_BASE),
				later_effect_set("1", 5127, FLAG_BUFF_BASE), later_effect_set("0", 5128, FLAG_BUFF_BASE),
				later_effect_set("1", 5129, "SKILL_DECOY")]),
		}
		(v1696 / "Media.pk2").write_bytes(archive_bytes(media))
		return v1696, variant

	# ================
	# stage
	# ================
	def stage(self, v1696, variant, prior):
		return later_npc_kinds.stage_npc_kinds(arena.SPEC, variant, v1696, (), prior, extra_skills=arena.FLAG_SKILLS)

	def test_the_arena_stages_its_carrier_buff_and_its_effect_rows(self):
		v1696, variant = self.fixture()
		staged = self.stage(v1696, variant, {})
		shard = tables.table_rows(variant.read(text(arena.SKILL_SHARD)))
		self.assertEqual([row[3] for row in shard], [FLAG_BUFF])
		# The later row as authored, on an id of the tree's own.
		expected = skill_row(31201, FLAG_BUFF, FLAG_BUFF_BASE)
		self.assertEqual(shard[0][:1] + shard[0][2:], expected[:1] + expected[2:])
		self.assertNotEqual(shard[0][1], "30611")
		self.assertEqual(staged["skills"], {FLAG_BUFF: int(shard[0][1])})
		manifest = [row[0] for row in tables.table_rows(variant.read(text("skilldata.txt")))]
		self.assertEqual(manifest, ["skilldata_35000.txt", arena.SKILL_SHARD])
		# Both effect halves in the v1.150 layout, under the buff's basic
		# code, beside the native rows (the later rows keep their own
		# cells, without the native rows' trailing one); the disabled
		# copies and the decoy stay out.
		effect = variant.read(text("skilleffect.txt"))
		self.assertEqual(section_rows(effect, "skillaniset2"), [
			["1", "flag", EVENT_BUFF_BASE] + aniset_cells() + [""],
			["1", "flag", FLAG_BUFF_BASE] + aniset_cells()])
		self.assertEqual(section_rows(effect, "skilleffectset"), [
			["flag", EVENT_BUFF_BASE] + effect_set_cells() + [""],
			["flag", FLAG_BUFF_BASE] + effect_set_cells()])
		self.assertEqual(staged["effectBases"], [FLAG_BUFF_BASE])
		# A rebuild over its own marker writes each row once, on its id.
		again = self.stage(v1696, variant, staged)
		self.assertEqual(again["skills"], staged["skills"])
		effect = variant.read(text("skilleffect.txt"))
		self.assertEqual(len(section_rows(effect, "skillaniset2")), 2)
		self.assertEqual(len(section_rows(effect, "skilleffectset")), 2)

	def test_the_off_reap_removes_the_carrier_buff_and_its_effect_rows(self):
		v1696, variant = self.fixture()
		effect = variant.read(text("skilleffect.txt"))
		native = {name: section_rows(effect, name) for name in ("skillaniset2", "skilleffectset")}
		staged = self.stage(v1696, variant, {})
		later_world_import.reap_monsters(arena.SPEC, variant, staged)
		self.assertFalse(variant.exists(text(arena.SKILL_SHARD)))
		manifest = [row[0] for row in tables.table_rows(variant.read(text("skilldata.txt")))]
		self.assertEqual(manifest, ["skilldata_35000.txt"])
		effect = variant.read(text("skilleffect.txt"))
		for name, rows in native.items():
			self.assertEqual(section_rows(effect, name), rows)

	def test_a_later_client_without_the_buff_refuses_by_name(self):
		v1696, variant = self.fixture()
		with self.assertRaisesRegex(ValueError, "SKILL_BATTLE_ARENA_MISSING_01"):
			later_npc_kinds.stage_npc_kinds(arena.SPEC, variant, v1696, (), {},
				extra_skills=("SKILL_BATTLE_ARENA_MISSING_01",))


if __name__ == "__main__":
	unittest.main()
