"""
===========================================================================

later_world_import.py - the shared engine of the later-world imports.

jupiter_import and god_import are two skins of one import: admit a
pinned population export, convert the later kinds its nests name into
a character shard of their own, merge their skills, names and effects,
and merge their regions' terrain, navmesh, names and Data files into
the variant on the Alexandria catalog machinery. What differs is the
worlds' shape - admission windows, population files, the summary each
build reports - and that lives in each module's WorldImport spec and
its small shape functions. Everything mechanical lives here, once;
the population export's read, projection and stage selection live in
later_world_population, the one owner of that file's shape.

A switch off must leave the native tree behind. The variant root is
NOT re-extracted between builds: build_variant links the native tree
into the same extracted root and only fills gaps, so what a build
writes stays until another build rewrites it. The marker each import
writes is therefore the reap's enrolment: the monster pass's owned
rows and files, and the region merge's (files written, availability
sectors, region ids, zone-name prefixes; the particle files the
merged models name are enrolled with the Data files). The tile and object
catalogs need no enrolment: the Alexandria stage rebuilds both from
the native bytes on every build before any later-world merge runs,
so a build with a switch off leaves native catalogs behind on its
own. Both imports are port-only, not native.

Four worlds ride this engine (#3326). jupiter and god are driven by
their population exports end to end (add_world). muhan (waves name
kinds by level, not by nest) and hunting2 (the client's own npcpos
placements; it postdates the shard backup) drive their own monster
passes and take the shared region merge and reap through
merge_world, reap_monsters and reap_world, so the off path above is
decided once for all four. skytemple_import and arabia_import are
the other family: they merge catalogues over the variant's current
ones inside build_alexandria_variant and share their machinery
through skytemple_import; they take no WorldImport spec.

===========================================================================
"""
import build_progress
import contextlib
import json
import mmap
import os
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

sys.path.insert(0, str(Path(__file__).resolve().parent / "build"))

import alexandria_npcs as characters
from alexandria_map_tables import (
	append_rows, later_text_row, later_zone_rows, native_text_row, table_text,
)
import cap110_monsters as cap110
import cap110_skill_effects as effects
import import_vsro_alexandria as tables
import later_world_population
import published_ids
import skilldata_enc as skill_tables
import sro_pk2
import later_tables
from pin_file import read_pin_field
from prepare_client_resources import file_digest, write_atomically
from sro_paths import trees_overlap

TEXT_ROOT = Path("Media_extracted") / tables.TEXTDATA
PIN_FORMAT = "opensro-vsro-archive-pins-v1"
# The English cell of a staged textdataname row, in the v1.150 layout
# (alexandria_map_tables.native_text_row).

_verified_archives = set()
# The v1.696 archives a region merge reads. Particles carries the effect
# programs the merged models name (particle_closure); every caller pins
# this set before merge_world reads it.
MERGE_ARCHIVES = ("Map", "Media", "Data", "Particles")
# The merged Data files that seed the particle closure: the models and
# compound objects, the files whose particle sets name effect programs.
PARTICLE_SEED_EXTENSIONS = (".bsr", ".cpd")
DATA_PREFIX = "data_extracted/"
# Where the population exports come from, for the refusal below.
EXPORT_ORIGIN = ("the maintainers' extraction from an ISRO-R shard backup "
	"(research/investigations/later-sources-3247); it is not in the repository "
	"or a public clone")


# ================
# missing_export
#
# The one refusal for a later-world import switched on without its
# population export. The exports are operator data, never committed and
# never defaulted, so a contributor's build stops here, before any
# archive is read, with the variable to set and the switch that builds
# without it - not deep in the import on a path that does not exist.
# ================
def missing_export(flag, env, what):
	return SystemExit(
		f"{flag} is on, but {env} is not set. {flag} needs {what}, {EXPORT_ORIGIN}. "
		f"Set {env} to it, or turn {flag} off in apps/server/config/shard-settings.json "
		f"to build the variant without it.")


# ================
# WorldImport
#
# One later world's import spec: the names it reads and writes, the
# export worlds it requires, and the shape functions that are truly
# its own (which groups its nests claim, what admits a kind, which
# population files it writes, what its summary reports, which regions
# it covers). Frozen: a spec is a fact about the world, not state.
#
# A world whose population the nest export drives fills every field
# (jupiter, god). A world whose kinds no nest export names drives
# its own monster pass on the same merge and reap (muhan's waves,
# hunting2's client placements): its export-driving fields stay
# empty, and add_monsters / add_world refuse such a spec by name -
# merge_world, reap_monsters and reap_world are its entry points.
# ================
@dataclass(frozen=True)
class WorldImport:
	label: str
	flag: str
	root_env: str
	character_shard: str
	skill_shard: str
	marker: str
	pin_file: Path
	pin_sentence: str
	region_label: str
	population_files: tuple
	requires: str | None = None
	source_env: str = ""
	population_name: str = ""
	source_sha256: str = ""
	worlds_required: tuple = ()
	info_prefixes: tuple = ()
	claim_groups: Callable = None
	admit: Callable = None
	build_populations: Callable = None
	summarize_populations: Callable = None
	regions_of: Callable = None
	# A claimed kind another layer may already have staged is placed on
	# its standing row, never staged twice (one codename, one row).
	# Off, stage_kinds refuses such a kind by name.
	place_standing: bool = False


#============================================================================
# Flags and pins
#============================================================================


# ================
# archive_pins
# ================
def archive_pins(spec):
	"""The pinned v1.696 archive hashes (v1696_archive_pins.json beside this tool)."""
	return read_pin_field(spec.pin_file, PIN_FORMAT, "archives")


# ================
# client_root
#
# The v1.696 client folder an import reads: the caller's, else the root
# environment variable's. An empty or unset value refuses. Not
# Path("") tested by str(): that is ".", the working directory, which
# then fails the pin check with a misleading archive message.
# ================
def client_root(given, root_env, env=os.environ):
	named = str(given or "").strip() or env.get(root_env, "").strip()
	if not named:
		raise SystemExit(f"Pass the v1.696 client folder or set {root_env}.")
	return Path(named)


# ================
# require_pin
#
# The v1.696 archives against their pins, before any of them is read:
# a missing or changed archive fails the build. A process verifies
# each archive once. The pins come through the caller's own
# archive_pins so a test can stand pins in for an import module.
# ================
def require_pin(spec, root, names, pins_for):
	pins = pins_for()
	for name in names:
		path = Path(root) / f"{name}.pk2"
		key = str(path.resolve())
		if key in _verified_archives:
			continue
		expected = pins.get(name)
		if expected is None:
			raise SystemExit(f"{spec.pin_file.name} pins no {name}.pk2; pin the archive before reading it")
		if not path.is_file():
			raise SystemExit(f"{path} not found; --v1696-root must be the pinned v1.696 client folder")
		actual = file_digest(path)
		if actual != expected:
			raise SystemExit(
				f"{path} does not match the pinned v1.696 archive: sha256 is {actual}, pinned is {expected}. "
				+ spec.pin_sentence
			)
		_verified_archives.add(key)


# ================
# require_pairing
#
# A world whose kinds join another import's template refuses its own
# switch without that import's, before anything is read - the same
# refusal the server makes at load.
# ================
def require_pairing(spec, env=os.environ):
	if spec.requires and env.get(spec.requires, "").strip().lower() not in tables.FLAG_ON:
		raise ValueError(f"{spec.flag} requires {spec.requires} (its population and drops)")


# ================
# later_object_text
#
# The later client's name table as one text: v1.696's shard index
# followed, a VSRO flat table read as itself (the shard owner,
# later_tables.Archive.text).
# ================
def later_object_text(read):
	return read.text("textdata_object.txt")


#============================================================================
# The monster import
#============================================================================


# npcchat.txt: service, codename, base speech, quest speech.
CHAT_COLUMNS = 4


# ================
# merge_layer_chat
#
# The npcchat rows the later client authors for a layer's staged kinds,
# added where the tree has none; returns the codes this build owns. A
# code the tree already talks for keeps its row and stays unowned, so
# the off reap never strips a native or earlier-layer row. read is the
# later client's later_tables.Archive.
# ================
def merge_layer_chat(read, text_root, codes, prior_codes):
	path = text_root / "npcchat.txt"
	owned_before = set(prior_codes)
	kept = [row for row in tables.table_rows(path.read_bytes()) if not (len(row) > 1 and row[1] in owned_before)]
	current = {row[1] for row in kept if len(row) > 1}
	later = [row[:CHAT_COLUMNS] for row in read.rows("npcchat.txt")
		if len(row) >= CHAT_COLUMNS and row[0] == "1" and row[1] in codes]
	added = [row for row in later if row[1] not in current]
	write_atomically(path, cap110.encode_rows(kept + added))
	return sorted(row[1] for row in added)


# ================
# reap_layer_chat
#
# The off half of merge_layer_chat: the chat rows a previous build
# owned leave the table. No archive is read.
# ================
def reap_layer_chat(text_root, prior_codes):
	path = Path(text_root) / "npcchat.txt"
	owned = set(prior_codes)
	if not owned or not path.exists():
		return
	rows = tables.table_rows(path.read_bytes())
	write_atomically(path, cap110.encode_rows([row for row in rows if not (len(row) > 1 and row[1] in owned)]))


# ================
# reap_monsters
#
# The monster half of a switch off: the previous build's enrolled
# rows leave the shared tables, and every file the import owns is
# unlinked. The marker goes last - it is the enrolment both reaps
# read.
# ================
def reap_monsters(spec, output, prior):
	text_root = output / TEXT_ROOT
	if prior:
		reap_layer_chat(text_root, prior.get("chatCodes", []))
		effects.reap_later_effects(text_root, prior)
		text_path = text_root / "textdataname.txt"
		write_atomically(text_path, cap110.encode_rows(cap110.drop_symboled_rows(characters.translation_rows(text_path.read_bytes()), set(prior.get("nameSymbols", [])))))
	for name in (spec.character_shard, spec.skill_shard) + tuple(filename for _, filename in spec.population_files):
		(text_root / name).unlink(missing_ok=True)
	cap110.unlist_shard(text_root, "characterdata.txt", spec.character_shard)
	cap110.unlist_shard(text_root, "skilldata.txt", spec.skill_shard)
	(output / spec.marker).unlink(missing_ok=True)


# ================
# add_monsters
#
# enabled and sub_enabled are the import module's own flag reads (a
# sub-flag pairing refusal, where the world has one, is the module's
# before it delegates). Off, only the enrolled outputs are reaped and
# no archive is read.
# ================
def add_monsters(spec, v1696_root, native, output, source_root, enabled, sub_enabled, pins_for):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError(f"{spec.label} overlay must be separate from native extraction")
	marker = output / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	text_root = output / TEXT_ROOT
	if not enabled:
		reap_monsters(spec, output, prior)
		return {"enabled": False}
	if spec.claim_groups is None:
		raise ValueError(f"{spec.label} import drives its own monster pass; add_monsters does not serve it")
	require_pairing(spec)
	if not v1696_root:
		raise SystemExit(f"Pass the v1.696 client folder or set {spec.root_env}.")
	require_pin(spec, v1696_root, ("Media",), pins_for)
	if not source_root and not os.environ.get(spec.source_env):
		raise missing_export(spec.flag, spec.source_env, "its population export folder")
	source_root = Path(source_root or os.environ[spec.source_env])
	export = later_world_population.read_population(spec, source_root)
	# The export's nests also place the worlds' NPCs (believers, commerce
	# and garrison rows, all level 0): roster content, not monsters.
	# They stay out of every population for the NPC slice to place.
	npc_rows = sum(1 for row in export["rows"] if row["Codename"].startswith("NPC_"))
	rows = [row for row in export["rows"] if not row["Codename"].startswith("NPC_")]
	claimed = spec.claim_groups(rows, sub_enabled)
	with open(Path(v1696_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		index = tables.archive_index(media)

		# ================
		# read
		# ================
		read = later_tables.Archive.media(media, index)


		later = later_tables.characters(read)
		claims = {}
		for family, codes in claimed.items():
			for code in codes:
				claims.setdefault(code, []).append(family)
		refs = {}
		for code in sorted(claims):
			if code not in later:
				raise ValueError("claimed monster has no v1.696 character row: " + code)
			if spec.admit(code, later[code], claims[code]):
				refs[code] = characters.convert_character(later[code])
		for family, codes in claimed.items():
			missing = sorted(codes - set(refs))
			if missing:
				raise ValueError(f"{spec.label} {family} nests name unadmitted monsters: {missing}")
		staged = stage_kinds(spec.label, read, later_world_population.staged_refs(spec, text_root, refs), text_root, prior,
			spec.character_shard, spec.skill_shard,
			lambda code: code.startswith(spec.info_prefixes))
		populations = spec.build_populations(rows, sub_enabled)
		for group, filename in spec.population_files:
			population_path = text_root / filename
			if group in populations:
				write_atomically(population_path, (json.dumps(populations[group]) + "\n").encode())
			else:
				population_path.unlink(missing_ok=True)
		summary = {"enabled": True, "npcRows": npc_rows,
			"characters": staged["characters"], "skills": staged["skills"],
			**spec.summarize_populations(populations, rows, claimed, refs, sub_enabled),
			"animationBases": staged["animationBases"], "effectBases": staged["effectBases"], "characterInfo": staged["characterInfo"], "nameSymbols": staged["nameSymbols"],
			"sourcePopulationSha256": spec.source_sha256,
			"populationFileSha256": sro_pk2.digest((source_root / spec.population_name).read_bytes())}
		write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
		return summary


#============================================================================
# Kind staging, shared by every later-world monster pass
#============================================================================


# ================
# fill_layer_english
#
# Give a staged name row the English its layer authors (english maps
# symbol to text) where the later client left the English cell a
# placeholder; a shipped translation stays. The row is the layer's, so
# its text is too, and the layer's off path reaps both: an entry in the
# retail completion catalog (englishCompletions/) would outlive the
# layer and fail every build without it (#4466).
# ================
def fill_layer_english(texts, english):
	for row in texts:
		if row[1] in english and characters.is_placeholder_text(row[characters.TEXT_ENGLISH_COLUMN]):
			row[characters.TEXT_ENGLISH_COLUMN] = english[row[1]]


# ================
# allocation_codes
#
# The order characters allocate in: the codes in first, in that order,
# then the rest as given. A caller's priority list keeps the ids an
# earlier family had before a second family joined its import, on a
# clean tree and on a rebuild alike.
# ================
def allocation_codes(codes, first=()):
	codes = list(codes)
	present = set(codes)
	lead = list(dict.fromkeys(code for code in first if code in present))
	return lead + [code for code in codes if code not in set(lead)]


# ================
# stage_kinds
#
# Stage converted later kinds into the variant: allocate their
# identities beside every other shard, merge the skills they name into
# the import's skill shard, write the character and skill shards and
# the skill manifest, add their names, and merge their skill effects
# and characterinfo rows. A staged skill's summon references close the
# same way its chain links do: the summoned kind is staged with the
# summoner (or renumbered onto the standing kind it names), so no
# staged summon is left naming a later-client identity. refs maps
# codename to its converted row and
# is renumbered in place; info_owned picks the characterinfo rows the
# import claims; allocation_order names codes that allocate before the
# rest (allocation_codes); extra_skills names skills to stage that no
# kind's skill columns reach, and authored_skills are whole skill rows the
# import writes itself (port-only content no client carries), staged the
# same way under identities above the later client's. unnamed names kinds
# the later client authors with a name symbol it gives no text row (Muhan's
# change forms, all SN_MOB_MUHAN_SOLO_A_75 in v1.696): they are staged
# without one, as the client ships them; every other name without a row refuses, by
# symbol. english maps a name symbol to the English the layer authors
# for it (fill_layer_english). A kind the tree already holds (native,
# or an earlier layer's) refuses by name: one codename stands in one
# row, so an import places such a kind on its own row instead of
# staging it (hunting2). read is the later client's later_tables.Archive:
# the client's skills are read the way the client reads them
# (skilldata_enc.client_skill_rows), its encrypted set when it ships
# one, else the plain manifest. extra_effect_bases names animation sets
# a staged kind plays as an ambient effect, which its skill columns never
# reach (the summon flowers' EFFECT_AM_STRUCTURE_ rows). Returns the
# summary keys every later-world marker records, so the reap finds
# exactly what this build owned.
# ================
def stage_kinds(label, read, refs, text_root, prior, character_shard, skill_shard, info_owned, extra_skills=(),
		unnamed=frozenset(), english=None, allocation_order=(), extra_effect_bases=(), authored_skills=()):
	native_chars = cap110.tree_characters(text_root, character_shard)
	standing = sorted(set(refs) & {r[2] for r in native_chars if len(r) > 2})
	if standing:
		raise ValueError(f"{label} kinds {standing}: each already stands in the character tables")
	occupied = published_ids.occupied_objects(text_root, (character_shard,))
	native_skills = cap110.tree_skills(text_root, skill_shard)
	client_skills = [r for r in skill_tables.client_skill_rows(read) if len(r) > 3 and r[1].isdigit()]
	# Skills no staged kind names in its skill columns (a Muhan change
	# form's BUFF01, cast by its NPC) are staged by codename.
	extra = {r[3]: int(r[1]) for r in client_skills if r[3] in set(extra_skills)}
	if set(extra_skills) - set(extra):
		raise ValueError(f"{label} skills absent from the later client: {sorted(set(extra_skills) - set(extra))}")
	authored = []
	if authored_skills:
		later_skill_codes = {r[3] for r in client_skills}
		clashing = sorted(r[3] for r in authored_skills if r[3] in later_skill_codes)
		if clashing:
			raise ValueError(f"{label} authored skills the later client already has: {clashing}")
		top = max(int(r[1]) for r in client_skills)
		authored = [[row[0], str(top + i + 1), *row[2:]] for i, row in enumerate(authored_skills)]
		client_skills = client_skills + authored
	# A staged skill's summon references name later-client characters.
	# Grow refs until every summon a staged skill carries resolves: a
	# kind the tree already holds is renumbered to its tree identity
	# below, any other is staged with the kinds that summoned it, with
	# its own skills (and their summons) joining the same closure. A
	# reference no later character carries refuses: joined by codename,
	# never by the later client's identity.
	later_chars = later_tables.characters(read)
	later_char_codes = {int(r[1]): code for code, r in later_chars.items() if len(r) > 1 and r[1].isdigit()}
	native_char_ids = {r[2]: int(r[1]) for r in native_chars if len(r) > 2 and r[1].isdigit()}
	native_skill_codes = {r[3] for r in native_skills if r[0] == "1"}
	while True:
		needed = {int(s) for r in refs.values() for s in r[89:99] if int(s)}
		needed |= set(extra.values()) | {int(row[1]) for row in authored}
		selected = cap110.skill_closure(client_skills, needed, native_skill_codes)
		grown = False
		for row in selected.values():
			if row[3] in native_skill_codes:
				continue
			for cell in cap110.skill_summon_ref_cells(row):
				summoned = int(row[cell])
				if not summoned:
					continue
				code = later_char_codes.get(summoned)
				if code is None:
					raise ValueError(f"{label} skill {row[3]} summons character {summoned}, "
						"which the later client does not carry")
				if code in refs or code in native_char_ids:
					continue
				refs[code] = characters.convert_character(later_chars[code])
				grown = True
		if not grown:
			break
	allocated = cap110.allocate_characters(occupied,
		allocation_codes(sorted(refs), allocation_order), prior.get("characters", {}))
	for code, row in refs.items():
		row[1] = str(allocated[code])
	added, skill_map = cap110.merge_skills(native_skills, client_skills, needed, prior.get("skills", {}))
	# merge_skills copies the summon references raw; renumber them like
	# every other identity it rewrites, onto the staged or standing
	# kind each names.
	tree_char_ids = {**native_char_ids, **allocated}
	for row in added:
		for cell in cap110.skill_summon_ref_cells(row):
			summoned = int(row[cell])
			if not summoned:
				continue
			code = later_char_codes.get(summoned)
			if code is None or code not in tree_char_ids:
				raise ValueError(f"{label} skill {row[3]} summons character {summoned}, "
					"which no staged or standing kind carries")
			row[cell] = str(tree_char_ids[code])
	for row in refs.values():
		row[89:99] = [str(skill_map[int(s)]) if int(s) else "0" for s in row[89:99]]
	# Sorted by identity: the codename set has no stable order, and a
	# rebuild should write the same bytes.
	write_atomically(text_root / character_shard, cap110.encode_rows(sorted(refs.values(), key=lambda row: int(row[1]))))
	write_atomically(text_root / skill_shard, cap110.encode_rows(added))
	cap110.list_shard(text_root, "characterdata.txt", character_shard)
	cap110.list_shard(text_root, "skilldata.txt", skill_shard)
	base_text = (text_root / "textdataname.txt").read_bytes()
	known = {r[1] for r in characters.translation_rows(base_text) if len(r) > 1}
	wanted = {r[5] for r in refs.values()} - known
	object_raw = b"\xff\xfe" + later_object_text(read).encode("utf-16-le")
	texts = [[r[0], r[1], r[2], "", "", r[5], r[4], r[7], r[8], r[9], ""] for r in
		(later_text_row(row) for row in characters.translation_rows(object_raw)) if len(r) >= 10 and r[1] in wanted]
	fill_layer_english(texts, english or {})
	required = {r[5] for code, r in refs.items() if code not in unnamed} - known
	missing = required - {r[1] for r in texts}
	if missing:
		raise ValueError(f"missing {label} monster names: {sorted(missing)}")
	# Name rows a previous build owned leave with the species that
	# named them: the marker's list is the previous build's owned set.
	stale_names = set(prior.get("nameSymbols", [])) - {r[5] for r in refs.values()}
	if stale_names:
		base_text = cap110.encode_rows(cap110.drop_symboled_rows(characters.translation_rows(base_text), stale_names))
	write_atomically(text_root / "textdataname.txt", characters.append_rows(base_text, texts))
	# Same rule for the characterinfo rows: a species no longer
	# referenced loses its row, one still referenced keeps it.
	presentation = effects.stage_later_effects(effects.LaterEffects(text_root, effects.later_skill_effect_text(read),
		{r[3] for r in added} | set(extra_effect_bases), info_owned, refs, prior))
	return {
		"characters": {c: int(r[1]) for c, r in refs.items()}, "skills": {r[3]: int(r[1]) for r in added},
		**presentation,
		# Owned names follow characters.owned_name_symbols (#3762).
		"nameSymbols": characters.owned_name_symbols(texts, prior.get("nameSymbols", []),
			{r[5] for r in refs.values()}),
	}


#============================================================================
# The variant-side merge (port-only, not native). The tile and object
# catalog machinery it remaps onto lives in build_alexandria_variant
# (the Alexandria merge owns it) and is imported lazily; the name-table
# helpers are alexandria_map_tables'. The population is add_monsters.
#============================================================================


# ================
# merge_region_tables_record
#
# The native regioncode.txt and textzonename.txt with one world's
# regions' rows from the v1.696 tables: a region code replaces the
# native placeholder of its id, and each region's zone names join by
# id and by code prefix, as the Alexandria map merge does. The code
# prefixes ride along for the reap, which must find the zone rows
# again in a tree it did not merge. later is {file name: bytes}, each
# table's shard index with its shards (Archive.snapshot).
# ================
def merge_region_tables_record(native, later, region_ids):
	id_strings = {str(region_id) for region_id in region_ids}
	native_regions = {row[1]: row for row in tables.table_rows(native["regioncode.txt"]) if len(row) >= 4}
	source = later_tables.Archive.of(later)
	code_rows = [
		row for row in source.rows("regioncode.txt")
		if len(row) >= 4 and row[1] in id_strings and row[2] != "xxx"
		and native_regions.get(row[1], [0, 0, "xxx"])[2] == "xxx"
	]
	replaced = {row[1] for row in code_rows}
	kept = [
		row for row in tables.table_rows(native["regioncode.txt"]) if len(row) < 2 or row[1] not in replaced
	]
	regioncode = (
		append_rows(b"\xff\xfe" + table_text(kept).encode("utf-16-le"), code_rows)
		if replaced else append_rows(native["regioncode.txt"], code_rows)
	)
	prefixes = tuple(sorted({row[2] + "_" for row in code_rows}))
	native_zone_keys = {row[1] for row in tables.table_rows(native["textzonename.txt"]) if len(row) > 1}
	zone_rows = [
		native_text_row(row) for row in later_zone_rows(source)
		if len(row) >= 10 and (row[1] in id_strings or row[1].startswith(prefixes))
		and row[1] not in native_zone_keys
	]
	return {
		"regioncode.txt": regioncode,
		"textzonename.txt": append_rows(native["textzonename.txt"], zone_rows)
	}, {"regionCodes": len(code_rows), "zoneNames": len(zone_rows)}, prefixes


# ================
# merge_region_tables
# ================
def merge_region_tables(native, later, region_ids):
	"""merge_region_tables_record without the reap's prefixes (hunting2's shape)."""
	merged, summary, _prefixes = merge_region_tables_record(native, later, region_ids)
	return merged, summary


# ================
# add_world
#
# An export-driven world's whole import: the pairing and pin checks,
# the pinned population export, the regions it covers, and the merge
# itself (merge_world). A spec with no export-driving shape refuses
# here: that world drives its own monster pass (see WorldImport).
# ================
def add_world(spec, native, out, v1696_root, source_root, sub_enabled, pins_for):
	if spec.regions_of is None:
		raise ValueError(f"{spec.label} import drives its own monster pass; add_world does not serve it")
	native, out = Path(native), Path(out)
	require_pairing(spec)
	v1696_root = client_root(v1696_root, spec.root_env)
	source_root = source_root or os.environ.get(spec.source_env, "")
	if not source_root:
		raise missing_export(spec.flag, spec.source_env, "its population export folder")
	require_pin(spec, v1696_root, MERGE_ARCHIVES, pins_for)
	export = later_world_population.read_population(spec, source_root)
	regions = spec.regions_of(export, sub_enabled)
	return merge_world(spec, native, out, v1696_root, regions,
		lambda: add_monsters(spec, v1696_root, native, out, source_root, True, sub_enabled, pins_for))


# ================
# merge_world
#
# One world's variant-side merge over a resolved region set: the
# regions' terrain remapped onto the merged tile catalog, their
# navmesh and availability bits, every Data file the native tree
# lacks and the particle closure of its models, the regions' minimap
# tiles and names, and the monster
# population (build_monsters, the caller's own pass, run last).
#
# The variant root is reused across builds (see the header): the
# merge enrols what it writes in the marker's regionMerge record -
# every file it writes (unioned with the previous build's record, so
# a file an earlier build wrote and this one merely kept is still
# enrolled), the availability sectors, the region ids and the zone
# prefixes. The two catalogs are not enrolled: the Alexandria stage
# rebuilds tile2d.ifo and object.ifo from the native bytes on every
# build before this merge runs. The availability bits and the two
# name tables are undone from the record itself (reap_regions).
# ================
def merge_world(spec, native, out, v1696_root, regions, build_monsters):
	import variant_files as variant
	native, out = Path(native), Path(out)
	v1696_root = Path(v1696_root)
	# Each pass is a named, timed phase: r204l spent minutes here with no
	# line printed (#4337, blind spot B3).
	phases = build_progress.Phases(f"{spec.label} merge")
	# The temple sets' named interiors are dungeon regions (bit 15):
	# no sector terrain exists for them - their geometry is the DOF
	# tree the Data pass below copies, published into the client's
	# dungeon catalogue by its own slice. Only outdoor regions take
	# sector files; the interiors take their authored nav data.
	local_regions = [region_id for region_id in regions if region_id & 0x8000]
	sectors = [tables.region_xy(region_id) for region_id in regions if not region_id & 0x8000]
	textdata = Path("Media_extracted") / tables.TEXTDATA
	marker = out / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	prior_record = prior.get("regionMerge") or {}
	written = set(prior_record.get("files", []))

	phases.enter("map")
	# Map: the regions' files, their terrain remapped onto the catalog
	# the Alexandria merge left, and the ground textures they paint.
	map_path, map_handle, map_data = tables.open_archive(v1696_root, "Map")
	try:
		map_index = tables.archive_index(map_data)
		terrains, tile_ids, map_missing = {}, set(), []
		for sector_x, sector_y in sectors:
			for archive_path in tables.region_files(sector_x, sector_y):
				entry = map_index.get(archive_path)
				if entry is None:
					map_missing.append(archive_path)
					continue
				stored = sro_pk2.payload(map_data, entry)
				if archive_path.endswith(".m"):
					tile_ids |= tables.terrain_tile_ids(stored)
				terrains[archive_path] = stored
		missing_terrain = [path for path in map_missing if path.endswith(".m")]
		if missing_terrain:
			raise SystemExit(f"Map.pk2 lacks terrain for {spec.region_label} regions: {missing_terrain}")
		tiles, remap = variant.merge_tile_catalog(
			(out / "Map_extracted" / "tile2d.ifo").read_bytes(),
			sro_pk2.payload(map_data, map_index["tile2d.ifo"]), tile_ids
		)
		objects = variant.merge_object_catalog(
			(out / "Map_extracted" / "object.ifo").read_bytes(),
			sro_pk2.payload(map_data, map_index["object.ifo"])
		)
		variant.replace_file(out / "Map_extracted" / "tile2d.ifo", tiles)
		variant.replace_file(out / "Map_extracted" / "object.ifo", objects)
		for archive_path, stored in sorted(terrains.items()):
			if archive_path.endswith(".m"):
				stored = variant.remap_terrain(stored, remap)
			target = out / "Map_extracted" / archive_path
			variant.replace_file(target, stored)
			written.add(target.relative_to(out).as_posix().lower())
		later_tiles = tables.tile_catalog(sro_pk2.payload(map_data, map_index["tile2d.ifo"]))
		textures = 0
		for tile_id in sorted(tile_ids):
			name = later_tiles[tile_id][1].replace("\\", "/")
			entry = map_index.get("tile2d/" + name.lower())
			target = out / "Map_extracted" / "tile2d" / name
			if entry is None:
				map_missing.append("tile2d/" + name)
			elif not target.exists():
				variant.replace_file(target, sro_pk2.payload(map_data, entry))
				written.add(target.relative_to(out).as_posix().lower())
				textures += 1
	finally:
		map_data.close()
		map_handle.close()

	phases.enter("data")
	# Data: every file the native tree lacks (the regions' objects and
	# the monsters' models), the regions' navmesh, their availability.
	data_root = out / "Data_extracted"
	present = variant.lower_paths(data_root)
	data_added = variant.add_missing_files(
		v1696_root, "Data", data_root, present, ("navmesh/",)
	)
	written |= {"data_extracted/" + path for path in variant.lower_paths(data_root) - present}
	data_path, data_handle, data_data = tables.open_archive(v1696_root, "Data")
	try:
		data_index = tables.archive_index(data_data)
		nav_added = 0
		for sector_x, sector_y in sectors:
			nav = tables.navmesh_path(sector_x, sector_y)
			entry = data_index.get(nav)
			if entry is None:
				raise SystemExit(f"Data.pk2 has no {nav}; the {spec.region_label} regions are incomplete")
			target = out / "Data_extracted" / nav
			variant.replace_file(target, sro_pk2.payload(data_data, entry))
			written.add(target.relative_to(out).as_posix().lower())
			nav_added += 1
		for region_id in local_regions:
			nav = f"navmesh/ainavdata_{region_id}.dat"
			entry = data_index.get(nav)
			if entry is None:
				raise SystemExit(f"Data.pk2 has no {nav}; the {spec.region_label} regions are incomplete")
			target = out / "Data_extracted" / nav
			variant.replace_file(target, sro_pk2.payload(data_data, entry))
			written.add(target.relative_to(out).as_posix().lower())
			nav_added += 1
	finally:
		data_data.close()
		data_handle.close()
	phases.enter("availability")
	mapinfo = out / "Data_extracted" / "navmesh" / "mapinfo.mfo"
	variant.replace_file(mapinfo, variant.enable_regions(mapinfo.read_bytes(), sectors))

	phases.enter("particles")
	# Particles: the effect programs the merged models name, and what
	# those programs use. The Data pass above copies the models alone.
	particles = particle_closure(native, out, v1696_root, written)
	written |= set(particles["added"])

	phases.enter("media")
	# Media: the regions' minimap tiles and their code and zone rows.
	media_path, media_handle, media_data = tables.open_archive(v1696_root, "Media")
	try:
		media_index = tables.archive_index(media_data)
		native_media = variant.lower_paths(native / "Media_extracted")
		minimaps = 0
		for sector_x, sector_y in sectors:
			name = f"minimap/{sector_x}x{sector_y}.ddj"
			entry = media_index.get(name)
			if entry is not None and name not in native_media:
				target = out / "Media_extracted" / name
				variant.replace_file(target, sro_pk2.payload(media_data, entry))
				written.add(target.relative_to(out).as_posix().lower())
				minimaps += 1

		# v1.696 keeps its zone names in shards the index names; they
		# ride along so the merge reads the rows, not the index.
		later_files = later_tables.Archive.media(media_data, media_index).snapshot(("regioncode.txt", "textzonename.txt"))
	finally:
		media_data.close()
		media_handle.close()
	current_tables = {name: (out / textdata / name).read_bytes() for name in ("regioncode.txt", "textzonename.txt")}
	merged_tables, table_summary, prefixes = merge_region_tables_record(current_tables, later_files, regions)
	for name, content in merged_tables.items():
		variant.replace_file(out / textdata / name, content)

	phases.enter("monsters")
	monsters = build_monsters()
	phases.done()
	record = {
		"files": sorted(written),
		"sectors": sorted({tuple(sector) for sector in prior_record.get("sectors", [])} | set(sectors)),
		"regions": sorted({int(region) for region in prior_record.get("regions", [])} | set(regions)),
		"prefixes": sorted(set(prior_record.get("prefixes", [])) | set(prefixes)),
	}
	enrolled = cap110.read_json(marker)
	enrolled["regionMerge"] = record
	write_atomically(marker, (json.dumps(enrolled, indent=2) + "\n").encode())
	return {
		"enabled": True, "regions": len(regions), "localRegions": len(local_regions), "mapFilesAdded": len(terrains),
		"tileTexturesAdded": textures, "mapFilesMissing": sorted(map_missing),
		"dataFilesAdded": data_added, "navmeshAdded": nav_added, "minimapTiles": minimaps,
		"particleFilesAdded": len(particles["added"]), "particleGaps": particles["gaps"],
		**table_summary, "monsters": monsters
	}


# ================
# particle_closure
#
# The particle half of a region merge. The Data pass copies every model
# the native tree lacks, and those models' particle sets name effect
# programs (.efp) the Particles archive holds; the client's effect build
# refuses a model whose program it cannot resolve. So every model and
# compound object the merge has enrolled - this build's and earlier
# builds' alike, since a kept variant may hold models an older build
# merged without their effects - seeds the closure walk the Sky Temple
# and Arabia imports use, over the v1.696 Data and Particles archives.
#
# Later-client content ships with holes, so the walk tolerates them
# (the Arabia posture) and the summary names them; it never invents
# a missing file. Returns the files this build wrote, as enrolment
# paths (the record's lower-case, overlay-relative form), and the gaps.
# ================
def particle_closure(native, out, v1696_root, written, closure=None, archives=None):
	if closure is None:
		import skytemple_import
		closure = skytemple_import.copy_resource_closure
	archives = archives or closure_archives
	seeds = sorted(path[len(DATA_PREFIX):] for path in written
		if path.startswith(DATA_PREFIX) and path.endswith(PARTICLE_SEED_EXTENSIONS))
	if not seeds:
		return {"added": [], "gaps": {}}
	with archives(v1696_root) as opened:
		result = closure(seeds, opened, native, out, tolerate_gaps=True)
	added = sorted(path.lower() for path in result["files"])
	gaps = {key: result[key] for key in ("missingEffects", "missingFiles", "unparsedFiles") if result.get(key)}
	return {"added": added, "gaps": gaps}


# ================
# closure_archives
#
# The v1.696 Data and Particles archives in the closure walk's shape
# ({name: (mmap, index)}), closed when the walk is done.
# ================
@contextlib.contextmanager
def closure_archives(v1696_root):
	opened = {name: tables.open_archive(v1696_root, name) for name in ("Data", "Particles")}
	try:
		yield {name: (data, tables.archive_index(data)) for name, (_, _, data) in opened.items()}
	finally:
		for _, handle, data in opened.values():
			data.close()
			handle.close()


# ================
# availability
#
# An availability file's bytes, checked for its signature; b"" when
# the file is absent (a native tree without one enables nothing).
# ================
def availability(variant, path):
	if not path.exists():
		return b""
	raw = path.read_bytes()
	if raw[:len(variant.MFO_SIGNATURE)] != variant.MFO_SIGNATURE:
		raise ValueError(f"{path} is not a JMXVMFO availability file")
	return raw


# ================
# on_disk_path
#
# The overlay path as the file system spells it: the marker enrols
# folded, overlay-relative paths while the overlay keeps the authored
# case (`Data_extracted/`), and a case-sensitive file system would
# otherwise miss the file. Each component falls back to its directory's
# entry that folds to it; a component with no entry keeps its folded
# spelling, so the caller's unlink still means what it says.
# ================
def on_disk_path(root, relative):
	current = Path(root)
	for part in Path(relative).parts:
		direct = current / part
		if direct.exists() or not current.is_dir():
			current = direct
			continue
		match = next((entry.name for entry in current.iterdir() if entry.name.casefold() == part.casefold()), None)
		current = current / match if match else direct
	return current


# ================
# reap_regions
#
# The region half of a switch off, from the marker's regionMerge
# record: the enrolled files are unlinked (the next build's link
# stage re-links anything the native tree owns at those paths), the
# availability bits the merge set are cleared, and the two name
# tables are rebuilt without the import's rows - the region ids'
# native placeholder rows restored from the native tree's tables,
# the zone rows found by id and by the recorded code prefixes. A
# table whose native counterpart is missing is left alone: without
# it the import's rows cannot be told from native ones.
# ================
def reap_regions(spec, native, out, record):
	for relative in record.get("files", []):
		target = (out / relative).resolve()
		# The marker is the build's own file, but a path it names is
		# still checked: a reap never deletes outside the overlay.
		if out not in target.parents:
			raise ValueError(f"{spec.label} enrolled file {relative!r} is outside the overlay")
		on_disk_path(out, relative).unlink(missing_ok=True)
	sectors = [tuple(sector) for sector in record.get("sectors", [])]
	if sectors:
		import variant_files as variant
		mapinfo = out / "Data_extracted" / "navmesh" / "mapinfo.mfo"
		if mapinfo.exists():
			native_bits = availability(variant, native / "Data_extracted" / "navmesh" / "mapinfo.mfo")
			data = bytearray(availability(variant, mapinfo))
			for sector_x, sector_y in sectors:
				region_id = (sector_y << 8) | sector_x
				at, bit = variant.MFO_HEADER_BYTES + (region_id >> 3), 0x80 >> (region_id & 7)
				# A sector the native tree already enables stays enabled:
				# the merge set it again, it did not create it.
				if native_bits and at < len(native_bits) and native_bits[at] & bit:
					continue
				data[at] &= ~bit
			write_atomically(mapinfo, bytes(data))
	ids = {str(region_id) for region_id in record.get("regions", [])}
	prefixes = tuple(record.get("prefixes", []))
	out_tables = out / TEXT_ROOT
	native_tables = native / TEXT_ROOT
	regioncode = out_tables / "regioncode.txt"
	native_regioncode = native_tables / "regioncode.txt"
	if ids and regioncode.exists() and native_regioncode.exists():
		kept = [row for row in tables.table_rows(regioncode.read_bytes()) if len(row) < 2 or row[1] not in ids]
		kept_ids = {row[1] for row in kept if len(row) > 1}
		restored = [row for row in tables.table_rows(native_regioncode.read_bytes())
			if len(row) > 1 and row[1] in ids and row[1] not in kept_ids]
		write_atomically(regioncode, b"\xff\xfe" + table_text(kept + restored).encode("utf-16-le"))
	zonename = out_tables / "textzonename.txt"
	native_zonename = native_tables / "textzonename.txt"
	if zonename.exists() and native_zonename.exists():
		native_keys = {row[1] for row in tables.table_rows(native_zonename.read_bytes()) if len(row) > 1}
		kept = [row for row in tables.table_rows(zonename.read_bytes())
			if not (len(row) > 1 and (row[1] in ids or row[1].startswith(prefixes)) and row[1] not in native_keys)]
		write_atomically(zonename, b"\xff\xfe" + table_text(kept).encode("utf-16-le"))


# ================
# reap_world
#
# A switch off for the whole import: the region merge's enrolment is
# undone first (it reads the marker), then the monster pass's, which
# unlinks the marker itself. No archive is read.
# ================
def reap_world(spec, native, out):
	native, out = Path(native).resolve(), Path(out).resolve()
	if trees_overlap(native, out):
		raise ValueError(f"{spec.label} overlay must be separate from native extraction")
	marker = out / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	record = prior.get("regionMerge")
	if record:
		reap_regions(spec, native, out, record)
	reap_monsters(spec, out, prior)


#============================================================================
# Map-only worlds
#============================================================================


# ================
# map_world_enabled
# ================
def map_world_enabled(spec, env=os.environ):
	"""True only when the world's switch names an on value; unset is native."""
	return env.get(spec.flag, "").strip().lower() in tables.FLAG_ON


# ================
# write_map_marker
#
# A map-only world's monster pass: it enrols the world in its marker,
# keeping the region record merge_world then extends and the off path
# reaps. build_kinds(prior), when the layer names NPC kinds of its own
# (later_npc_kinds), stages them and returns the marker keys the reap
# reads (characters, names, chat codes).
# ================
def write_map_marker(spec, out, build_kinds=None):
	marker = Path(out) / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	record = {key: value for key, value in prior.items() if key == "regionMerge"}
	record["enabled"] = True
	if build_kinds:
		record.update(build_kinds(prior))
	write_atomically(marker, (json.dumps(record, indent=2) + "\n").encode())
	return {"enabled": True, "characters": len(record.get("characters", {}))}


# ================
# add_map_world
#
# A world that is its map alone, with no population of its own (the
# Styria Clash arena, the Survival Arena's Colosseum): the import owns
# only its spec and the rule that finds its regions in the v1.696 Media
# tables (regions_of(rows_of), rows_of(name) the rows of one table).
# Off reaps what the marker enrolled and reads no archive; on pins the
# four archives before any read, then merges the regions.
# build_kinds(prior, v1696_root) stages the layer's own NPC kinds in its
# monster pass (later_npc_kinds.stage_npc_kinds).
# ================
def add_map_world(spec, native, out, v1696_root, regions_of, pins_for=None, build_kinds=None):
	if not map_world_enabled(spec):
		reap_world(spec, native, out)
		return {"enabled": False}
	v1696_root = client_root(v1696_root, spec.root_env)
	require_pin(spec, v1696_root, MERGE_ARCHIVES, pins_for or (lambda: archive_pins(spec)))
	_, handle, media = tables.open_archive(v1696_root, "Media")
	try:
		regions = regions_of(later_tables.Archive.media(media, tables.archive_index(media)).rows)
	finally:
		media.close()
		handle.close()
	kinds = (lambda prior: build_kinds(prior, v1696_root)) if build_kinds else None
	return merge_world(spec, native, out, v1696_root, regions, lambda: write_map_marker(spec, out, kinds))
