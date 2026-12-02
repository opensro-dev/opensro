"""
===========================================================================
test_arabia_gates.py - the Arabia gate chain's projection rules.

The unit half of the Arabia import's tests: prepare_gates projects the
v1.696 teleportdata, teleportbuilding and teleportlink rows the source
authors (the Baghdad Portal, the Kirk portal, the dungeon chain, the
hideout pair) and the rows of the shipped world's gates that list Baghdad,
and the building models it names seed the resource closure. The
integration half is test_arabia_import.py, which imports the fixtures
below.

PORT-ONLY, NOT NATIVE: SRO_ARABIA.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import unittest  # noqa: E402

from content import arabia_gates as gates  # noqa: E402
from cap110 import cap110_monsters as monsters  # noqa: E402
from vsro import import_vsro_alexandria as tables  # noqa: E402
from variant import variant_gates  # noqa: E402


# Jangan's native gate, which lists Baghdad among its destinations.
NATIVE_GATE_DATA = [["1", "1", "GATE_CH", "2094", "SN_ZONE_CH", "25000", "969", "0", "1369", "0", "0", "0", "1"]]


# Baghdad's own Portals: (teleport id, code, building id, name key).
CITY_GATES = [
	("239", "GATE_AR_M", "40790", "SN_NPC_AR_GATE_04"),
	("240", "GATE_AR_N", "40791", "SN_NPC_AR_GATE_02"),
	("241", "GATE_AR_W", "40792", "SN_NPC_AR_GATE_01"),
	("242", "GATE_AR_S", "40793", "SN_NPC_AR_GATE_03"),
]


# The shipped world's gates that list Baghdad: the source's own rows of
# Hotan's gate and Alexandria's two, with the fee each one's link into
# the Baghdad Portal carries. The entry carries the source's level-116
# condition; the Portal's return link carries none.
ENTRY_ANCHOR_ROWS = [
	["1", "5", "GATE_KT", "2096", "SN_ZONE_22003", "23687", "1138", "250", "153", "250", "1", "0", "1"],
	["1", "175", "GATE_SD1", "26995", "SN_ZONE_21836_15", "23088", "663", "863", "526", "50", "1", "0", "1"],
	["1", "176", "GATE_SD2", "26996", "SN_ZONE_21836_16", "23603", "111", "1537", "524", "50", "1", "0", "1"],
]
ENTRY_FEES = {"GATE_KT": "50000", "GATE_SD1": "10000", "GATE_SD2": "10000"}


# ================
# teleport_link
#
# One v1.696 teleportlink row: the native 21 columns, then the source's
# two trailing ones. A level condition is kind 1 (column 6) with its
# floor and ceiling in columns 7-8; a row without one carries a zero
# condition count (column 5) and zeros through the triple.
# ================
def teleport_link(source, target, fee, level_min=None):
	row = ["1", source, target, fee, "0", "0"] + ["0"] * 17
	if level_min is not None:
		row[5], row[6], row[7], row[8] = "1", "1", level_min, "999"
	return row


# ================
# gate_tables
#
# The source's rows for the gate chain: teleportdata, teleportbuilding and
# teleportlink. The Kirk portal's and the hideout pair's buildings name
# the quest\teleport01.bsr only the v1.696 Data.pk2 ships; the Baghdad
# Portal's carries the placeholder (the map places its model itself).
# ================
def gate_tables():
	def building(identity, code, name, region, x, y, z, model="xxx"):
		row = ["0"] * gates.BUILDING_COLUMNS
		row[0], row[1], row[2], row[5] = "1", identity, code, name
		row[gates.BUILDING_MODEL_COLUMN] = model
		row[41], row[43], row[44], row[45] = region, x, y, z
		return row

	data = [
		["1", "246", "GATE_ARABIA_DUNGEON_START", "40797", "SN_NPC_AR_DSTARTPORTAL", "23378", "1577", "-430", "1105", "0", "0", "0", "112"],
		["1", "247", "GATE_ARABIA_DUNGEON_END", "40798", "SN_NPC_AR_DSTARTPORTAL", "23891", "959", "-236", "527", "0", "0", "0", "112"],
		["1", "249", "GATE_BAGH_TO_ARABIA_DUNGEON", "40489", "SN_NPC_AR_KAREMPORTAL", "22106", "443", "-432", "1529", "0", "0", "0", "1"],
		["1", "353", "GATE_TO_LAST_FIELD_IN_BAGHDAD", "43990", "SN_ZONE_22010", "22106", "1579", "-433", "1738", "0", "0", "0", "1"],
		["1", "245", "GATE_MONG_TO_BOSS", "40796", "SN_STORE_MONGPORTAL", "18769", "961", "-341", "574", "0", "0", "0", "1"],
		["1", "248", "GATE_BOSS_TO_MONG", "40799", "SN_STORE_BOSSPORTAL", "-32743", "0", "7", "360", "0", "0", "0", "113"],
		["1", "238", "GATE_AR", "40789", "SN_GATE_AR", "22618", "1075", "-236", "323", "50", "1", "0", "1"],
		["1", "243", "GATE_KARK_TO_MONG", "40794", "SN_STORE_KARKPORTAL", "22101", "750", "0", "300", "50", "0", "0", "1"],
		["1", "244", "GATE_MONG_TO_KARK", "40795", "SN_STORE_MONGPORTAL", "20815", "332", "229", "514", "50", "0", "0", "1"],
	] + [["1", identity, code, building_id, name, "22106", "1316", "-432", "832", "0", "0", "0", "1"]
		for identity, code, building_id, name in CITY_GATES] + [list(row) for row in ENTRY_ANCHOR_ROWS]
	buildings = [
		building("40797", "STORE_ARABIA_DUNGEON_START_GATE", "SN_STORE_ARABIA_DUNGEON_START_GATE", "23378", "1589", "-430", "1200"),
		building("40798", "STORE_ARABIA_DUNGEON_END_GATE", "SN_STORE_ARABIA_DUNGEON_END_GATE", "23891", "1012", "-236", "606"),
		building("40796", "STORE_MONG_TO_BOSS_GATE", "SN_STORE_MONG_TO_BOSS_GATE", "18769", "961", "-341", "574", "quest\\teleport01.bsr"),
		building("40799", "STORE_BOSS_TO_MONG_GATE", "SN_STORE_BOSS_TO_MONG_GATE", "-32743", "0", "7", "360"),
		building("40789", "STORE_AR_GATE", "SN_STORE_AR_GATE", "22618", "1075", "-236", "323"),
		building("40794", "STORE_KARK_TO_MONG_GATE", "SN_STORE_KARKPORTAL", "22101", "750", "0", "300", "quest\\teleport01.bsr"),
		building("40795", "STORE_MONG_TO_KARK_GATE", "SN_STORE_MONGPORTAL", "20815", "332", "229", "514", "quest\\teleport01.bsr"),
	] + [building(building_id, "STORE_AR_GATE" + code[7:], "SN_STORE_AR_GATE" + code[7:], "22106", "1224", "-432", "767")
		for _identity, code, building_id, _name in CITY_GATES]
	link = teleport_link("249", "246", "0", "121")
	links = [link, ["1", "246", "249"] + link[3:], ["1", "247", "249"] + link[3:],
		["1", "245", "248"] + link[3:], ["1", "248", "245"] + link[3:]]
	# The Kirk portal, both ways, on the source's level-116 condition.
	links += [teleport_link("243", "244", "0", "116"), teleport_link("244", "243", "0", "116")]
	# The native entries: each anchor to the Baghdad Portal on the
	# source's level-116 condition, and back with no condition at all.
	for anchor in ENTRY_ANCHOR_ROWS:
		links += [teleport_link(anchor[1], "238", ENTRY_FEES[anchor[2]], "116"),
			teleport_link("238", anchor[1], ENTRY_FEES[anchor[2]])]
	# The city network: every Portal to the other three, condition-free.
	city_ids = [identity for identity, _code, _building, _name in CITY_GATES]
	links += [teleport_link(a, b, "0") for a in city_ids for b in city_ids if a != b]
	return data, buildings, links


class ArabiaGatesTest(unittest.TestCase):
	# ================
	# test_building_models_are_closure_seeds
	#
	# The Kirk portal's and the hideout pair's buildings name
	# quest\teleport01.bsr, which ships only in the v1.696 Data.pk2: the
	# import seeds the resource closure with it. A gate the map dresses
	# itself (the Baghdad Portal's "xxx") seeds nothing.
	# ================
	def test_building_models_are_closure_seeds(self):
		self.assertEqual(gates.BUILDING_MODEL_COLUMN, 52)
		_, buildings, _ = gate_tables()
		self.assertEqual(gates.building_model_seeds(buildings), {"res/quest/teleport01.bsr"})
		rows = [["0"] * gates.BUILDING_COLUMNS for _identity in range(3)]
		rows[0][gates.BUILDING_MODEL_COLUMN] = "quest\\teleport01.bsr"
		rows[1][gates.BUILDING_MODEL_COLUMN] = "xxx"
		rows[2][gates.BUILDING_MODEL_COLUMN] = "XXX"
		self.assertEqual(gates.building_model_seeds(rows), {"res/quest/teleport01.bsr"})

	# ================
	# test_prepare_gates_authors_the_chain
	# ================
	def test_prepare_gates_authors_the_chain(self):
		data, buildings, links = gate_tables()
		later = {"teleportdata.txt": data, "teleportbuilding.txt": buildings,
			"teleportlink.txt": links, "text": b""}
		encoded, codes = gates.prepare_gates(later, NATIVE_GATE_DATA, {"1"}, {"2094"})
		self.assertEqual(codes, gates.GATE_CODES)
		rows = {row[2]: row for row in tables.table_rows(encoded["teleportdata.txt"])}
		# Baghdad is a destination of Jangan's own gate: no second
		# gate or building stands in Jangan to cover it.
		self.assertNotIn("GATE_CH", codes)
		jangan = rows["GATE_CH"]
		self.assertEqual(jangan, NATIVE_GATE_DATA[0])
		self.assertEqual(rows["GATE_ARABIA_DUNGEON_START"][12], "112")
		self.assertEqual(rows["GATE_ARABIA_DUNGEON_END"][12], "112")
		self.assertEqual(rows["GATE_BAGH_TO_ARABIA_DUNGEON"][12], "1")
		# The Baghdad Portal and the Kirk portal keep the source's own
		# rows and buildings.
		self.assertEqual((rows["GATE_AR"][3], rows["GATE_AR"][12]), ("40789", "1"))
		self.assertEqual((rows["GATE_KARK_TO_MONG"][3], rows["GATE_KARK_TO_MONG"][5]), ("40794", "22101"))
		self.assertEqual((rows["GATE_MONG_TO_KARK"][3], rows["GATE_MONG_TO_KARK"][5]), ("40795", "20815"))
		built = {row[2]: row for row in tables.table_rows(encoded["teleportbuilding.txt"])}
		self.assertFalse({row[41] for row in built.values()} & {"25000"})
		# The two town arrivals stand without a building: the ones
		# the source names were never shipped, and an authored one
		# had no model (an invisible click target, #3877).
		self.assertEqual(rows["GATE_TO_LAST_FIELD_IN_BAGHDAD"][3], "0")
		self.assertEqual(rows["GATE_BAGH_TO_ARABIA_DUNGEON"][3], "0")
		self.assertEqual(set(built), {"STORE_ARABIA_DUNGEON_START_GATE", "STORE_ARABIA_DUNGEON_END_GATE",
			"STORE_AR_GATE", "STORE_KARK_TO_MONG_GATE", "STORE_MONG_TO_KARK_GATE",
			"STORE_AR_GATE_M", "STORE_AR_GATE_N", "STORE_AR_GATE_W", "STORE_AR_GATE_S"})
		self.assertEqual(built["STORE_ARABIA_DUNGEON_START_GATE"][1], "40797")
		self.assertEqual(built["STORE_AR_GATE"][1], "40789")
		self.assertEqual(built["STORE_KARK_TO_MONG_GATE"][1], "40794")
		self.assertEqual(built["STORE_MONG_TO_KARK_GATE"][1], "40795")
		for _identity, code, building_id, _name in CITY_GATES:
			self.assertEqual(rows[code][3], building_id)
			self.assertEqual(built["STORE_AR_GATE" + code[7:]][1], building_id)
		link_rows = tables.table_rows(encoded["teleportlink.txt"])
		self.assertEqual({len(row) for row in link_rows}, {21})
		links = {(row[1], row[2]): row for row in link_rows}
		town = rows["GATE_TO_LAST_FIELD_IN_BAGHDAD"][1]
		arrival = rows["GATE_BAGH_TO_ARABIA_DUNGEON"][1]
		start = rows["GATE_ARABIA_DUNGEON_START"][1]
		# Jangan lists Baghdad; nothing leaves from an arrival.
		self.assertIn((jangan[1], town), links)
		self.assertFalse({pair for pair in links if pair[0] in (town, arrival)})
		# The dungeon's gates still lead back to the town arrival.
		self.assertIn((start, arrival), links)
		self.assertIn((rows["GATE_ARABIA_DUNGEON_END"][1], arrival), links)
		# Every Portal lists the other three, Jangan and the dungeon,
		# the last two on the source's level-121 entry link (column 7,
		# condition kind 1: before the merge's clamp).
		city = [rows[code][1] for _identity, code, _building, _name in CITY_GATES]
		for source in city:
			self.assertEqual({pair[1] for pair in links if pair[0] == source},
				{other for other in city if other != source} | {jangan[1], start})
			self.assertEqual(links[(source, start)][7], "121")
			self.assertEqual(links[(source, jangan[1])][7], "121")
		self.assertEqual(links[(city[0], city[1])][7], "0")

	# ================
	# test_prepare_gates_kirk_portal
	#
	# The Kirk portal stands as the source authored it: both ways, free,
	# on the source's level-116 condition, and the only entry the island
	# of Phantom Desert receives.
	# ================
	def test_prepare_gates_kirk_portal(self):
		data, buildings, links = gate_tables()
		later = {"teleportdata.txt": data, "teleportbuilding.txt": buildings,
			"teleportlink.txt": links, "text": b""}
		encoded, _codes = gates.prepare_gates(later, NATIVE_GATE_DATA, {"1"}, {"2094"})
		rows = {row[2]: row for row in tables.table_rows(encoded["teleportdata.txt"])}
		links = {(row[1], row[2]): row for row in tables.table_rows(encoded["teleportlink.txt"])}
		kirk, desert = rows["GATE_KARK_TO_MONG"][1], rows["GATE_MONG_TO_KARK"][1]
		self.assertEqual({pair[1] for pair in links if pair[0] == kirk}, {desert})
		self.assertEqual({pair[1] for pair in links if pair[0] == desert}, {kirk})
		self.assertEqual((links[(kirk, desert)][3], links[(desert, kirk)][3]), ("0", "0"))
		for pair in ((kirk, desert), (desert, kirk)):
			self.assertEqual(links[pair][6], str(variant_gates.LINK_KIND_LEVEL))
			self.assertEqual(links[pair][7], "116")

	# ================
	# test_prepare_gates_entry_anchors
	#
	# The native entries: the source's links between Hotan's/Alexandria's
	# gates and the Baghdad Portal ride in the prepared table, the anchors
	# under their later ids and the Portal under the variant's. The merge
	# maps each anchor to the variant's own gate by code - Hotan's stands
	# under another id here - drops the links of an anchor the variant
	# does not carry (Alexandria off), and clamps the level to the cap.
	# ================
	def test_prepare_gates_entry_anchors(self):
		data, buildings, links = gate_tables()
		later = {"teleportdata.txt": data, "teleportbuilding.txt": buildings,
			"teleportlink.txt": links, "text": b""}
		encoded, codes = gates.prepare_gates(later, NATIVE_GATE_DATA, {"1"}, {"2094"})
		prepared = {row[2]: row for row in tables.table_rows(encoded["teleportdata.txt"])}
		for anchor in ENTRY_ANCHOR_ROWS:
			self.assertEqual(prepared[anchor[2]], anchor)
		# The anchors are not gates this layer appends.
		self.assertFalse({anchor[2] for anchor in ENTRY_ANCHOR_ROWS} & set(codes))
		baghdad = prepared["GATE_AR"][1]
		pairs = {(row[1], row[2]): row for row in tables.table_rows(encoded["teleportlink.txt"])}
		for anchor in ENTRY_ANCHOR_ROWS:
			# The source's shape: the entry carries level 116, the Portal's
			# return link no condition at all.
			self.assertEqual(pairs[(anchor[1], baghdad)][3], ENTRY_FEES[anchor[2]])
			self.assertEqual(pairs[(anchor[1], baghdad)][6:9], ["1", "116", "999"])
			self.assertEqual(pairs[(baghdad, anchor[1])][3], ENTRY_FEES[anchor[2]])
			self.assertEqual(pairs[(baghdad, anchor[1])][6:9], ["0", "0", "0"])

		native = {
			"teleportdata.txt": monsters.encode_rows(NATIVE_GATE_DATA + [
				["1", "11", "GATE_KT", "2096", "SN_ZONE_KT", "23687", "1138", "250", "153", "250", "1", "0", "1"]]),
			"teleportbuilding.txt": monsters.encode_rows([["1", "2094", "STORE_CH_GATE"]]),
			"teleportlink.txt": monsters.encode_rows([]),
			"text": monsters.encode_rows([]),
		}
		merged, _summary = variant_gates.merge_gate_tables(native, encoded, codes=codes, level_cap=90)
		gates_out = {row[2]: row for row in tables.table_rows(merged["teleportdata.txt"])}
		links = {(row[1], row[2]): row for row in tables.table_rows(merged["teleportlink.txt"]) if len(row) > 2}
		# Hotan's own row is not appended again: the merge stamps its
		# native id on both link ends, clamping the entry's level 116.
		self.assertEqual(gates_out["GATE_KT"][1], "11")
		self.assertEqual(links[("11", baghdad)][3], ENTRY_FEES["GATE_KT"])
		self.assertEqual(links[("11", baghdad)][7], "90")
		self.assertEqual(links[(baghdad, "11")][3], ENTRY_FEES["GATE_KT"])
		self.assertEqual(links[(baghdad, "11")][7], "0")
		# Only the gates this layer appends join the merged table: Hotan
		# keeps its one native row, and Alexandria's two never arrive.
		appended = [row[2] for row in tables.table_rows(merged["teleportdata.txt"])]
		self.assertEqual(appended.count("GATE_KT"), 1)
		self.assertFalse({"GATE_SD1", "GATE_SD2"} & set(appended))
		# Alexandria is off: neither of its anchors is in the variant's
		# tables, so their links leave with them.
		self.assertFalse([pair for pair in links if "175" in pair or "176" in pair])
		# The Kirk portal stands as the source linked it, clamped too.
		kirk, desert = gates_out["GATE_KARK_TO_MONG"][1], gates_out["GATE_MONG_TO_KARK"][1]
		self.assertEqual((links[(kirk, desert)][7], links[(desert, kirk)][7]), ("90", "90"))

	# ================
	# test_prepare_gates_refuses_an_anchor_id_collision
	#
	# An entry anchor keeps its later id in the prepared table, so an id
	# an imported gate took, or Jangan's anchor row's, would make the
	# merge read two gates as one: refused by code.
	# ================
	def test_prepare_gates_refuses_an_anchor_id_collision(self):
		for taken in ("238", NATIVE_GATE_DATA[0][1]):
			data, buildings, links = gate_tables()
			next(row for row in data if row[2] == "GATE_KT")[1] = taken
			later = {"teleportdata.txt": data, "teleportbuilding.txt": buildings,
				"teleportlink.txt": links, "text": b""}
			with self.assertRaisesRegex(ValueError, "GATE_KT"):
				gates.prepare_gates(later, NATIVE_GATE_DATA, {"1"}, {"2094"})

	# ================
	# test_prepare_gates_refuses_unshipped_city_buildings
	# ================
	def test_prepare_gates_refuses_unshipped_city_buildings(self):
		data, buildings, links = gate_tables()
		later = {"teleportdata.txt": data, "teleportbuilding.txt": [row for row in buildings if row[1] != "40793"],
			"teleportlink.txt": links, "text": b""}
		with self.assertRaisesRegex(ValueError, "GATE_AR_S"):
			gates.prepare_gates(later, NATIVE_GATE_DATA, {"1"}, {"2094"})

	# ================
	# test_prepare_gates_hideout_chain
	#
	# The Kalia hideout's pair stands as the source authored it (the
	# field gate in world 1, its exit in world 113 with the region
	# spelled signed), linked both ways on the source's level-121
	# condition, and only while the import stages the lair: the
	# default preparation authors the chain exactly as before.
	# ================
	def test_prepare_gates_hideout_chain(self):
		data, buildings, links = gate_tables()
		later = {"teleportdata.txt": data, "teleportbuilding.txt": buildings,
			"teleportlink.txt": links, "text": b""}
		encoded, codes = gates.prepare_gates(later, NATIVE_GATE_DATA, {"1"}, {"2094"})
		self.assertEqual(codes, gates.GATE_CODES)
		self.assertNotIn("GATE_MONG_TO_BOSS",
			{row[2] for row in tables.table_rows(encoded["teleportdata.txt"])})

		encoded, codes = gates.prepare_gates(later, NATIVE_GATE_DATA, {"1"}, {"2094"}, hideout=True)
		self.assertEqual(codes, gates.GATE_CODES + gates.HIDEOUT_GATES)
		rows = {row[2]: row for row in tables.table_rows(encoded["teleportdata.txt"])}
		self.assertEqual((rows["GATE_MONG_TO_BOSS"][12], rows["GATE_MONG_TO_BOSS"][5]), ("1", "18769"))
		self.assertEqual((rows["GATE_BOSS_TO_MONG"][12], rows["GATE_BOSS_TO_MONG"][5]), ("113", "-32743"))
		built = {row[2] for row in tables.table_rows(encoded["teleportbuilding.txt"])}
		self.assertIn("STORE_MONG_TO_BOSS_GATE", built)
		self.assertIn("STORE_BOSS_TO_MONG_GATE", built)
		entry, exit_ = rows["GATE_MONG_TO_BOSS"][1], rows["GATE_BOSS_TO_MONG"][1]
		link_rows = {(row[1], row[2]): row for row in tables.table_rows(encoded["teleportlink.txt"])}
		self.assertEqual((link_rows[(entry, exit_)][7], link_rows[(exit_, entry)][7]), ("121", "121"))
		# Nothing authored leads into the lair from the city network:
		# the source's entry is a field gate, reached on foot.
		jangan = rows["GATE_CH"][1]
		self.assertFalse({pair for pair in link_rows if pair[1] == entry and pair[0] != exit_})

	# ================
	# test_prepare_gates_renumbers_on_collision
	#
	# A source identity the variant already uses moves the whole chain
	# above the used range together, and the entry anchors' links follow
	# the Portal's new id while their own end keeps the later id.
	# ================
	def test_prepare_gates_renumbers_on_collision(self):
		data, buildings, links = gate_tables()
		later = {"teleportdata.txt": data, "teleportbuilding.txt": buildings,
			"teleportlink.txt": links, "text": b""}
		encoded, _ = gates.prepare_gates(later, NATIVE_GATE_DATA, {"246"}, {"40797"})
		rows = tables.table_rows(encoded["teleportdata.txt"])
		self.assertNotIn("246", {row[1] for row in rows})
		self.assertNotIn("40797", {row[3] for row in rows})
		baghdad = {row[2]: row[1] for row in rows}["GATE_AR"]
		self.assertNotEqual(baghdad, "238")
		pairs = {(row[1], row[2]) for row in tables.table_rows(encoded["teleportlink.txt"]) if len(row) > 2}
		for anchor in ENTRY_ANCHOR_ROWS:
			self.assertIn((anchor[1], baghdad), pairs)
			self.assertIn((baghdad, anchor[1]), pairs)


if __name__ == "__main__":
	unittest.main()
