"""
===========================================================================

temple_trigger_import.py - the v1.188 Forgotten World in-world triggers

SRO_FORGOTTEN_WORLD_ENTRY (requires SRO_CAP110_TEMPLE) stages the trigger
definitions the server's in-world engine reads, the 52 gate event zones,
their 52 structure kinds and the notice texts their actions name
(forgotten-world-triggers-v1188.md claims 1, 4 and 5). It also stages the
two attendant NPC character rows, their names and models, and the
committed placements of the worlds' 132 attendants
(forgotten-world-attendants.md claim 1). Gates are placed by the v1.696
client's objectstring.ifo, the source the GOD regions merge already reads.

The switch off removes exactly what the marker records, on a reused tree
as for the entry layer. Nothing here runs without both switches.

===========================================================================
"""
import json
from contextlib import ExitStack
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from content import god_import
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import later_world_import
from avatars import mall_avatar_import as avatars
from content import nasrun_import as nasrun
from core import sro_pk2
from content import later_items_import as item_assets
from core.prepare_client_resources import write_atomically
from core.sro_paths import SCRIPTS_DATA, trees_overlap
from core import build_env  # noqa: E402

FLAG = "SRO_FORGOTTEN_WORLD_ENTRY"
MARKER = ".opensro-temple-triggers.json"
CHARACTER_SHARD = "characterdata_370000.txt"
SKILL_SHARD = "skilldata_370000.txt"
TRIGGER_FILE = "temple-triggers.json"
ATTENDANT_FILE = "temple-attendants.json"
ZONE_IFO = "Data_extracted/navmesh/objectstring.god.portonly.ifo"
TEXT_ROOT = later_world_import.TEXT_ROOT
SOURCE = SCRIPTS_DATA / "temple-trigger-source.json"
ATTENDANT_SOURCE = SCRIPTS_DATA / "temple-attendant-source.json"
ATTENDANT_FORMAT = "opensro-temple-attendant-source-v1"
ATTENDANT_KINDS = ("NPC_FWORLD_RECALL_PARTY", "NPC_INS_EXIT_TELEPORT")
NAVMESH = Path("Data_extracted") / "navmesh"


# ================
# enabled
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# source_zones
#
# The 52 gate zone codenames and their structure kinds, from the committed
# projection.
# ================
def source_zones(source):
	return {name: row for name, row in source["zones"].items()}


# ================
# attendant_refs
#
# The two attendant character rows, converted to the v1.150 layout from
# the client's character map. A missing row or a row outside the NPC
# class refuses by codename: the shard's 132 placements must all resolve
# to one of the two kinds (forgotten-world-attendants.md claim 1).
# ================
def attendant_refs(refs):
	selected = {}
	for code in ATTENDANT_KINDS:
		row = refs.get(code)
		if row is None or not characters.is_npc(row):
			raise ValueError(f"missing v1.188 attendant NPC row: {code}")
		selected[code] = characters.convert_character(row)
	return selected


# ================
# objectstring_lines
#
# The later objectstring.ifo lines that place the gate zones, kept
# verbatim. A zone the file never places would stand its gate nowhere, so
# every zone name must appear exactly once.
# ================
def objectstring_lines(text, zone_names):
	lines = [line for line in text.splitlines() if line.strip()]
	if len(lines) < 2 or lines[0] != "JMXVOBJI1000":
		raise ValueError("the v1.696 objectstring.ifo has no JMXVOBJI1000 header")
	found, seen = [], set()
	for line in lines[2:]:
		parts = line.rsplit('"', 2)
		if len(parts) < 3:
			continue
		name = parts[1]
		if name in zone_names:
			if name in seen:
				raise ValueError(f"the v1.696 objectstring.ifo places {name} twice")
			seen.add(name)
			found.append(line)
	if seen != set(zone_names):
		raise ValueError(f"the v1.696 objectstring.ifo places {len(seen)} of the {len(zone_names)} gate zones")
	return found


# ================
# zone_rows
#
# The source's eventzonedata rows for the gate zones, in file order.
# ================
def zone_rows(read, zone_names):
	rows = [row for row in read.rows("eventzonedata.txt", width=3)
		if len(row) > 2 and row[2].strip() in zone_names]
	if {row[2].strip() for row in rows} != set(zone_names):
		missing = sorted(set(zone_names) - {row[2].strip() for row in rows})
		raise ValueError("the v1.188 eventzonedata lacks gate zones: " + str(missing))
	return rows


# ================
# remove_owned
#
# The off path: the trigger file, the owned event-zone rows, the character
# and skill shards, the owned name and UI rows, the placement file, the
# copied resources and the marker.
# ================
def remove_owned(output, prior):
	text_root = output / TEXT_ROOT
	(text_root / TRIGGER_FILE).unlink(missing_ok=True)
	(text_root / ATTENDANT_FILE).unlink(missing_ok=True)
	(text_root / CHARACTER_SHARD).unlink(missing_ok=True)
	(text_root / SKILL_SHARD).unlink(missing_ok=True)
	cap110.unlist_shard(text_root, "characterdata.txt", CHARACTER_SHARD)
	cap110.unlist_shard(text_root, "skilldata.txt", SKILL_SHARD)
	zone_ids = {str(zone) for zone in prior.get("zoneIds", [])}
	if zone_ids:
		zone_path = text_root / "eventzonedata.txt"
		if zone_path.exists():
			write_atomically(zone_path, cap110.encode_rows(
				[row for row in tables.table_rows(zone_path.read_bytes()) if len(row) <= 1 or row[1] not in zone_ids]))
	nasrun.strip_texts(text_root / "textdataname.txt", set(prior.get("nameSymbols", [])))
	nasrun.strip_texts(text_root / "textuisystem.txt", set(prior.get("uiTexts", [])))
	effects.reap_later_effects(text_root, prior)
	(output / ZONE_IFO).unlink(missing_ok=True)
	item_assets.remove_assets(output, prior.get("assets", []))
	(output / MARKER).unlink(missing_ok=True)


# ================
# check_population
#
# The build-time cross-check: when the temple population is present, every
# nest a trigger activates must be one of its SpawnType 1 nests, and every
# hive nest must exist. A mismatch is refused by name.
# ================
def check_population(text_root, evidence):
	path = text_root / god_import.POPULATION_FILE
	if not path.exists():
		return
	try:
		document = json.loads(path.read_text(encoding="utf-8"))
	except ValueError as error:
		raise ValueError(f"{path} is unreadable: {error}")
	rows = {row["NestID"]: row for row in document.get("Rows", [])}
	for nest in evidence["activeNests"]:
		row = rows.get(nest)
		if row is None:
			raise ValueError(f"trigger activates nest {nest}, which the temple population lacks")
		if row.get("SpawnType", 0) != 1:
			raise ValueError(f"trigger activates nest {nest}, which is not a SpawnType 1 nest")
	for hive, row in evidence["hives"].items():
		for nest in row["nests"]:
			if nest not in rows:
				raise ValueError(f"trigger hive {hive} names nest {nest}, which the temple population lacks")


# ================
# add_temple_triggers
# ================
def add_temple_triggers(vsro_root, native, output, env=None):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("Forgotten World trigger output must be separate from native extraction")
	marker = output / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	if not enabled(env):
		remove_owned(output, prior)
		return {"enabled": False}
	if not build_env.switch(god_import.TEMPLE_FLAG, env):
		raise ValueError(f"{FLAG} requires {god_import.TEMPLE_FLAG}")
	if not vsro_root:
		raise ValueError(f"{FLAG} requires the pinned VSRO client")
	v1696_root = later_world_import.client_root(None, build_env.V1696_ROOT_ENV, env)
	tables.require_vsro_pin(Path(vsro_root), tuple(shared.FOLDERS))
	later_world_import.require_pin(god_import.SPEC, v1696_root, ("Data",))
	evidence = json.loads(SOURCE.read_text(encoding="utf-8"))
	attendant_evidence = json.loads(ATTENDANT_SOURCE.read_text(encoding="utf-8"))
	if attendant_evidence.get("format") != ATTENDANT_FORMAT:
		raise ValueError(f"{ATTENDANT_SOURCE.name} is not {ATTENDANT_FORMAT}")
	zones = source_zones(evidence)
	zone_names = set(zones)
	text_root = output / TEXT_ROOT
	# Rebuild texts from the preceding layers, retaining marker-owned ids.
	nasrun.strip_texts(text_root / "textdataname.txt", set(prior.get("nameSymbols", [])))
	nasrun.strip_texts(text_root / "textuisystem.txt", set(prior.get("uiTexts", [])))
	with ExitStack() as stack:
		archives, hashes = avatars.open_archives(stack, vsro_root, avatars.VSRO_SOURCE)
		media, index = archives["Media"]
		read = later_tables.Archive.media(media, index)
		gate_codes = {zone["structure"] for zone in zones.values()}
		character_refs = later_tables.characters(read)
		gate_refs = {code: row for code, row in character_refs.items()
			if code in gate_codes}
		missing = sorted(gate_codes - set(gate_refs))
		if missing:
			raise ValueError("the pinned VSRO client lacks gate structures: " + str(missing))
		# The attendants share the shard, so both kind sets stage in one
		# allocation; the gate structures keep their characterinfo rows.
		refs = {**gate_refs, **attendant_refs(character_refs)}
		staged = later_world_import.stage_kinds("Forgotten World gates and attendants", read, refs, text_root, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda code: code in gate_refs, allocation_order=sorted(gate_refs))
		rows = zone_rows(read, zone_names)
		zone_path = text_root / "eventzonedata.txt"
		current = tables.table_rows(zone_path.read_bytes())
		known = {row[1] for row in current if len(row) > 1}
		added = [row for row in rows if row[1] not in known]
		write_atomically(zone_path, cap110.encode_rows(current + added))
		ui_path = text_root / "textuisystem.txt"
		ui_base = ui_path.read_bytes() if ui_path.exists() else (native / TEXT_ROOT / "textuisystem.txt").read_bytes()
		ui, ui_added = items.merge_ui_texts(ui_base, read.rows("textuisystem.txt"), set(evidence["notices"]))
		if not set(evidence["notices"]).issubset({row[1] for row in tables.table_rows(ui) if len(row) > 1}):
			raise ValueError("the pinned VSRO client lacks gate notice texts")
		write_atomically(ui_path, ui)
		models = shared.copy_resource_closure(
			shared.character_model_seeds(refs.values(), characters.MODEL_COLUMN),
			native, output, archives, posture=shared.WALK_EVERYTHING)
	check_population(text_root, evidence)
	path, handle, data = tables.open_archive(v1696_root, "Data")
	try:
		entry = tables.archive_index(data).get("navmesh/objectstring.ifo")
		if entry is None:
			raise ValueError("the pinned v1.696 client has no navmesh/objectstring.ifo")
		placements = objectstring_lines(sro_pk2.payload(data, entry).decode("latin1"), zone_names)
	finally:
		data.close()
		handle.close()
	if len(placements) != len(zone_names):
		raise ValueError("the v1.696 objectstring.ifo does not place every gate zone")
	ifo = "JMXVOBJI1000\n" + str(len(placements)) + "\n" + "\n".join(placements) + "\n"
	write_atomically(output / ZONE_IFO, ifo.encode("latin1"))
	write_atomically(text_root / TRIGGER_FILE, SOURCE.read_bytes())
	write_atomically(text_root / ATTENDANT_FILE, ATTENDANT_SOURCE.read_bytes())
	summary = {"enabled": True, "triggerFile": TRIGGER_FILE, "zoneIds": sorted(zone["id"] for zone in zones.values()),
		"zoneNames": sorted(zone_names), "assets": models, "archiveHashes": hashes,
		"sourceSHA256": evidence["sourceSHA256"], "characterShard": CHARACTER_SHARD,
		"attendantFile": ATTENDANT_FILE, "attendantSourceSHA256": attendant_evidence["sourceSHA256"],
		"attendants": sum(len(rows) for rows in attendant_evidence["worlds"].values()),
		**staged, "uiTexts": sorted(set(prior.get("uiTexts", [])) | set(ui_added))}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
