"""
===========================================================================

cap110_item_import.py - stage and verify optional degree 10/11 equipment

Port-only, not native. Off unless SRO_CAP110_ITEMS is 1/on/true. Called by
the Alexandria builder after its native links and NPC texts exist. The CLI
builds an isolated overlay for review; it never enables the running stack.
Native files win in resource lookup. Atomic replacement breaks hard links
instead of writing through them. No retail tables are committed to Git.

===========================================================================
"""
import argparse
import base64
from contextlib import ExitStack
import json
import mmap
from pathlib import Path
import re
import subprocess

from content import alexandria_npcs as text_tables
from cap110 import cap110_items as items
from core import child_outputs
from vsro import import_vsro_alexandria as tables
from core import published_ids
from core import game_tree, sro_pk2
from content import later_tables
from content import variant_tables
from core.atomic_write import write_atomically
from core.sro_paths import GAME_ARCHIVE_ROOT, REPO_ROOT, checkout_state_path, shared_cache_path, trees_overlap
from core import build_env

FLAG = "SRO_CAP110_ITEMS"
REPORT_NAME = ".opensro-cap110-items.json"
# The later client archives an import reads its rows and resources from.
FOLDERS = ("Data", "Media", "Particles")
TEXT_FOLDER = game_tree.TEXTDATA_FOLDER
GLOW_FOLDER = game_tree.RESINFO_FOLDER
GLOW_TABLE = "itemoption.txt"
GLOW_TIERS = "itemtypenumber.txt"
RARE_TABLE = "itemrare.txt"
PARSED_EXTENSIONS = (".bsr", ".bmt", ".efp", ".cpd")


# ================
# enabled
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# read_item_tables
#
# Every client's item rows, through the shard owner
# (later_tables.Archive, which refuses a path or a repeated entry). The item index also names only itemdata_<n>.txt
# shards: the band the importers mint their own shards in.
# ================
ITEM_SHARD = re.compile(r"itemdata_\d+\.txt", re.IGNORECASE)


def read_item_tables(read):
	names = read.files("itemdata.txt")
	if not all(ITEM_SHARD.fullmatch(name) for name in names):
		raise ValueError(f"invalid item manifest: {names}")
	return [row for name in names for row in tables.table_rows(read(name))]


# ================
# normalized_path
# ================
def normalized_path(value):
	name = sro_pk2.fold_ascii(value.replace("\\", "/"))
	if not name or any(part in ("", ".", "..") or ":" in part for part in name.split("/")):
		raise ValueError(f"unsafe resource path: {value!r}")
	return name


# The resource audit (analysis/cap110_asset_dependencies.mjs) and where
# its outcomes are kept: by content, in the shared content cache
# (sro_paths.shared_cache_path), so items, avatars, pets and the later
# layers read one parse of the same resource across steps and builds.
AUDIT_SCRIPT = REPO_ROOT / "scripts" / "analysis" / "cap110_asset_dependencies.mjs"
AUDIT_CACHE = "resource-audit"
_audit_code = None


# ================
# audit_code
#
# What the audit can run (codeStamp.mjs codeHash over its module closure),
# once per process: a kept outcome is this parser code's.
# ================
def audit_code():
	global _audit_code
	if _audit_code is None:
		from variant import variant_stamp
		_audit_code = variant_stamp.code_stamp("codeHash", AUDIT_SCRIPT)
	return _audit_code


# ================
# audit_key
#
# One request's outcome key: the parser code and the whole request (the
# resource's bytes, its path, which names its type, and every option the
# importer's posture adds), canonically serialised.
# ================
def audit_key(request):
	document = json.dumps({"code": audit_code(), "request": request}, sort_keys=True, separators=(",", ":"))
	return sro_pk2.digest(document.encode("utf-8"))


def audit_cache_path(key):
	return shared_cache_path(AUDIT_CACHE) / key[:2] / f"{key}.json"


# ================
# kept_outcome
#
# A kept outcome, or None: a missing or unreadable record, or one of
# another shape, is a miss.
# ================
def kept_outcome(key):
	try:
		outcome = json.loads(audit_cache_path(key).read_bytes())
	except (OSError, ValueError):
		return None
	if isinstance(outcome, dict) and (isinstance(outcome.get("dependencies"), list) or isinstance(outcome.get("error"), str)):
		return outcome
	return None


def keep_outcome(key, outcome):
	try:
		write_atomically(audit_cache_path(key), json.dumps(outcome, separators=(",", ":")).encode("utf-8"))
	except OSError:
		# An outcome that cannot be kept is parsed again next time, no more.
		pass


# ================
# run_audit
#
# One audit process over requests: an outcome per request, in order.
# ================
def run_audit(requests):
	# The audit answers on stdout and writes no file, and reads nothing
	# but the requests on its stdin (cap110_asset_dependencies.mjs reads
	# fd 0 only), which the step composed from reads already recorded.
	# Its code is in the step's code key: this module names the script.
	with child_outputs.read_only(reads=()):
		result = subprocess.run(
			["node", str(AUDIT_SCRIPT)],
			input=json.dumps(requests), capture_output=True, text=True, encoding="utf-8", check=False
		)
	if result.returncode != 0:
		# The exit status names a child killed from outside (empty stderr,
		# as under memory pressure on 2026-11-15); stderr alone said nothing.
		raise ValueError(f"resource dependency audit failed (exit {result.returncode}):\n{result.stderr}")
	outcomes = json.loads(result.stdout)
	if len(outcomes) != len(requests):
		raise ValueError("resource parser response count mismatch")
	return outcomes


# ================
# audit_outcomes
#
# One entry per request, in request order: its dependency list, or the
# ValueError of its own parse. Kept outcomes are read back; the rest go
# to one audit process (none when every one is kept). A resource the
# audit refused fails alone (cap110_asset_dependencies.mjs outcome): the
# batch splitting this replaces cost the v1.696 Arabia closure about
# 170 s. A failed audit process raises and keeps nothing.
# ================
def audit_outcomes(requests):
	if not requests:
		return []
	keys = [audit_key(request) for request in requests]
	outcomes = [kept_outcome(key) for key in keys]
	missing = [index for index, outcome in enumerate(outcomes) if outcome is None]
	if missing:
		for index, outcome in zip(missing, run_audit([requests[index] for index in missing])):
			outcomes[index] = outcome
			keep_outcome(keys[index], outcome)
	refused = sum("error" in outcome for outcome in outcomes)
	print(f"resource audit: {len(requests)} resources, {len(requests) - len(missing)} kept, "
		f"{len(missing)} parsed in {1 if missing else 0} run(s), {refused} refused", flush=True)
	return [
		outcome["dependencies"] if "dependencies" in outcome else ValueError(
			f"resource dependency audit refused {request.get('path', 'a weapon')}: {outcome['error']}"
		)
		for request, outcome in zip(requests, outcomes)
	]


# ================
# resource_dependencies
#
# audit_outcomes for a batch that must parse whole: the first refusal raises.
# ================
def resource_dependencies(requests):
	results = audit_outcomes(requests)
	for result in results:
		if isinstance(result, ValueError):
			raise result
	return results


# ================
# tolerant_dependencies
#
# audit_outcomes for a batch that may hold files the audit cannot parse.
# ================
def tolerant_dependencies(requests):
	return audit_outcomes(requests)


# ================
# refuse_standing_items
#
# Refuses an import whose items already stand in the tree at text_root
# (its itemdata index, own's shard left out): one codename is one row,
# and another step owning the code means two importers claim it. what
# names the import's goods in the message.
# ================
def refuse_standing_items(tree, own, codes, what):
	codes = set(codes)
	for row in later_tables.Archive.game(tree).rows("itemdata.txt", excluding=(own,)):
		if len(row) > items.CODENAME and row[items.SERVICE] == "1" and row[items.CODENAME] in codes:
			raise ValueError(f"{what} {row[items.CODENAME]} already stands in the item tables")


# ================
# copy_asset_closure
#
# Parser subprocesses receive data through stdin with no shell. Unknown
# modifier dependencies fail rather than yielding an incomplete certificate.
# ================
def copy_asset_closure(equipment, variant, archives, worn=True):
	pending = set(items.direct_assets(equipment))
	# worn is false for rows that are carried, not worn (alchemy materials,
	# tokens): they have an icon and a drop model but no worn mesh.
	# A comma pair (set armour's plain and full-set model) was already cut
	# to its plain path (items.plain_worn_models); one cell is one path.
	worn_models = resource_dependencies([{"weapon": {
		"resolvedModel": "res/" + normalized_path(row[items.MODEL]),
		"tid": list(map(int, row[items.TYPE_FIRST:items.TYPE_FOURTH + 1]))
	}} for row in equipment if row[items.MODEL] not in ("", items.UNUSED)]) if worn else []
	for row in equipment if worn else ():
		# Authored circlet rows (armor head kind 1) and jewelry have no worn
		# mesh. Keep that absence, as the native equipment resolver does.
		model_optional = row[items.TYPE_THIRD] in items.ACCESSORY_TYPES or (
			row[items.TYPE_THIRD] in items.ARMOR_TYPES and row[items.TYPE_FOURTH] == "1"
		)
		if row[items.MODEL] in ("", items.UNUSED) and not model_optional:
			raise ValueError(f"equipment has no worn model: {row[items.CODENAME]}")
	for names in worn_models:
		pending.update(("Data", normalized_path(name)) for name in names)
	return copy_resource_closure(pending, variant, archives)


# ================
# The closure walk
#
# One walk lays a set of seed resources and everything they reference
# from the later archives into the variant, for every importer: the
# equipment and world layers here, the Sky Temple family through
# skytemple_import.copy_resource_closure (#4757: two copies of this loop
# had drifted apart, each holding rules the other lacked). A policy
# (closure_policy) names what differs between importers; the rules
# below are the union both walks had, so no importer loses one:
#
# - a bare particle name (no folder) resolves to the one Particles path
#   that ends with it;
# - a sound authored from the client's sound root (sound/prim/snd/...)
#   resolves to the archive's own path without that root;
# - a dependency with no archive is a Data path, and one naming an
#   archive the walk was not given stops it.
#============================================================================

# existing: what the walk does with a file the variant already holds
# (never one the native archive ships: that is read where it is).
# REWRITE lays the later archive's file over it; KEEP parses it as it is.
CLOSURE_REWRITE = "rewrite"
CLOSURE_KEEP = "keep"
# gaps: what a file the archives name but do not hold does. RAISE stops
# the walk. MEDIA records a missing sound or effect program and stops on
# anything else: a missing cue is a demand-load miss at runtime, as in
# the retail client (some Jupiter-era sound paths name a layout the
# archive no longer uses, and native monsters name an appear effect,
# monster/system_appear.efp, that neither client ships), while a missing
# mesh, material, texture, skeleton or animation is a broken model. ALL
# also records every other miss and every file the audit cannot parse
# (later-client content ships with such holes; inventing bytes is not an
# option).
CLOSURE_GAPS_RAISE = "raise"
CLOSURE_GAPS_MEDIA = "media"
CLOSURE_GAPS_ALL = "all"
SOUND_EXTENSIONS = (".wav", ".mp3", ".ogg")
EFFECT_EXTENSIONS = (".efp",)
SOUND_ROOT = "sound/"
# The audit posture that walks a later model's authored sounds and every
# particle set (cap110_asset_dependencies.mjs); None is the equipment
# posture, which refuses both.
WALK_EVERYTHING = {"sounds": "data", "particles": "all"}


# ================
# closure_policy
#
# One importer's walk. posture is the audit posture sent with every
# parsed file (None: the equipment posture).
# ================
def closure_policy(posture=None, existing=CLOSURE_REWRITE, gaps=CLOSURE_GAPS_RAISE):
	return {"posture": posture, "existing": existing, "gaps": gaps}


# ================
# native_names
#
# The native archive's files under one archive (the folded paths inside
# it), once per walk: a bare particle name is found among them.
# ================
def native_names(variant, archive_name, names):
	if archive_name not in names:
		prefix = len(archive_name) + 1
		names[archive_name] = {sro_pk2.fold_ascii(path[prefix:]) for path in variant.native.files(archive_name)}
	return names[archive_name]


# ================
# resolve_name
#
# A pending path to the name the trees or the archive hold it under: a
# bare particle name to its one full path, a sound-root path to the
# archive's. Returns (name, None) or (name, error) for a bare name with
# no single match, which the RAISE policy reports and the others treat
# as a miss.
# ================
def resolve_name(archive_name, name, variant, index, policy, names):
	if archive_name == "Particles" and "/" not in name and not variant.native.exists(f"{archive_name}/{name}") 			and name not in index:
		matches = {path for path in native_names(variant, archive_name, names) | index.keys() if path.endswith("/" + name)}
		if len(matches) != 1:
			return name, f"ambiguous or missing particle resource: {name}"
		return matches.pop(), None
	if name.startswith(SOUND_ROOT):
		for candidate in (name, name[len(SOUND_ROOT):]):
			game_path = f"{archive_name}/{candidate}"
			kept = policy["existing"] == CLOSURE_KEEP and variant.laid_file(game_path) is not None
			if variant.native.exists(game_path) or kept or candidate in index:
				return candidate, None
	return name, None


# ================
# walk_closure
#
# Lays each seed (an (archive, path) pair, or a Data path) and its whole
# reference closure into the variant: a file the native archive ships is
# read where it is and never written again; one the variant already
# holds is kept (CLOSURE_KEEP) or replaced; anything else comes from the
# later archives (archives maps a name to (mmap, index)). Returns
# "records" (every file walked: archive, path, source native / output /
# later, sha256, in walk order), "files" (the paths written, under the
# variant's folder) and the misses the policy recorded.
# ================
def walk_closure(seeds, variant, archives, policy):
	pending = {seed if isinstance(seed, tuple) else ("Data", seed) for seed in seeds}
	seen, records, written, names = set(), [], [], {}
	missing = {"missingSounds": [], "missingEffects": [], "missingFiles": [], "unparsedFiles": []}
	while pending:
		batch, requests = sorted(pending), []
		pending = set()
		for archive_name, source in batch:
			if archive_name not in archives:
				raise ValueError(f"resource closure left the later archives: {archive_name}:{source}")
			name, unresolved = resolve_name(archive_name, normalized_path(source), variant, archives[archive_name][1],
				policy, names)
			if (archive_name, name) in seen:
				continue
			seen.add((archive_name, name))
			found = closure_file(archive_name, name, variant, archives, policy)
			if found is None:
				note_gap(archive_name, name, unresolved, policy, missing)
				continue
			raw, origin = found
			if origin == "later":
				variant.write(f"{archive_name}/{name}", raw)
				written.append(f"{archive_name}/{name}")
			records.append({"archive": archive_name, "path": name, "source": origin, "sha256": sro_pk2.digest(raw)})
			if name.endswith(PARSED_EXTENSIONS):
				requests.append({"path": name, "bytes": base64.b64encode(raw).decode("ascii"), "native": origin == "native",
					**(policy["posture"] or {})})
		pending = closure_dependencies(requests, policy, missing)
	return {"records": records, "files": written, **{key: sorted(value) for key, value in missing.items()}}


# ================
# closure_file
#
# One walked file's (bytes, origin): the native archive's, the variant's
# own (CLOSURE_KEEP), or the later archive's; None when no layer has it.
# ================
def closure_file(archive_name, name, variant, archives, policy):
	game_path = f"{archive_name}/{name}"
	if variant.native.exists(game_path):
		return variant.native.read(game_path), "native"
	if policy["existing"] == CLOSURE_KEEP and variant.laid_file(game_path) is not None:
		return variant.read(game_path), "output"
	data, index = archives[archive_name]
	entry = index.get(name)
	if entry is not None:
		return sro_pk2.payload(data, entry), "later"
	return None


# ================
# note_gap
#
# A file no layer holds: fatal under CLOSURE_GAPS_RAISE, else recorded as
# a missing sound, effect or (CLOSURE_GAPS_ALL) file; any other kind is
# fatal.
# ================
def note_gap(archive_name, name, unresolved, policy, missing):
	if policy["gaps"] == CLOSURE_GAPS_RAISE:
		raise ValueError(unresolved or f"missing {archive_name} resource: {name}")
	if name.endswith(SOUND_EXTENSIONS):
		missing["missingSounds"].append(name)
	elif name.endswith(EFFECT_EXTENSIONS):
		missing["missingEffects"].append(name)
	elif policy["gaps"] == CLOSURE_GAPS_ALL:
		missing["missingFiles"].append(f"{archive_name}:{name}")
	else:
		raise ValueError(f"missing {archive_name} resource: {name}")


# ================
# closure_dependencies
#
# The (archive, path) pairs the parsed files of one batch reference, the
# next batch to walk; under CLOSURE_GAPS_ALL a file the parser refuses is
# recorded as unparsed instead of failing the walk.
# ================
def closure_dependencies(requests, policy, missing):
	if not requests:
		return set()
	if policy["gaps"] != CLOSURE_GAPS_ALL:
		dependencies = resource_dependencies(requests)
	else:
		dependencies = []
		for request, result in zip(requests, tolerant_dependencies(requests)):
			if isinstance(result, ValueError):
				missing["unparsedFiles"].append(request["path"])
				result = []
			dependencies.append(result)
	pending = set()
	for names in dependencies:
		for dep in names:
			pair = (dep.get("archive") or "Data", dep["path"]) if isinstance(dep, dict) else ("Data", dep)
			pending.add((pair[0], normalized_path(pair[1])))
	return pending


# ================
# copy_resource_closure
#
# The equipment and world layer walk (world_layer_import.py): every file
# rewritten into the standalone overlay, any miss fatal. posture is the
# importer's declared audit posture for a later model: None refuses
# sound tracks and non-equipment particle sets, as equipment does;
# WALK_EVERYTHING walks both (the pets, whose models keep their authored
# sounds and ambient particles, like the Sky Temple monsters). Returns
# the walk's records.
# ================
def copy_resource_closure(pending, variant, archives, posture=None):
	return walk_closure(pending, variant, archives, closure_policy(posture))["records"]


# ================
# character_model_seeds
#
# The Data closure seeds of character rows' models. The model column names
# its file relative to the archive's res/ folder (mob\god\elemental.bsr
# is res/mob/god/elemental.bsr in Data.pk2), as every later monster and NPC
# import reads it; a seed without the prefix misses in every archive.
# ================
def character_model_seeds(rows, model_column):
	return {("Data", "res/" + normalized_path(row[model_column])) for row in rows}


# ================
# add_items
#
# A successful marker owns exactly one generated shard. Off removes that
# shard and restores the native manifest, preventing stale imports on rebuild.
# ================
def add_items(vsro_root, native, output):
	native, output = native.resolve(), output.resolve()
	if trees_overlap(native, output):
		raise ValueError("item output must be separate from the native extraction")
	marker = output / REPORT_NAME
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		variant_tables.refuse_changed_shard(variant, items.OUTPUT_SHARD, marker, prior.get("shardSha256"))
		if not enabled():
			if marker.exists():
				remove_items(variant, marker)
			return {"enabled": False, "added": 0}
		return import_items(vsro_root, variant, marker, prior)


# ================
# text_path / glow_path
#
# The game paths of a textdata table and of a resinfo table.
# ================
def text_path(name):
	return f"{TEXT_FOLDER}/{name}"


def glow_path(name):
	return f"{GLOW_FOLDER}/{name}"


# ================
# remove_items
#
# The off path: the shard and the set catalogue go, and the tables the
# import rewrote take the native bytes again.
# ================
def remove_items(variant, marker):
	for name in (items.OUTPUT_SHARD, items.SET_GROUP_TABLE, items.MAGIC_GROUP_TABLE):
		if variant.laid_file(text_path(name)) is not None:
			variant.remove(text_path(name))
	for game_path in (text_path("itemdata.txt"), text_path("textuisystem.txt"), glow_path(GLOW_TABLE), glow_path(RARE_TABLE)):
		variant.restore(game_path)
	marker.unlink()


# ================
# open_later_archives
#
# The VSRO archives the import reads, mapped, with their folded indexes
# and their digests.
# ================
def open_later_archives(stack, vsro_root):
	archives, identities = {}, {}
	for name in FOLDERS:
		handle = stack.enter_context(open(Path(vsro_root) / f"{name}.pk2", "rb"))
		data = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
		archives[name] = (data, {normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)})
		identities[name] = tables.sha256_of(data)
	return archives, identities


# ================
# import_items
#
# The on path: the shard under marker-kept identities, its texts, the
# set catalogue, the glow and seal rows and the resource closure.
# ================
def import_items(vsro_root, variant, marker, prior):
	with ExitStack() as stack:
		archives, identities = open_later_archives(stack, vsro_root)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		native_hashes = {}
		native, read_native = variant_tables.native_tables(variant, native_hashes)
		native_rows = read_item_tables(native)
		later_rows = read_item_tables(read_later)
		# A piece this build adds for the first time (the Roc's armour, when
		# SRO_ROC turns on over a kept variant) numbers above every importer
		# that ran after the equipment in an earlier build.
		reserved = published_ids.occupied_objects(variant, (items.OUTPUT_SHARD,))
		# The Roc's set armour joins when the Roc range is built too (#3399
		# step 5c): its pieces drop only from the Roc. Retired identities stay
		# reserved across builds (merge_equipment).
		from content import roc_import
		previous = {**prior.get("retiredIds", {}), **prior.get("idMap", {})}
		equipment, summary = items.merge_equipment(native_rows, later_rows, reserved, previous,
			roc=roc_import.flag_enabled(), pinned=published_ids.published(published_ids.OBJECTS), degrees=items.staged_degrees())
		summary["fullSetModelsDropped"] = items.plain_worn_models(equipment)
		set_groups, set_magic, catalogue = items.set_catalogue(
			read_later.rows(items.SET_GROUP_TABLE),
			read_later.rows(items.MAGIC_GROUP_TABLE),
			read_later.rows(items.MAGIC_OPTION_TABLE),
			equipment,
		)
		later_texts = [
			row for name in ("textdata_equip&skill.txt", "textdata_object.txt", "textdata_new.txt")
			for row in read_later.rows(name)
		]
		set_names = {row[items.SET_GROUP_NAME] for row in set_groups if len(row) > items.SET_GROUP_NAME}
		merged_text, missing_descriptions = items.merge_texts(
			variant.read(text_path("textdataname.txt")), later_texts, equipment, set_names)
		# The set tooltip's option labels (setgroups' options 389 and 390) live in the interface table.
		ui_text, ui_added = items.merge_ui_texts(
			variant.read(text_path("textuisystem.txt")), read_later.rows("textuisystem.txt"), items.SET_UI_SYMBOLS)
		shops = items.shop_dependencies({
			name: read_later.rows(name)
			for name in ("refscrapofpackageitem.txt", "refshopgoods.txt", "refpricepolicyofitem.txt", "shopitemdata.txt")
		}, equipment, {row[items.CODENAME] for row in native_rows}, {
			identity["source"]: code for code, identity in summary["idMap"].items()
		})
		assets = copy_asset_closure(equipment, variant, archives)
		raw_shard = b"\xff\xfe" + text_tables.table_text(equipment).encode("utf-16-le")
		base_manifest = tables.decode_table(read_native("itemdata.txt")).rstrip("\r\n")
		if items.OUTPUT_SHARD in sro_pk2.fold_ascii(base_manifest):
			raise ValueError("native item manifest already owns the import shard")
		variant.write(text_path(items.OUTPUT_SHARD), raw_shard)
		variant.write(text_path(items.SET_GROUP_TABLE), b"\xff\xfe" + text_tables.table_text(set_groups).encode("utf-16-le"))
		variant.write(text_path(items.MAGIC_GROUP_TABLE), b"\xff\xfe" + text_tables.table_text(set_magic).encode("utf-16-le"))
		variant.write(text_path("textdataname.txt"), merged_text)
		variant.write(text_path("textuisystem.txt"), ui_text)
		glow_added, rare_added = merge_glow_tables(variant, media, index, equipment)
		variant.write(text_path("itemdata.txt"),
			b"\xff\xfe" + (base_manifest + "\r\n" + items.OUTPUT_SHARD + "\r\n").encode("utf-16-le"))
	summary.update({
		"enabled": True, "format": "opensro-cap110-equipment-v2", "portOnly": True,
		"laterArchiveHashes": identities, "shardSha256": sro_pk2.digest(raw_shard),
		"nativeItemHashes": native_hashes,
		"absentAuthoredDescriptions": missing_descriptions,
		"glowRowsAdded": glow_added, "rareRowsAdded": rare_added, "setUiTexts": ui_added,
		"assets": assets, "shopsImported": False,
		"shopDependencies": shops,
		"setCatalogue": catalogue,
		"limits": [
			"Set rows and their group catalogue are dormant: no set bonuses, shop stock or drops are added.",
			"Render resource closure is verified; unchanged native particle/audio modifiers retain their existing owners.",
			"Ambient equipment particles are imported through the shared EFP parser; new sound modifiers are refused.",
			"Rendered appearance and combat require playtesting."
		]
	})
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode("utf-8"))
	return summary


# ================
# merge_glow_tables
#
# The glow group of each imported piece the v1.150 file does not list
# (set weapons and shields), and the seal particle of each imported
# sealed set weapon and shield: the native resinfo tables with the
# later client's rows for the imported codes.
# ================
def merge_glow_tables(variant, media, index, equipment):
	codes = {row[items.CODENAME] for row in equipment}
	later_glow = index.get("resinfo/" + GLOW_TABLE)
	glow_groups = {
		int(line.split()[0]) for line in variant.native.read(glow_path(GLOW_TIERS)).decode("latin1").splitlines()
		if line.strip() and not line.strip().startswith("//")
	}
	glow_text, glow_added = items.glow_rows(
		variant.native.read(glow_path(GLOW_TABLE)).decode("latin1"),
		sro_pk2.payload(media, later_glow).decode("latin1") if later_glow else "",
		codes, glow_groups,
	)
	variant.write(glow_path(GLOW_TABLE), glow_text.encode("latin1"))
	later_rare = index.get("resinfo/" + RARE_TABLE)
	rare_text, rare_added = items.rare_rows(
		variant.native.read(glow_path(RARE_TABLE)).decode("latin1"),
		sro_pk2.payload(media, later_rare).decode("latin1") if later_rare else "",
		codes,
	)
	variant.write(glow_path(RARE_TABLE), rare_text.encode("latin1"))
	return glow_added, rare_added


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", type=Path, required=True)
	parser.add_argument("--native-root", type=Path, default=GAME_ARCHIVE_ROOT)
	parser.add_argument("--output-extracted", type=Path, default=checkout_state_path(REPO_ROOT, "cap110-weapons", "extracted"))
	args = parser.parse_args()
	if enabled():
		tables.require_vsro_pin(args.vsro_root, tuple(FOLDERS))
	summary = add_items(args.vsro_root, args.native_root, args.output_extracted)
	print(f"Equipment: {summary['added']}; enabled: {summary['enabled']}")
	if summary["enabled"]:
		print(f"Categories: {summary['categories']}")
		print(f"Set items: {summary['setCatalogue']['setItems']}; set groups: {summary['setCatalogue']['groups']}; verified resources: {len(summary['assets'])}")
		print(f"Report: {args.output_extracted / REPORT_NAME}")
