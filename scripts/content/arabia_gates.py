"""
===========================================================================

arabia_gates.py - the Arabia gate chain, projected for v1.150

PORT-ONLY, NOT NATIVE. Used by arabia_import.py (SRO_ARABIA).

The source authors Baghdad's own portal network, the Kirk portal and
four more Arabia gates:

	portal   GATE_AR, the town Portal the shipped world's gates list
	         (below). Its building, STORE_AR_GATE, stands in the
	         source's teleportbuilding, and the map places the same
	         city portal model on it that the four Portals below name;
	city     the four Portals (GATE_AR_S/W/M/N, buildings
	         STORE_AR_GATE_S/W/M/N), each linked to the other three.
	         The map places their model (bagh_city_portal.bsr) at the
	         S, W and N buildings; M's building row names it itself;
	dungeon  the dungeon's start and end gates, both with their
	         buildings, and GATE_BAGH_TO_ARABIA_DUNGEON, the town-side
	         arrival the two lead back to (its building, 40489, is in
	         no teleportbuilding table: the later client never shipped
	         it), with the source's links town -> start, start -> town
	         and end -> town;
	kirk     GATE_KARK_TO_MONG and GATE_MONG_TO_KARK, the free
	         level-116 pair between Kirk and Phantom Desert, whose
	         field is an island: the portal is its only way in;
	town     GATE_TO_LAST_FIELD_IN_BAGHDAD, the town's own arrival,
	         whose departure stands in a later area this port does not
	         import (its building, 43990, is likewise absent
	         everywhere).

The shipped world reaches Baghdad through the source's own links, kept
as they stand: Hotan's gate (GATE_KT, fee 50000) and Alexandria's two
(GATE_SD1 and GATE_SD2, fee 10000 each) list the town Portal in both
directions, the entry on the source's level-116 condition (the return
carries none), which the merge clamps to the build's cap like every
imported gate's. Authored at import, and recorded here:

	entry    Jangan's own gate (GATE_CH) lists Baghdad, the town
	         arrival, among its destinations, and every city Portal
	         lists Jangan back. No second gate stands in Jangan: a
	         building beside STORE_CH_GATE overlapped it, so a click on
	         the gate opened a Baghdad-only menu and hid every native
	         destination;
	arrivals the two town arrivals keep their source rows with no
	         building (0, as the native arrival-only rows such as
	         GATE_JINSI_IN): the buildings the source names are
	         absent, and a building authored in their place had no
	         model, so it stood as an invisible click target;
	dungeon  every city Portal lists the dungeon's start gate on the
	         source's town -> start link, which the town arrival can no
	         longer offer; its level condition (121) and the Jangan
	         pair's (the same link's) clamp through the merge like
	         every imported gate's.
	hideout  the boss lair's own chain stands as authored too:
	         GATE_MONG_TO_BOSS at the field-02 mound (a field gate with
	         its building, world 1) and GATE_BOSS_TO_MONG on the
	         template's doorstep (world 113), linked both ways on the
	         source's level-121 condition. The pair prepares only
	         while the import stages the lair (its nests are in the
	         extraction, arabia_import.py); a run without them authors
	         the chain exactly as before. The server admits the exit's
	         world under SRO_BAGHDAD_DUNGEON and hides the pair, the
	         world-1 entry beside its exit, while that is off.

Every row names the world it names in the source: the dungeon pair
names world 112 (GROUP_ARABIA_DUNGEON, registered port-only while
SRO_BAGHDAD_DUNGEON is on, #4134), the hideout's exit world 113 (its
entry names the field's world 1), the rest world 1. The Jangan gate's
row and the entry anchors' ride in the prepared tables only, so the
merge maps each to the variant's own gate by code; none is one of
GATE_CODES and the merge never appends them. The later link rows carry
two trailing columns the v1.150 table has no place for; they sit
outside every condition triple the port evaluates, so rows project to
the native 21 columns and the merge's own condition rules
(variant_gates.translate_link) clamp or drop what it cannot evaluate.

Identities are the source's own unless one already stands in the
variant's tables, in which case all of them move above the used range
together, so a rebuild authors the same chain the marker recorded.

===========================================================================
"""
from cap110 import cap110_monsters as monsters
from variant import variant_gates

# The gate chain, by teleportdata code: the source's rows.
TOWN_GATE = "GATE_TO_LAST_FIELD_IN_BAGHDAD"
DUNGEON_TOWN_GATE = "GATE_BAGH_TO_ARABIA_DUNGEON"
DUNGEON_START_GATE = "GATE_ARABIA_DUNGEON_START"
DUNGEON_END_GATE = "GATE_ARABIA_DUNGEON_END"
CITY_GATES = ("GATE_AR_S", "GATE_AR_W", "GATE_AR_M", "GATE_AR_N")
# Baghdad's own Portal, the arrival the shipped world's gates list.
BAGHDAD_GATE = "GATE_AR"
# The Kirk portal: the pair the source links both ways (free, level 116),
# and the only way into Phantom Desert, whose field is an island.
KIRK_GATES = ("GATE_KARK_TO_MONG", "GATE_MONG_TO_KARK")
# The Kalia hideout's own chain (#4134): the field-02 mound's portal
# and the one on the template's doorstep, linked both ways by the
# source. They import only while the extraction carries the lair's
# nests (the ground staging's posture in arabia_import.py).
HIDEOUT_ENTRY_GATE = "GATE_MONG_TO_BOSS"
HIDEOUT_EXIT_GATE = "GATE_BOSS_TO_MONG"
HIDEOUT_GATES = (HIDEOUT_ENTRY_GATE, HIDEOUT_EXIT_GATE)
# The arrivals whose source buildings no client ships.
ARRIVAL_GATES = (DUNGEON_TOWN_GATE, TOWN_GATE)
# The shipped world's gates that list Baghdad: their later rows ride in
# the prepared teleportdata only, so the merge maps each to the variant's
# own gate by code. GATE_KT is native; GATE_SD1 and GATE_SD2 exist only
# while the Alexandria layer is on, and a link whose anchor the variant
# does not carry is dropped by the merge.
ENTRY_ANCHORS = ("GATE_KT", "GATE_SD1", "GATE_SD2")
SOURCE_GATES = (
	(DUNGEON_START_GATE, DUNGEON_END_GATE, DUNGEON_TOWN_GATE, TOWN_GATE) + CITY_GATES
	+ KIRK_GATES + (BAGHDAD_GATE,)
)
GATE_CODES = SOURCE_GATES
# The building column of an arrival-only gate (native GATE_JINSI_IN).
NO_BUILDING = "0"
# The native gate that lists Baghdad (Jangan's).
ANCHOR_GATE = "GATE_CH"
TELEPORT_COLUMNS = 13
BUILDING_COLUMNS = 58
# The model column of a teleportbuilding row (the v1.696 rows carry the
# .bsr a gate building shows: 40794's is quest\teleport01.bsr; "xxx" is
# the placeholder of a gate the map places its own model on).
BUILDING_MODEL_COLUMN = 52
LINK_COLUMNS = 21


# ================
# renumbered
#
# {source id: variant id}: the source's own identities, or all of them
# moved above the used range together when one already stands.
# ================
def renumbered(source_ids, current_ids):
	if not set(source_ids) & set(current_ids):
		return {identity: identity for identity in source_ids}
	base = max([int(i) for i in current_ids if i.isdigit()] + [0]) + 1
	return {identity: str(base + at) for at, identity in enumerate(source_ids)}


# ================
# renumbered_buildings
#
# renumbered for gate building rows, by the gate imports' one rule
# (variant_gates.building_identities): a pinned code keeps its released
# id, a free source id keeps itself, any other moves under the limit.
# ================
def renumbered_buildings(rows, taken_ids):
	return variant_gates.building_identities(rows, {int(i) for i in taken_ids if i.isdigit()})


# ================
# building_model_seeds
#
# The resource-closure seeds the gate buildings name: their model column
# holds a .bsr under res/ (the Kirk portal's and the hideout pair's
# quest\teleport01.bsr ships only in the v1.696 Data.pk2, so its meshes
# and material ride the closure with them), a placeholder (xxx/XXX) or
# nothing. Returns the res/ paths, forward-slashed as every seed is.
# ================
def building_model_seeds(building_rows):
	seeds = set()
	for row in building_rows:
		if len(row) <= BUILDING_MODEL_COLUMN:
			continue
		model = row[BUILDING_MODEL_COLUMN].strip()
		if model in ("", "xxx", "XXX"):
			continue
		seeds.add("res/" + model.replace("\\", "/"))
	return seeds


# ================
# prepare_gates
#
# The gate tables this import feeds merge_gate_tables, and its codes.
# later holds the v1.696 teleportdata/teleportbuilding/teleportlink row
# lists and its textdata_object raw bytes; native_data is the v1.150
# teleportdata the Jangan gate is read from; current_ids and current_building_ids are the identities the variant's
# tables already use (the source identities stand unless one collides).
# hideout adds the lair's own two gates (their buildings and links
# stand in the same source tables), prepared only while the
# extraction carries the lair's nests.
# Returns (tables, codes) with tables mapping the three table names and
# "text" to encoded bytes, ready for variant_gates.merge_gate_tables.
# ================
def prepare_gates(later, native_data, current_ids, current_building_ids, hideout=False):
	wanted = SOURCE_GATES + (HIDEOUT_GATES if hideout else ())
	data_by_code = {row[2]: row for row in later["teleportdata.txt"] if len(row) >= TELEPORT_COLUMNS}
	missing = [code for code in wanted if code not in data_by_code]
	if missing:
		raise ValueError(f"v1.696 teleportdata lacks the Arabia gates: {missing}")
	missing_anchors = [code for code in ENTRY_ANCHORS if code not in data_by_code]
	if missing_anchors:
		raise ValueError(f"v1.696 teleportdata lacks Baghdad's entry anchors: {missing_anchors}")
	buildings_by_id = {row[1]: row for row in later["teleportbuilding.txt"] if len(row) >= BUILDING_COLUMNS}

	anchor = next((list(row) for row in native_data if len(row) >= TELEPORT_COLUMNS and row[2] == ANCHOR_GATE), None)
	if anchor is None:
		raise ValueError(f"native teleportdata has no {ANCHOR_GATE} to list Baghdad on")

	source_data = [data_by_code[code] for code in wanted]
	built = [row for row in source_data if row[2] not in ARRIVAL_GATES]
	unshipped = [row[2] for row in built if row[3] not in buildings_by_id]
	if unshipped:
		raise ValueError(f"v1.696 teleportbuilding lacks the buildings of the Arabia gates: {unshipped}")

	teleport_ids = renumbered([row[1] for row in source_data], current_ids)
	building_ids = renumbered_buildings([buildings_by_id[row[3]] for row in built], current_building_ids)

	# The entry anchors keep their later ids in the prepared table (the
	# merge maps each to the variant's own gate by code), so an id an
	# imported gate took, or Jangan's anchor row's, would make it read two
	# codes as one: refused by code.
	entry_ids = {code: data_by_code[code][1] for code in ENTRY_ANCHORS}
	taken_ids = set(teleport_ids.values()) | {anchor[1]}
	for code in ENTRY_ANCHORS:
		if entry_ids[code] in taken_ids:
			raise ValueError(f"v1.696 entry anchor {code} reuses teleport id {entry_ids[code]}")
		taken_ids.add(entry_ids[code])

	data_rows, building_rows = [], []
	for row in source_data:
		row = list(row)
		source_building = row[3]
		row[1] = teleport_ids[row[1]]
		if row[2] in ARRIVAL_GATES:
			row[3] = NO_BUILDING
		else:
			row[3] = building_ids[source_building]
			building = list(buildings_by_id[source_building])
			building[1] = row[3]
			building_rows.append(building)
		data_rows.append(row)
	# The anchors' later rows ride along unmapped: the merge needs each by
	# code to stamp its variant id on that anchor's links. None is in the
	# returned codes, so none is ever appended to the output.
	data_rows += [list(data_by_code[code][:TELEPORT_COLUMNS]) for code in ENTRY_ANCHORS]

	# Links: the source's own among the imported gates, but none out of
	# an arrival (no building stands there to click), then the authored
	# ones on the source's town -> start link: Jangan <-> the town
	# arrival, and every city Portal to Jangan and the dungeon's start.
	# The source's town-arrival links name a gate of an area this port
	# does not import, so the merge would drop them anyway; they are
	# left out here instead.
	kept_ids = set(teleport_ids)
	arrival_ids = {data_by_code[code][1] for code in ARRIVAL_GATES}
	link_rows = []
	for row in later["teleportlink.txt"]:
		if len(row) < LINK_COLUMNS or row[1] not in kept_ids or row[2] not in kept_ids or row[1] in arrival_ids:
			continue
		row = list(row[:LINK_COLUMNS])
		row[1], row[2] = teleport_ids[row[1]], teleport_ids[row[2]]
		link_rows.append(row)
	# The native entries: the source's own links between an entry anchor
	# and the town Portal, both directions. Only the Portal's end
	# translates; the anchor's keeps its later id. A link whose anchor the
	# variant does not carry (Alexandria off) is dropped by the merge,
	# which needs the far end in its native codes.
	baghdad = data_by_code[BAGHDAD_GATE][1]
	anchor_ids = set(entry_ids.values())
	for row in later["teleportlink.txt"]:
		if len(row) < LINK_COLUMNS or baghdad not in (row[1], row[2]):
			continue
		if (row[2] if row[1] == baghdad else row[1]) not in anchor_ids:
			continue
		row = list(row[:LINK_COLUMNS])
		if row[1] == baghdad:
			row[1] = teleport_ids[baghdad]
		else:
			row[2] = teleport_ids[baghdad]
		link_rows.append(row)
	entry = next((list(row[:LINK_COLUMNS]) for row in later["teleportlink.txt"]
		if len(row) >= LINK_COLUMNS and row[1] == data_by_code[DUNGEON_TOWN_GATE][1]
		and row[2] == data_by_code[DUNGEON_START_GATE][1]), None)
	if entry is None:
		raise ValueError("v1.696 teleportlink has no link from Baghdad into the Arabia dungeon")

	def gate_id(code):
		return teleport_ids[data_by_code[code][1]]

	authored = [(anchor[1], gate_id(TOWN_GATE))]
	for code in CITY_GATES:
		authored += [(gate_id(code), anchor[1]), (gate_id(code), gate_id(DUNGEON_START_GATE))]
	pairs = {(row[1], row[2]) for row in link_rows}
	for pair in authored:
		if pair in pairs:
			continue
		row = list(entry)
		row[1], row[2] = pair
		link_rows.append(row)
		pairs.add(pair)

	encoded = {
		# The anchor row maps the pair's native end by code (merge_gate_tables).
		"teleportdata.txt": monsters.encode_rows(data_rows + [anchor]),
		"teleportbuilding.txt": monsters.encode_rows(building_rows),
		"teleportlink.txt": monsters.encode_rows(link_rows),
		"text": later["text"],
	}
	return encoded, wanted
