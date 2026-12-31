r"""
===========================================================================

later_fortress_import.py - a later client's fortress, staged into the variant

One engine for every fortress the shipped siegefortress.txt lacks; each
caller names its fortress in a FortressSpec and owns one marker, one
character shard and one placement file, so two fortresses never reap
each other's rows:

	constantinople_import.py   FORTRESS_CONSTANTINOPLE (v1.696)
	bandit_fortress_import.py  FORTRESS_BIJEOKDAN (v1.188)
	hotan_fortress_import.py   FORTRESS_HOTAN (v1.188)

Every spec has a flag, one switch per fortress (#5322), port-only, not
native to v1.150: off, add_fortress removes exactly what its marker
records and reads no archive, and the flag-off build is byte-identical
to the build without it.

What a source authors, and what the engine does with it:

	regions   the spec's regioncode sectors. Terrain, navmesh, tile and
	          object catalogues merge over the variant's current ones
	          exactly as the Sky Temple's do; regioncode and
	          textzonename rows join where the current row is absent
	          or a placeholder. A sector the native tree already holds
	          (the Bandit Fortress's: v1.150 ships the ground the later
	          client built the fortress on) is replaced, and the off
	          path puts the native bytes back.
	fortress  the world's enabled event zones join eventzonedata.txt,
	          the fortress row joins siegefortress.txt, and the
	          structure characters the shipped tables lack join as the
	          spec's character shard. The zones' placements
	          (navmesh\objectstring.ifo) are staged as the spec's
	          objectstring.*portonly.ifo beside the native file; the
	          server bundle's structure-zones projection merges every
	          such file. The fortress then stands up through the port's
	          existing fortress line (the authority catalog reads
	          siegefortress.txt, Authority.ForWorld binds the world).
	staff     the later npcpos standings of the spec's fortress staff
	          (official, manager, battle aide, smith, trainer) that the
	          native world lacks; v1.150 ships every one of those
	          characters but places only Jangan's. Hotan's official
	          stands in Hotan town, outside the fortress regions. The
	          marker names the rows it appended, as Arabia's standings.
	pulleys   the wheels that open the fortress's gates: npcpos standings
	          like the staff's, named in the same spec list. Without them
	          the holder cannot open its own gates.
	gates     the teleports into and inside the siege world: the field
	          gates outside the fortress, the fortress gates behind them,
	          and the charge, glory and revival gates, with their
	          buildings and links. Without them nobody enters the
	          fortress, and a holder revives nowhere (later_fortress_gates.py).
	upgrades  the levels above each zone structure's first, and the
	          siegestructupgradedata.txt rows that lead to them. Without
	          them a holder's gates and stone stay at level 1
	          (later_fortress_upgrades.py).
	ruins     the damaged and destroyed models, sounds and fires of the
	          structures v1.150 does not list. Without them a broken gate
	          looks whole (later_fortress_ruins.py).
	flags     the source's force_addobject.txt crest banners on the
	          fortress's and its town's walls, which show the holder's
	          crest.
	skills    the structures' default skills, by codename: a later id
	          is another skill in v1.150 (v1.188's fort stone aura
	          30252 is v1.150's SKILL_MALL_PET_SKILL_COLD_136; the
	          native aura is 25042, #5320). Every skill must exist in
	          the shipped tables; the fortress adds none.
	summons   the source's siegefortressguard.txt rows for the
	          fortress (what its tablets and guard scrolls may raise),
	          in the native ids of the same codenames. v1.150 lists
	          Jangan's alone, and the server refuses every other
	          fortress's summons 0x18E7 without them (#5320).
	forge     the source's siegefortressitemforge.txt rows for the
	          fortress (what its smith and trainer make, at the
	          source's prices), in the native ids of the same item
	          codenames. An item v1.150 lacks is left out, not
	          imported: the v1.150 client defines what exists (#5433).
	shop      the stores of its clerk and its combat assistant
	          (later_fortress_shop.py). Without the rows they
	          open empty.

===========================================================================
"""
from collections import namedtuple
from contextlib import ExitStack
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from content import later_field_gates, later_fortress_gates
from content import later_fortress_ruins
from content import later_fortress_shop
from content import later_fortress_upgrades
from content import later_sectors
from content import alexandria_npcs as characters
from cap110 import cap110_monsters as monsters
from vsro import import_vsro_alexandria as tables
from core import published_ids
from content import skytemple_import as sky
from core import sro_pk2
from content import later_tables
from content.alexandria_map_tables import LOCALINFO_COLUMNS, MAPINFO_COLUMNS
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import trees_overlap
from core import build_env
from core import skilldata_enc

# The archives the fortress's files land in.
DATA = "Data"
MEDIA = "Media"
# The tables the fortress joins rows to.
ZONE_TABLE = "eventzonedata.txt"
SIEGE_TABLE = "siegefortress.txt"
MAPINFO_TABLE = "worldmap_mapinfo.txt"
# The per-fortress summon list: Service, fortress id, monster id.
SUMMON_TABLE = "siegefortressguard.txt"
# The per-fortress forge list: Service, fortress id, item id, gold,
# guild points, minutes.
FORGE_TABLE = "siegefortressitemforge.txt"
FORGE_COLUMNS = 6
# The item table, whose rows carry the id (column 1) and codename (2).
ITEM_TABLE = "itemdata.txt"
# siegefortress.txt's fortress id column.
FORTRESS_ID_COLUMN = 1
# skilldata's codename column.
SKILL_CODE_COLUMN = 3
LOCALINFO_TABLE = "worldmap_localinfo.txt"
# Its row kinds a page draws: a name text, whose third cell is the text's
# symbol, and an icon, whose third cell is the picture.
LOCALINFO_LABEL = "1"
LOCALINFO_ICON = "2"
LOCALINFO_KINDS = (LOCALINFO_LABEL, LOCALINFO_ICON)
# The crest banners the client adds to the world, and their fortress
# codename column.
FLAG_TABLE = "force_addobject.txt"
FLAG_FORTRESS_COLUMN = 10
# The source's object placements (navmesh/objectstring.ifo in Data.pk2),
# their file signature and text encoding.
OBJECTSTRING = "navmesh/objectstring.ifo"
OBJECTSTRING_HEADER = "JMXVOBJI1000"
OBJECTSTRING_ENCODING = "latin1"


# ================
# FortressSpec
#
# One fortress and the source it comes from. The archive functions are
# called through the spec at run time, so a test that patches the
# source module (its pin file) reaches the engine too.
# ================
@dataclass(frozen=True)
class FortressSpec:
	label: str
	source_label: str
	# The fortress switch (SRO_FORT_<CODENAME>, #5322): off, nothing is staged.
	flag: str
	marker: str
	character_shard: str
	portonly_ifo: str
	region_code: str
	fortress_code: str
	name_symbol: str
	world: str
	expected_regions: int
	expected_zones: int
	open_archive: Callable
	verify_archives: Callable
	default_root: Callable
	staff_codes: tuple = ()
	# The later name rows in later_object_texts' shape; None reads the
	# v1.696 shard manifest (skytemple_import.later_object_texts).
	object_texts: Callable = None
	# {authored model path: shipped model path} for structures whose
	# authored model no source ships (an inference, documented by the
	# spec). A fallback the source does ship is refused as stale.
	model_fallbacks: tuple = ()
	# The worldmap_mapinfo page the fortress's icons open, when the
	# spec publishes one (the Bandit fortress's 1002); None publishes
	# no page rows.
	map_page: int | None = None
	# The teleportdata codes of the fortress's gates, field side first;
	# every one must stand in the source.
	gate_codes: tuple = ()


# ================
# enabled
#
# A spec follows its switch.
# ================
def enabled(spec, env=None):
	return build_env.switch(spec.flag, env)


# ================
# fortress_regions
#
# The region ids regioncode.txt names the spec's region code. Any other
# count is a different client than the one the spec was written against.
# ================
def fortress_regions(spec, regioncode_rows):
	regions = {int(row[1]) for row in regioncode_rows
		if len(row) >= 3 and row[1].isdigit() and row[2].strip() == spec.region_code}
	if len(regions) != spec.expected_regions:
		raise ValueError(f"{spec.source_label} regioncode names {len(regions)} {spec.region_code} regions, "
			f"expected {spec.expected_regions}")
	return regions


# ================
# fortress_zones
#
# The enabled eventzonedata rows of the fortress world, in file order.
# ================
def fortress_zones(spec, eventzone_rows):
	zones = [row for row in eventzone_rows
		if len(row) > 10 and row[0] == "1" and row[10].strip() == spec.world]
	if len(zones) != spec.expected_zones:
		raise ValueError(f"{spec.source_label} eventzonedata names {len(zones)} {spec.world} zones, "
			f"expected {spec.expected_zones}")
	return zones


# ================
# map_page_rows
#
# The fortress's world-map page in the native table shapes: the
# source's worldmap_mapinfo row for the page trimmed to the native
# width, and the worldmap_localinfo rows that name the page (the world
# page's destination icons, then the page's own markers and labels) with
# the source tables' leading service column and trailing cell dropped,
# the conversion the Alexandria map merge makes. A page the source
# does not carry is a data-contract break, refused by name. A label the
# source has no text for shows nothing there and is left out (v1.188's
# Bandit page names its pulleys and defence posts so).
# ================
def map_page_rows(spec, read):
	if spec.map_page is None:
		return [], []
	page = str(spec.map_page)
	pages = [row[:MAPINFO_COLUMNS] for row in read.rows("worldmap_mapinfo.txt")
		if len(row) >= MAPINFO_COLUMNS and row[0] == page]
	if len(pages) != 1:
		raise ValueError(f"{spec.source_label} worldmap_mapinfo names {len(pages)} rows "
			f"for page {page}, expected 1")
	pins = [row[1:1 + LOCALINFO_COLUMNS] for row in tables.table_rows(read("worldmap_localinfo.txt"))
		if len(row) == LOCALINFO_COLUMNS + 2 and row[0] == "1" and row[2] in LOCALINFO_KINDS
		and page in (row[7], row[8])]
	if not any(row[1] == LOCALINFO_ICON for row in pins):
		raise ValueError(f"{spec.source_label} worldmap_localinfo names no icon of page {page}")
	unnamed = label_symbols(pins) - {row[1] for row in (spec.object_texts or sky.later_object_texts)(read)}
	return pages, [row for row in pins if row[2] not in unnamed]


# ================
# label_symbols
# ================
def label_symbols(pin_rows):
	return {row[2] for row in pin_rows if row[1] == LOCALINFO_LABEL}


# ================
# map_art_paths
#
# The Media files a published page draws: its picture, the icons its
# localinfo rows name and the fortress crest the siege row names. The
# import stages the ones the native tree lacks; the staff icons ship
# natively (they are Jangan's too) and are never the import's.
# ================
def map_art_paths(page_rows, pin_rows, fortress_row):
	paths = {page_rows[0][3].replace("\\", "/")}
	paths |= {row[2].replace("\\", "/") for row in pin_rows if row[1] == LOCALINFO_ICON}
	if len(fortress_row) > 12:
		paths.add("icon/" + fortress_row[12].replace("\\", "/"))
	return sorted(paths)


# ================
# needed_characters
#
# Every character the area stands on: the zones' default structures,
# plus whatever npcpos places inside the regions (the fortress staff
# and the gate pulleys). A needed codename with no later character row
# is a data-contract break, refused by name.
# ================
def needed_characters(later, zones, npcpos_rows, codename_by_id, regions):
	needed = {row[9].strip() for row in zones}
	for row in npcpos_rows:
		if len(row) < 2 or row[0] not in codename_by_id:
			continue
		try:
			region = int(row[1]) & 0xFFFF
		except ValueError:
			continue
		if region in regions:
			needed.add(codename_by_id[row[0]])
	for code in sorted(needed):
		if code not in later:
			raise ValueError("fortress character has no later character row: " + code)
	return sorted(needed)


# ================
# objectstring_lines
#
# The later objectstring.ifo lines that place this fortress's zones,
# kept verbatim: the server bundle parses them with the same reader as
# the native file. A zone the file never places would stand its
# structure nowhere, so every zone name must appear exactly once.
# ================
def objectstring_lines(spec, text, zone_names):
	lines = [line for line in text.splitlines() if line.strip()]
	if len(lines) < 2 or lines[0] != "JMXVOBJI1000":
		raise ValueError(f"{spec.source_label} objectstring.ifo has no JMXVOBJI1000 header")
	found, seen = [], set()
	for line in lines[2:]:
		parts = line.rsplit('"', 2)
		if len(parts) < 3:
			continue
		name = parts[1]
		if name in zone_names:
			if name in seen:
				raise ValueError(f"{spec.source_label} objectstring.ifo places {name} twice")
			seen.add(name)
			found.append(line)
	if seen != set(zone_names):
		raise ValueError(f"{spec.source_label} objectstring.ifo places "
			f"{len(seen)} of the {len(zone_names)} {spec.world} zones")
	return found


# ================
# staff_standings
#
# The later npcpos rows of the spec's fortress staff, in the native ids
# the shipped character tables give those codenames. A staff member the
# native tables do not carry is refused: the shipped client must draw it.
# ================
def staff_standings(spec, later_npcpos, later_id_by_code, native_id_by_code):
	rows = []
	for code in spec.staff_codes:
		if code not in native_id_by_code or code not in later_id_by_code:
			raise ValueError(f"{spec.label} staff {code} is missing from the native or later character tables")
		later_id = later_id_by_code[code]
		standings = [row for row in later_npcpos if len(row) >= 5 and row[0] == later_id]
		if not standings:
			raise ValueError(f"{spec.source_label} npcpos never places {code}")
		rows += [[native_id_by_code[code]] + row[1:5] for row in standings]
	return rows


# ================
# vsro_object_texts
#
# The v1.188 client's name rows. Its textdata_object.txt is a whole
# table, and its textdataname.txt is an index over textdata_equip&skill,
# textdata_object and textdata_new (the client's full name table), so the
# owner reads each file once: object names once, item and skill names
# too. English sits in column 8. The rows come out in
# later_object_texts' shape, so native_text_row reads either source.
# ================
VSRO_NAME_TABLES = ("textdata_object.txt", "textdataname.txt")


def vsro_object_texts(read):
	rows = []
	for row in read.rows_of(VSRO_NAME_TABLES, characters.translation_rows):
		if len(row) <= characters.TEXT_ENGLISH_COLUMN or not row[1]:
			continue
		rows.append([row[0], row[1], row[2], "", "", "", "", "", row[characters.TEXT_ENGLISH_COLUMN], ""])
	return rows


# ================
# resource_key
#
# A character row's model path as the Data archive index names it.
# ================
def resource_key(model_path):
	return "res/" + model_path.replace("\\", "/").lower()


# ================
# shipped_closure
#
# The resource closure for a source whose placed objects reach files the
# dependency reader cannot parse but the variant already ships: v1.150's
# own tre_bamboo04.bsr, and the v1.188 palms stage 1 copies into every
# variant (tre_palm02_copy.bsr and its two twins). Unlike Arabia's
# tolerant walk it admits no gap: a missing file, or an unparsable one
# only this walk brought in, stops the build by name.
# ================
def shipped_closure(seeds, archives, variant):
	result = sky.copy_resource_closure(seeds, archives, variant, tolerate_gaps=True)
	if result.get("missingFiles"):
		raise ValueError("fortress resources missing from every source: " + ", ".join(result["missingFiles"]))
	brought = set(result.get("files", []))
	foreign = [name for name in result.get("unparsedFiles", [])
		if not variant.native.exists(f"{DATA}/{name}")
		and (f"{DATA}/{name}" in brought or not variant.exists(f"{DATA}/{name}"))]
	if foreign:
		raise ValueError("fortress resources the dependency reader cannot parse: " + ", ".join(foreign))
	return result


# ================
# remove_owned
#
# The off path: everything the marker owns leaves - the character
# shard, the placement file, the copied files, and the owned event-zone,
# siege-fortress, map page, region, name and npcpos rows. The catalogues
# and mapinfo need no reaping because the variant build rewrites them
# from the native tables on every run.
# ================
def remove_owned(spec, variant, prior):
	zone_ids = {str(zone) for zone in prior.get("zoneIds", [])}
	sky.keep_rows(variant, ZONE_TABLE, lambda row: len(row) <= 1 or row[1] not in zone_ids)
	if prior.get("fortressRow"):
		sky.keep_rows(variant, SIEGE_TABLE, lambda row: len(row) <= 2 or row[2] != spec.fortress_code)
	if prior.get("summonFortress"):
		summon_fortress = str(prior["summonFortress"])
		sky.keep_rows(variant, SUMMON_TABLE, lambda row: len(row) <= 1 or row[1] != summon_fortress)
	if prior.get("forgeFortress"):
		forge_fortress = str(prior["forgeFortress"])
		sky.keep_rows(variant, FORGE_TABLE, lambda row: len(row) <= 1 or row[1] != forge_fortress)
	sky.keep_rows(variant, FLAG_TABLE,
		lambda row: len(row) <= FLAG_FORTRESS_COLUMN or not prior.get("flags") or row[FLAG_FORTRESS_COLUMN] != spec.fortress_code)
	later_fortress_shop.remove_shop(spec, variant, prior.get("shopGoods"))
	later_fortress_gates.remove_gates(variant, prior.get("gates", {}))
	later_field_gates.remove_field_gates(variant, prior.get("fieldGateRegions", []))
	later_fortress_upgrades.remove_upgrades(variant, set(prior.get("upgrades", [])))
	later_fortress_ruins.remove_ruins(variant, prior.get("upgrades", []))
	page_ids = {str(page) for page in prior.get("mapPageIds", [])}
	sky.keep_rows(variant, MAPINFO_TABLE, lambda row: not row or row[0] not in page_ids)
	pin_ids = {str(pin) for pin in prior.get("localInfoIds", [])}
	sky.keep_rows(variant, LOCALINFO_TABLE, lambda row: not row or row[0] not in pin_ids)
	region_ids = {str(region) for region in prior.get("regions", [])}
	sky.keep_rows(variant, sky.REGION_TABLE,
		lambda row: len(row) <= 2 or row[1] not in region_ids or row[2].strip() != spec.region_code)
	symbols = set(prior.get("nameSymbols", []))
	if symbols:
		sky.strip_symbols(variant, symbols)
	standings = {tuple(row) for row in prior.get("npcStandings", [])}
	sky.keep_rows(variant, sky.STANDING_TABLE, lambda row: tuple(row[:5]) not in standings)
	variant_tables.remove_shard(variant, sky.CHARACTER_INDEX, spec.character_shard)
	# An owned file leaves; where the native archive holds the same path
	# (a replaced sector), its native bytes come back instead.
	variant.drop(placement_path(spec))
	for game_path in prior.get("files", []):
		variant.drop(game_path)
	(variant.root / spec.marker).unlink(missing_ok=True)
	return {"enabled": False}


# ================
# placement_path
#
# The spec's port-only placement file, beside the native objectstring.
# ================
def placement_path(spec):
	return f"{later_sectors.NAVMESH_FOLDER}/{spec.portonly_ifo}"


# ================
# add_fortress
# ================
def add_fortress(spec, native, output, source=None, closure=sky.copy_resource_closure):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError(f"{spec.label} output must be separate from the native extraction")
	marker = output / spec.marker
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not enabled(spec):
			return remove_owned(spec, variant, prior)
		root = Path(source) if source else spec.default_root()
		spec.verify_archives(root)
		with ExitStack() as stack:
			run = FortressRun(lambda name: entered_archive(stack, spec, root, name), prior, closure)
			return stage_fortress(spec, variant, run)


# ================
# FortressRun
#
# One on pass: open(name) opens one source archive until the pass ends,
# prior is the marker an earlier run left, closure walks the resources.
# ================
FortressRun = namedtuple("FortressRun", "open prior closure")


# ================
# entered_archive
#
# One source archive through the spec's opener, open until stack closes.
# ================
def entered_archive(stack, spec, root, name):
	_path, handle, data = spec.open_archive(root, name)
	stack.callback(handle.close)
	stack.callback(data.close)
	return data


# ================
# fortress_source
#
# What the source's tables say of the fortress: its regions, zones,
# staff standings, the characters they need, the fortress row and its
# map page.
# ================
def fortress_source(spec, read):
	later = later_tables.characters(read)
	regions = fortress_regions(spec, tables.table_rows(read(sky.REGION_TABLE)))
	zones = fortress_zones(spec, tables.table_rows(read(ZONE_TABLE)))
	later_npcpos = tables.table_rows(read(sky.STANDING_TABLE))
	needed = needed_characters(later, zones, later_npcpos, {row[1]: row[2] for row in later.values()}, regions)
	fortress_row = next((row for row in tables.table_rows(read(SIEGE_TABLE))
		if len(row) > 2 and row[2] == spec.fortress_code), None)
	if fortress_row is None:
		raise ValueError(f"{spec.source_label} siegefortress.txt names no {spec.fortress_code}")
	page_rows, pin_rows = map_page_rows(spec, read)
	upgrades = later_fortress_upgrades.upgrade_levels(read, needed, later)
	return {"later": later, "regions": regions, "zones": zones, "zoneNames": {row[2].strip() for row in zones},
		"laterNpcpos": later_npcpos, "needed": sorted({*needed, *upgrades}), "upgrades": upgrades, "fortressRow": fortress_row,
		"pageRows": page_rows, "pinRows": pin_rows, "gates": later_fortress_gates.gate_source(spec, read)}


# ================
# write_provisional
#
# Before the first write, a provisional marker owns what this run is
# about to change: a run that stops part way (a missing model, an
# interrupted build) still leaves the off path everything it needs,
# including the native sectors a later fortress replaces.
# ================
def write_provisional(spec, variant, prior, source, sectors, standings):
	shipped_codes = {row[2] for row in monsters.tree_characters(variant, spec.character_shard) if len(row) > 2}
	planned = {f"{later_sectors.MAP_ARCHIVE}/{y}/{x}{extension}" for x, y in sectors for extension in tables.MAP_EXTENSIONS}
	provisional = {
		"enabled": True,
		"provisional": True,
		"characters": prior.get("characters", {}),
		"zoneIds": sorted(int(row[1]) for row in source["zones"]),
		"fortressRow": True,
		"summonFortress": int(source["fortressRow"][FORTRESS_ID_COLUMN]),
		"forgeFortress": int(source["fortressRow"][FORTRESS_ID_COLUMN]),
		"shopGoods": True,
		"regions": sorted(source["regions"]),
		"nameSymbols": prior.get("nameSymbols", []),
		"npcStandings": standings,
		"flags": True,
		"gates": source["gates"],
		"fieldGateRegions": source["fieldGateRegions"],
		"upgrades": sorted(set(source["needed"]) - shipped_codes),
		"files": sorted(set(prior.get("files", [])) | planned),
	}
	provisional.update(page_ids(source))
	write_atomically(variant.root / spec.marker, (json.dumps(provisional, indent=2) + "\n").encode())


# ================
# page_ids
#
# The marker's record of the map page and pins, when the spec has one.
# ================
def page_ids(source):
	if not source["pageRows"]:
		return {}
	return {"mapPageIds": [int(row[0]) for row in source["pageRows"]],
		"localInfoIds": [int(row[0]) for row in source["pinRows"]]}


# ================
# stage_characters
#
# The characters the shipped tables lack, converted to the v1.150
# layout, their skills moved onto the shipped ids (native_skill_ids),
# so no skill shard joins. The shipped rows carry the same
# codenames and identities as the later ones, so the codename test is
# the identity test. Returns (the converted rows by codename, the
# shipped rows).
# ================
def stage_characters(spec, variant, source, prior, read):
	shipped_chars = monsters.tree_characters(variant, spec.character_shard)
	shipped_codes = {row[2] for row in shipped_chars if len(row) > 2}
	refs = {code: characters.convert_character(source["later"][code])
		for code in source["needed"] if code not in shipped_codes}
	if any(int(skill) for row in refs.values() for skill in default_skills(row)):
		later_skills = {int(row[1]): row[SKILL_CODE_COLUMN] for row in skilldata_enc.client_skill_rows(read)
			if len(row) > SKILL_CODE_COLUMN and row[1].isdigit()}
		native_skill_ids(spec, refs, later_skills, monsters.tree_skills(variant, None))
	occupied = published_ids.occupied_objects(variant, (spec.character_shard,))
	allocated = monsters.allocate_characters(occupied, sorted(refs), prior.get("characters", {}))
	fallbacks = dict(spec.model_fallbacks)
	for code, row in refs.items():
		row[1] = str(allocated[code])
		row[characters.MODEL_COLUMN] = fallbacks.get(row[characters.MODEL_COLUMN], row[characters.MODEL_COLUMN])
	if not refs:
		variant_tables.remove_shard(variant, sky.CHARACTER_INDEX, spec.character_shard)
		return refs, shipped_chars
	variant.write(variant_tables.text_path(spec.character_shard),
		monsters.encode_rows(sorted(refs.values(), key=lambda row: int(row[1]))))
	variant_tables.list_shard(variant, sky.CHARACTER_INDEX, spec.character_shard)
	return refs, shipped_chars


# ================
# default_skills
#
# A converted character row's ten DefaultSkillIDs.
# ================
def default_skills(row):
	return row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END]


# ================
# native_skill_ids
#
# refs' default skills, rewritten in place from the source's ids to the
# shipped ids of the same codenames (later_skills: source id ->
# codename). The ids moved between versions, so an unmapped id would
# name another skill; one with no shipped row is refused by name.
# ================
def native_skill_ids(spec, refs, later_skills, native_skills):
	native_by_code = {row[SKILL_CODE_COLUMN]: row[1] for row in native_skills
		if len(row) > SKILL_CODE_COLUMN and row[0] == "1"}
	for code, row in refs.items():
		row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END] = [
			native_skill_id(f"{spec.source_label} {code}", skill, later_skills, native_by_code)
			for skill in default_skills(row)]


# ================
# native_skill_id
#
# One default skill on the shipped id of its codename; 0 stays 0.
# ================
def native_skill_id(owner, skill, later_skills, native_by_code):
	if not int(skill):
		return "0"
	name = later_skills.get(int(skill))
	if name not in native_by_code:
		raise ValueError(f"{owner} skill {skill} ({name}) has no shipped skill row")
	return native_by_code[name]


# ================
# summon_rows
#
# The source's enabled siegefortressguard.txt rows for fortress_id, in
# the shipped ids of the same codenames (the ref ids moved between
# versions: COS_GUARD_CH_SPEAR_01 is 19210 in v1.188, 19235 in v1.150).
# later_code_by_id maps a source character id to its codename. A listed
# monster the shipped tables lack is refused by name.
# ================
def summon_rows(spec, guard_rows, fortress_id, later_code_by_id, native_id_by_code):
	rows = []
	for row in guard_rows:
		if len(row) < 3 or row[0] != "1" or row[1] != fortress_id:
			continue
		code = later_code_by_id.get(row[2])
		if code not in native_id_by_code:
			raise ValueError(f"{spec.source_label} {SUMMON_TABLE} monster {row[2]} ({code}) has no shipped row")
		rows.append(["1", fortress_id, native_id_by_code[code]])
	return rows


# ================
# stage_summons
#
# The fortress's summon rows replace whatever the table held for its
# id (a reused variant root), after every other fortress's. Returns the
# fortress id the marker owns, or None when the source lists nothing.
# ================
def stage_summons(spec, variant, read, source, shipped_chars):
	if not read.has(SUMMON_TABLE):
		return None
	fortress_id = source["fortressRow"][FORTRESS_ID_COLUMN]
	later_code_by_id = {row[1]: code for code, row in source["later"].items()}
	native_id_by_code = {row[2]: row[1] for row in shipped_chars if len(row) > 2}
	rows = summon_rows(spec, tables.table_rows(read(SUMMON_TABLE)), fortress_id, later_code_by_id, native_id_by_code)
	if not rows:
		return None
	game_path = variant_tables.text_path(SUMMON_TABLE)
	current = tables.table_rows(variant.read(game_path))
	variant.write(game_path, monsters.encode_rows([row for row in current if len(row) <= 1 or row[1] != fortress_id] + rows))
	return int(fortress_id)


# ================
# forge_rows
#
# The source's enabled siegefortressitemforge.txt rows for fortress_id,
# in the shipped ids of the same codenames (ITEM_FORT_TABLET_HANGA_GOLD
# is 10588 in v1.188, 19228 in v1.150), prices and minutes as the
# source writes them. later_code_by_id maps a source item id to its
# codename. An item the shipped tables lack is left out and named in
# the second result (v1.188's ITEM_FORT_SCROLL_HYEONGCHEON and
# ITEM_FORT_SCROLL_TAESE); an id the source itself does not define is
# refused.
# ================
def forge_rows(spec, source_rows, fortress_id, later_code_by_id, native_id_by_code):
	rows, skipped = [], []
	for row in source_rows:
		if len(row) < FORGE_COLUMNS or row[0] != "1" or row[1] != fortress_id:
			continue
		code = later_code_by_id.get(row[2])
		if code is None:
			raise ValueError(f"{spec.source_label} {FORGE_TABLE} item {row[2]} has no source item row")
		if code not in native_id_by_code:
			skipped.append(code)
			continue
		rows.append(["1", fortress_id, native_id_by_code[code], *row[3:FORGE_COLUMNS]])
	return rows, skipped


# ================
# stage_forge
#
# The fortress's forge rows replace whatever the table held for its id
# (a reused variant root), after every other fortress's; Jangan's
# v1.150 rows stay. Returns the fortress id the marker owns (None when
# the source lists nothing usable) and the codenames left out.
# ================
def stage_forge(spec, variant, read, source):
	if not read.has(FORGE_TABLE):
		return None, []
	fortress_id = source["fortressRow"][FORTRESS_ID_COLUMN]
	source_rows = [row for row in tables.table_rows(read(FORGE_TABLE)) if len(row) > 1 and row[1] == fortress_id]
	if not source_rows:
		return None, []
	later_code_by_id = {row[1]: row[2] for row in read.rows(ITEM_TABLE) if len(row) > 2}
	native_id_by_code = {row[2]: row[1] for row in later_tables.Archive.game(variant).rows(ITEM_TABLE) if len(row) > 2}
	rows, skipped = forge_rows(spec, source_rows, fortress_id, later_code_by_id, native_id_by_code)
	if not rows:
		return None, skipped
	game_path = variant_tables.text_path(FORGE_TABLE)
	current = tables.table_rows(variant.read(game_path))
	variant.write(game_path, monsters.encode_rows([row for row in current if len(row) <= 1 or row[1] != fortress_id] + rows))
	return int(fortress_id), skipped


# ================
# stage_zone_rows
#
# The event zones and the fortress row join their tables by identity;
# rows already present (a reused variant root) stand.
# ================
def stage_zone_rows(spec, variant, source):
	zone_path = variant_tables.text_path(ZONE_TABLE)
	current_zones = tables.table_rows(variant.read(zone_path))
	known_zone_ids = {row[1] for row in current_zones if len(row) > 1}
	variant.write(zone_path, monsters.encode_rows(
		current_zones + [row for row in source["zones"] if row[1] not in known_zone_ids]))
	siege_path = variant_tables.text_path(SIEGE_TABLE)
	current_siege = tables.table_rows(variant.read(siege_path))
	if not any(len(row) > 2 and row[2] == spec.fortress_code for row in current_siege):
		variant.write(siege_path, monsters.encode_rows(current_siege + [source["fortressRow"]]))


# ================
# append_new_rows
#
# The rows of one table whose id (first column) it does not list yet,
# appended; a row already published stands.
# ================
def append_new_rows(variant, name, rows):
	game_path = variant_tables.text_path(name)
	raw = variant.read(game_path)
	published = {row[0] for row in tables.table_rows(raw) if row}
	variant.write(game_path, characters.append_rows(raw, [row for row in rows if row[0] not in published]))


# ================
# staff_owned
#
# The staff's standings this import owns, by the shipped ids. A standing
# the world already has stays the world's; one the prior marker named
# stays owned through a rebuild. Asked before the first write, so the
# provisional marker names them and a run that stops part way leaves
# nobody standing on the off path.
# ================
def staff_owned(spec, variant, source, prior):
	if not spec.staff_codes:
		return []
	shipped_chars = monsters.tree_characters(variant, spec.character_shard)
	native_id_by_code = {row[2]: row[1] for row in shipped_chars if len(row) > 2}
	later_id_by_code = {code: row[1] for code, row in source["later"].items()}
	wanted = staff_standings(spec, source["laterNpcpos"], later_id_by_code, native_id_by_code)
	standing = standings_of(variant.read(variant_tables.text_path(sky.STANDING_TABLE)))
	prior_standings = {tuple(row) for row in prior.get("npcStandings", [])}
	return [row for row in wanted if tuple(row) not in standing or tuple(row) in prior_standings]


# ================
# standings_of
# ================
def standings_of(raw):
	return {tuple(row[:5]) for row in tables.table_rows(raw) if len(row) >= 5}


# ================
# stage_staff
#
# The owned standings the table does not hold yet, appended.
# ================
def stage_staff(variant, owned):
	game_path = variant_tables.text_path(sky.STANDING_TABLE)
	raw = variant.read(game_path)
	standing = standings_of(raw)
	appended = [row for row in owned if tuple(row) not in standing]
	if appended:
		variant.write(game_path, characters.append_rows(raw, appended))


# ================
# stage_flags
#
# The fortress's crest banners, appended once. Returns their number.
# ================
def stage_flags(spec, variant, read):
	if not read.has(FLAG_TABLE):
		return 0
	rows = [row for row in tables.table_rows(read(FLAG_TABLE))
		if len(row) > FLAG_FORTRESS_COLUMN and row[0] == "1" and row[FLAG_FORTRESS_COLUMN] == spec.fortress_code]
	game_path = variant_tables.text_path(FLAG_TABLE)
	raw = variant.read(game_path)
	standing = {row[FLAG_FORTRESS_COLUMN] for row in tables.table_rows(raw) if len(row) > FLAG_FORTRESS_COLUMN}
	if spec.fortress_code not in standing:
		variant.write(game_path, characters.append_rows(raw, rows))
	return len(rows)


# ================
# stage_placements
#
# The zones' placements out of the source objectstring.ifo, written as
# the spec's port-only file. Returns its game path.
# ================
def stage_placements(spec, variant, data_archive, zone_names):
	entry = data_archive.index.get(OBJECTSTRING)
	if entry is None:
		raise ValueError(f"{spec.source_label} Data.pk2 has no {OBJECTSTRING}")
	placements = objectstring_lines(spec, sro_pk2.payload(data_archive.data, entry).decode(OBJECTSTRING_ENCODING), zone_names)
	ifo_text = OBJECTSTRING_HEADER + "\n" + str(len(placements)) + "\n" + "\n".join(placements) + "\n"
	variant.write(placement_path(spec), ifo_text.encode(OBJECTSTRING_ENCODING))
	return placement_path(spec)


# ================
# stage_map_art
#
# The page art the native Media lacks, staged beside its files; art the
# tree already ships stands and is never the import's.
# ================
def stage_map_art(spec, variant, media_archive, source):
	art_files = []
	for relative in map_art_paths(source["pageRows"], source["pinRows"], source["fortressRow"]):
		game_path = f"{MEDIA}/{relative}"
		if variant.exists(game_path):
			continue
		entry = media_archive.index.get(relative.lower())
		if entry is None:
			raise ValueError(f"{spec.source_label} Media.pk2 has no {relative}")
		variant.write(game_path, sro_pk2.payload(media_archive.data, entry))
		art_files.append(game_path)
	return art_files


# ================
# refuse_shipped_fallbacks
#
# A model fallback the source does ship is stale.
# ================
def refuse_shipped_fallbacks(spec, data_index):
	for authored in dict(spec.model_fallbacks):
		if resource_key(authored) in data_index:
			raise ValueError(f"{spec.source_label} Data.pk2 ships {authored}; drop its model fallback")


# ================
# stage_fortress
#
# The on path; see add_fortress.
# ================
def stage_fortress(spec, variant, run):
	media_archive = sky.source_archive(run.open("Media"), spec.source_label)
	archive_hashes = {"Media": tables.sha256_of(media_archive.data)}
	read = later_tables.Archive.media(media_archive.data, media_archive.index)
	source = fortress_source(spec, read)
	map_archive = sky.source_archive(run.open("Map"), spec.source_label)
	field_gates = later_field_gates.field_gates(spec, read, map_archive, source["gates"].get("buildings", []), source["regions"])
	source["fieldGateRegions"] = later_field_gates.changed_regions(field_gates)
	owned_standings = staff_owned(spec, variant, source, run.prior)
	write_provisional(spec, variant, run.prior, source, later_sectors.region_sectors(source["regions"]), owned_standings)
	refs, shipped_chars = stage_characters(spec, variant, source, run.prior, read)
	upgrade_count = later_fortress_upgrades.stage_upgrades(variant, source["upgrades"], refs)
	ruin_seeds = later_fortress_ruins.stage_ruins(variant, read, refs)
	stage_zone_rows(spec, variant, source)
	summon_fortress = stage_summons(spec, variant, read, source, shipped_chars)
	forge_fortress, forge_skipped = stage_forge(spec, variant, read, source)
	shop_goods = later_fortress_shop.stage_shop(spec, variant, read)
	if source["pageRows"]:
		append_new_rows(variant, MAPINFO_TABLE, source["pageRows"])
		append_new_rows(variant, LOCALINFO_TABLE, source["pinRows"])
	stage_staff(variant, owned_standings)
	data_archive = sky.source_archive(run.open("Data"), spec.source_label)
	grounds = later_fortress_gates.region_grounds(variant, data_archive, source["regions"])
	# The gates' own rows stand on the ground as the buildings leave it.
	field_gate_count = later_field_gates.stage_field_gates(variant, field_gates, grounds)
	gate_links = later_fortress_gates.stage_gates(spec, variant, read, source["gates"], grounds)
	flags = stage_flags(spec, variant, read)
	sky.merge_regions(variant, tables.table_rows(read(sky.REGION_TABLE)), source["regions"])
	sky.merge_zone_names(variant, read, source["regions"], ())
	# The fortress's and the new structures' name texts join the name
	# table; a wanted symbol the source never wrote is a data-contract
	# break. Only the rows this import writes need names - the shipped
	# characters' names ship with them.
	wanted_symbols = {spec.name_symbol} | {row[5] for row in refs.values()} | label_symbols(source["pinRows"])
	texts = sky.stage_names(variant, (spec.object_texts or sky.later_object_texts)(read), wanted_symbols, run.prior)
	archive_hashes["Map"] = tables.sha256_of(map_archive.data)
	terrain = later_sectors.stage_map(variant, map_archive, later_sectors.region_sectors(source["regions"]), spec.label)
	particles = run.open("Particles")
	archive_hashes["Data"] = tables.sha256_of(data_archive.data)
	archive_hashes["Particles"] = tables.sha256_of(particles)
	refuse_shipped_fallbacks(spec, data_archive.index)
	copied = terrain["copied"] + later_sectors.copy_sector_navmesh(data_archive, terrain["sectors"], variant, terrain["objectRemap"])
	copied.append(stage_placements(spec, variant, data_archive, source["zoneNames"]))
	seeds = later_sectors.object_seeds(variant, terrain, spec.label)
	seeds |= {"res/" + row[characters.MODEL_COLUMN].replace("\\", "/")
		for row in refs.values() if row[characters.MODEL_COLUMN] not in ("", "xxx")}
	seeds |= ruin_seeds
	archives = {"Data": (data_archive.data, data_archive.index), "Particles": (particles, tables.archive_index(particles))}
	closure_result = run.closure(seeds, archives, variant)
	copied += closure_result["files"]
	if source["pageRows"]:
		copied += stage_map_art(spec, variant, media_archive, source)
	later_sectors.enable_mapinfo(variant, terrain["sectors"])
	summary = {
		"enabled": True,
		"characters": {code: int(row[1]) for code, row in refs.items()},
		"zones": len(source["zones"]),
		"zoneIds": sorted(int(row[1]) for row in source["zones"]),
		"fortressRow": True,
		"summonFortress": summon_fortress,
		"forgeFortress": forge_fortress,
		"forgeSkipped": forge_skipped,
		"shopGoods": shop_goods,
		"gates": source["gates"],
		"gateLinks": gate_links,
		"fieldGateRegions": source["fieldGateRegions"],
		"fieldGates": field_gate_count,
		"flags": flags,
		"upgrades": sorted(refs),
		"upgradeRows": upgrade_count,
		"regions": sorted(source["regions"]),
		"sectors": [[x, y] for x, y in terrain["sectors"]],
		"tileRemap": {str(k): v for k, v in sorted(terrain["tileRemap"].items())},
		"objectRemap": {str(k): v for k, v in sorted(terrain["objectRemap"].items())},
		"tileTextureClashes": later_sectors.clashes(copied),
		"missingSounds": closure_result["missingSounds"],
		"missingEffects": closure_result["missingEffects"],
		# The marker owns the rows this run appended and the ones an
		# earlier run owned, never a native row that already held a
		# wanted symbol: the off run reaps exactly these.
		"nameSymbols": sorted((set(run.prior.get("nameSymbols", [])) & wanted_symbols) | {row[1] for row in texts}),
		"files": later_sectors.owned_files(run.prior, copied),
		"archives": archive_hashes,
		**page_ids(source),
	}
	if spec.staff_codes:
		summary["npcStandings"] = owned_standings
	write_atomically(variant.root / spec.marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
