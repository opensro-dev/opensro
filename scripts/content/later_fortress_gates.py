r"""
===========================================================================

later_fortress_gates.py - the teleports of a later client's fortress

A siege world is its own world: people enter it through the field gates
outside the fortress, land at the fortress gates behind them, and move or
revive inside it through the charge, glory and revival gates. The spec
(later_fortress_import.FortressSpec.gate_codes) names them; this joins
their teleportdata, teleportbuilding and teleportlink rows to the
variant's tables and takes exactly those out again on the off path.

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
from content import variant_tables
from variant import variant_gates

# The table a gate's name texts join.
NAME_TABLE = variant_gates.NATIVE_TEXT_FILE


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
# ================
def remove_gates(variant, owned):
	if not owned:
		return
	kept = gate_tables(variant, owned)
	for name in variant_gates.GATE_TABLES:
		game_path = variant_tables.text_path(name)
		if kept[name] != variant.read(game_path):
			variant.write(game_path, kept[name])


# ================
# stage_gates
#
# The gates join the teleport tables by the Alexandria merge's rules
# (merge_gate_tables): links renumbered by code, buildings moved off an
# id another object holds. Returns how many links joined.
# ================
def stage_gates(spec, variant, read, owned):
	if not owned:
		return 0
	current = gate_tables(variant, owned)
	taken = variant_gates.gate_building_taken(current[variant_gates.TELEPORT_BUILDING], variant, spec.character_shard, {})
	later = {name: read(name) for name in variant_gates.GATE_TABLES}
	later[variant_gates.TEXT_TABLE] = read(variant_gates.SOURCE_TEXT_FILE)
	merged, summary = variant_gates.merge_gate_tables(current, later, codes=spec.gate_codes,
		level_cap=variant_gates.gate_level_cap(), taken={int(identity) for identity in taken})
	if summary["texts"]:
		raise ValueError(f"{spec.label}: {summary['texts']} gate names are not in v1.150's {NAME_TABLE}")
	for name in variant_gates.GATE_TABLES:
		variant.write(variant_tables.text_path(name), merged[name])
	return summary["links"]
