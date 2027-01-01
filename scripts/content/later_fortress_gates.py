r"""
===========================================================================

later_fortress_gates.py - the teleports of a later client's fortress

A siege world is its own world: people enter it through the field gates
outside the fortress, land at the fortress gates behind them, and move or
revive inside it through the charge, glory and revival gates. The spec
(later_fortress_import.FortressSpec.gate_codes) names them; this joins
their teleportdata, teleportbuilding and teleportlink rows to the
variant's tables and takes exactly those out again on the off path.

A field gate stands in a region the port keeps from v1.150, and the
later client reshaped some of that land: Hotan's gates sit exactly on
v1.188's ground and up to 32 units off v1.150's. So a gate outside the
fortress keeps its height above the ground, not its authored height.

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
from content import later_sectors, variant_tables
from core import sro_pk2
from variant import variant_gates
from vsro import import_vsro_alexandria as tables

# The table a gate's name texts join.
NAME_TABLE = variant_gates.NATIVE_TEXT_FILE
# The archive the navmeshes ship in, as the variant's folder names it.
DATA_FOLDER = "Data"
# Where each table places a gate: its region, then x, height and z. A
# building's row holds one more column between the region and x.
PLACE_COLUMNS = {variant_gates.TELEPORT_DATA: (5, 6, 7, 8), variant_gates.TELEPORT_BUILDING: (41, 43, 44, 45)}


# ================
# gate_source
#
# The spec's gates and the codenames of the buildings they stand on, as
# the source names them: what the marker owns of the teleport tables.
# ================
def gate_source(spec, read):
	if not spec.gate_codes:
		return {}
	rows = variant_gates.by_column(read(variant_gates.TELEPORT_DATA), variant_gates.TELEPORT_CODE_COLUMN)
	missing = [code for code in spec.gate_codes if code not in rows]
	if missing:
		raise ValueError(f"{spec.source_label} teleportdata has no gate {', '.join(missing)}")
	stand_on = {rows[code][variant_gates.TELEPORT_BUILDING_COLUMN] for code in spec.gate_codes}
	buildings = variant_gates.by_column(read(variant_gates.TELEPORT_BUILDING), variant_gates.OBJECT_ID_COLUMN)
	unbuilt = sorted(stand_on - set(buildings))
	if unbuilt:
		raise ValueError(f"{spec.source_label} teleportbuilding has no row {', '.join(unbuilt)}")
	return {"codes": list(spec.gate_codes),
		"buildings": sorted(buildings[identity][variant_gates.OBJECT_CODE_COLUMN] for identity in stand_on)}


# ================
# gate_tables
#
# The variant's teleport tables and gate names as they stand, without
# the gates owned (gate_source's record) names.
# ================
def gate_tables(variant, owned):
	current = {name: variant.read(variant_tables.text_path(name)) for name in variant_gates.GATE_TABLES}
	current[variant_gates.TEXT_TABLE] = variant.read(variant_tables.text_path(NAME_TABLE))
	return variant_gates.without_gates(current, set(owned["codes"]), set(owned["buildings"]))


# ================
# remove_gates
#
# The off path of the gates. Their names stay: v1.150 ships them.
# teleportdata goes last: the buildings and links are found through its
# rows, so a run that stops partway leaves the next one all it needs.
# ================
def remove_gates(variant, owned):
	if not owned:
		return
	kept = gate_tables(variant, owned)
	for name in reversed(variant_gates.GATE_TABLES):
		game_path = variant_tables.text_path(name)
		if kept[name] != variant.read(game_path):
			variant.write(game_path, kept[name])


# ================
# seated_rows
#
# The source rows of one table with the gates of owned moved by what the
# ground under them differs between the two clients. grounds gives a
# region's (source navmesh, variant navmesh), or None for a region the
# fortress brings along itself.
# ================
def seated_rows(name, rows, owned, grounds):
	region_column, x_column, height_column, z_column = PLACE_COLUMNS[name]
	out = []
	for row in rows:
		pair = grounds(int(row[region_column])) if row[variant_gates.OBJECT_CODE_COLUMN] in owned else None
		if pair is None:
			out.append(row)
			continue
		at = float(row[x_column]), float(row[z_column])
		theirs, ours = (later_sectors.nvm_ground_height(navmesh, *at) for navmesh in pair)
		seated = list(row)
		seated[height_column] = str(round(float(row[height_column]) + ours - theirs))
		out.append(seated)
	return out


# ================
# region_grounds
#
# seated_rows' grounds for a fortress that brings regions along.
# ================
def region_grounds(variant, data_archive, regions):
	def grounds(region):
		if region in regions:
			return None
		path = tables.navmesh_path(*later_sectors.region_sectors([region])[0])
		return sro_pk2.payload(data_archive.data, data_archive.index[path]), variant.read(f"{DATA_FOLDER}/{path}")
	return grounds


# ================
# stage_gates
#
# The gates join the teleport tables by the Alexandria merge's rules
# (merge_gate_tables): links renumbered by code, buildings moved off an
# id another object holds. Returns how many links joined.
# ================
def stage_gates(spec, variant, read, owned, grounds):
	if not owned:
		return 0
	current = gate_tables(variant, owned)
	taken = variant_gates.gate_building_taken(current[variant_gates.TELEPORT_BUILDING], variant, spec.character_shard, {})
	later = {name: read(name) for name in variant_gates.GATE_TABLES}
	for name, held in ((variant_gates.TELEPORT_DATA, "codes"), (variant_gates.TELEPORT_BUILDING, "buildings")):
		later[name] = variant_tables.encode_rows(seated_rows(name, tables.table_rows(later[name]), set(owned[held]), grounds))
	later[variant_gates.TEXT_TABLE] = read(variant_gates.SOURCE_TEXT_FILE)
	merged, summary = variant_gates.merge_gate_tables(current, later, codes=spec.gate_codes,
		level_cap=variant_gates.gate_level_cap(), taken={int(identity) for identity in taken})
	if summary["texts"]:
		raise ValueError(f"{spec.label}: {summary['texts']} gate names are not in v1.150's {NAME_TABLE}")
	for name in variant_gates.GATE_TABLES:
		variant.write(variant_tables.text_path(name), merged[name])
	return summary["links"]
