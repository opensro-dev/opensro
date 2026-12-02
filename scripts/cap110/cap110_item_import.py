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
from core import sro_pk2
from content import later_tables
from core.prepare_client_resources import safe_target, write_atomically
from core.sro_paths import EXTRACTED_ROOT, REPO_ROOT, checkout_state_path, shared_cache_path, trees_overlap
from core import build_env  # noqa: E402

FLAG = "SRO_CAP110_ITEMS"
REPORT_NAME = ".opensro-cap110-items.json"
FOLDERS = {"Data": "Data_extracted", "Media": "Media_extracted", "Particles": "Particles_extracted"}
TEXT_ROOT = Path("Media_extracted") / tables.TEXTDATA
GLOW_ROOT = Path("Media_extracted") / "resinfo"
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
def refuse_standing_items(text_root, own, codes, what):
	codes = set(codes)
	for row in later_tables.Archive.tree(text_root).rows("itemdata.txt", excluding=(own,)):
		if len(row) > items.CODENAME and row[items.SERVICE] == "1" and row[items.CODENAME] in codes:
			raise ValueError(f"{what} {row[items.CODENAME]} already stands in the item tables")


# ================
# copy_asset_closure
#
# Parser subprocesses receive data through stdin with no shell. Unknown
# modifier dependencies fail rather than yielding an incomplete certificate.
# ================
def copy_asset_closure(equipment, native, output, archives, worn=True):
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
	return copy_resource_closure(pending, native, output, archives)


# ================
# The closure walk
#
# One walk copies a set of seed resources and everything they reference
# from the later archives into an output tree, for every importer: the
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

# existing: what the walk does with a file the trees already hold.
# REWRITE copies native files too (the equipment overlay stands alone);
# KEEP parses a native or already-written file but never rewrites it.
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
# native_tree / native_file / native_names
#
# The native extraction, looked up by normalized (ASCII-folded) path. A
# path is probed directly; only on a case-sensitive file system does a
# miss consult the folder's folded index, built once per walk. On the
# owner's NTFS trees a direct probe is already case-blind, so a walk
# never pays for indexing the 35,000 native Data files (3 s each walk).
# native_names lists a folder's paths, for bare particle names.
# ================
def native_tree(root):
	return {"root": Path(root), "indexes": {}, "blind": {}}


def native_names(tree, folder):
	if folder not in tree["indexes"]:
		base = tree["root"] / folder
		tree["indexes"][folder] = {
			normalized_path(path.relative_to(base).as_posix()): path for path in base.rglob("*") if path.is_file()
		}
	return tree["indexes"][folder]


def native_file(tree, folder, name):
	base = tree["root"] / folder
	path = base / name
	if path.is_file():
		return path
	if folder not in tree["blind"]:
		tree["blind"][folder] = base.is_dir() and (base.parent / base.name.swapcase()).is_dir()
	if tree["blind"][folder] or not base.is_dir():
		return None
	return native_names(tree, folder).get(name)


# ================
# resolve_name
#
# A pending path to the name the trees or the archive hold it under: a
# bare particle name to its one full path, a sound-root path to the
# archive's. Returns (name, None) or (name, error) for a bare name with
# no single match, which the RAISE policy reports and the others treat
# as a miss.
# ================
def resolve_name(archive_name, name, tree, output, index, policy):
	if archive_name == "Particles" and "/" not in name and native_file(tree, FOLDERS[archive_name], name) is None \
			and name not in index:
		matches = {path for path in native_names(tree, FOLDERS[archive_name]).keys() | index.keys() if path.endswith("/" + name)}
		if len(matches) != 1:
			return name, f"ambiguous or missing particle resource: {name}"
		return matches.pop(), None
	if name.startswith(SOUND_ROOT):
		folder = FOLDERS[archive_name]
		for candidate in (name, name[len(SOUND_ROOT):]):
			kept = policy["existing"] == CLOSURE_KEEP and (output / folder / candidate).is_file()
			if native_file(tree, folder, candidate) is not None or kept or candidate in index:
				return candidate, None
	return name, None


# ================
# walk_closure
#
# Copies each seed (an (archive, path) pair, or a Data path) and its
# whole reference closure into output, native files first, then the
# later archives (archives maps a name to (mmap, index)). Returns
# "records" (every file walked: archive, path, source native / output /
# later, sha256, in walk order), "files" (the paths written, relative to
# output) and the misses the policy recorded.
# ================
def walk_closure(seeds, native, output, archives, policy):
	native, output = Path(native), Path(output)
	tree = native_tree(native)
	pending = {seed if isinstance(seed, tuple) else ("Data", seed) for seed in seeds}
	seen, records, written = set(), [], []
	missing = {"missingSounds": [], "missingEffects": [], "missingFiles": [], "unparsedFiles": []}
	while pending:
		batch, requests = sorted(pending), []
		pending = set()
		for archive_name, source in batch:
			if archive_name not in archives:
				raise ValueError(f"resource closure left the later archives: {archive_name}:{source}")
			data, index = archives[archive_name]
			folder = FOLDERS[archive_name]
			name, unresolved = resolve_name(archive_name, normalized_path(source), tree, output, index, policy)
			if (archive_name, name) in seen:
				continue
			seen.add((archive_name, name))
			local = native_file(tree, folder, name)
			existing = output / folder / name
			entry = index.get(name)
			if local is not None:
				raw, origin = local.read_bytes(), "native"
			elif policy["existing"] == CLOSURE_KEEP and existing.is_file():
				raw, origin = existing.read_bytes(), "output"
			elif entry is not None:
				raw, origin = sro_pk2.payload(data, entry), "later"
			elif policy["gaps"] == CLOSURE_GAPS_RAISE:
				raise ValueError(unresolved or f"missing {archive_name} resource: {name}")
			elif name.endswith(SOUND_EXTENSIONS):
				missing["missingSounds"].append(name)
				continue
			elif name.endswith(EFFECT_EXTENSIONS):
				missing["missingEffects"].append(name)
				continue
			elif policy["gaps"] == CLOSURE_GAPS_ALL:
				missing["missingFiles"].append(f"{archive_name}:{name}")
				continue
			else:
				raise ValueError(f"missing {archive_name} resource: {name}")
			if origin == "later" or policy["existing"] == CLOSURE_REWRITE:
				write_atomically(safe_target(output / folder, name), raw)
				written.append(folder + "/" + name)
			records.append({"archive": archive_name, "path": name, "source": origin, "sha256": sro_pk2.digest(raw)})
			if name.endswith(PARSED_EXTENSIONS):
				requests.append({"path": name, "bytes": base64.b64encode(raw).decode("ascii"), "native": origin == "native",
					**(policy["posture"] or {})})
		if not requests:
			continue
		if policy["gaps"] != CLOSURE_GAPS_ALL:
			dependencies = resource_dependencies(requests)
		else:
			dependencies = []
			for request, result in zip(requests, tolerant_dependencies(requests)):
				if isinstance(result, ValueError):
					missing["unparsedFiles"].append(request["path"])
					result = []
				dependencies.append(result)
		for names in dependencies:
			for dep in names:
				if isinstance(dep, dict):
					pending.add((dep.get("archive") or "Data", normalized_path(dep["path"])))
				else:
					pending.add(("Data", normalized_path(dep)))
	return {"records": records, "files": written, **{key: sorted(value) for key, value in missing.items()}}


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
def copy_resource_closure(pending, native, output, archives, posture=None):
	return walk_closure(pending, native, output, archives, closure_policy(posture))["records"]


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
	shard = safe_target(output / TEXT_ROOT, items.OUTPUT_SHARD)
	manifest = safe_target(output / TEXT_ROOT, "itemdata.txt")
	if shard.exists():
		if not marker.exists():
			raise ValueError("output already owns an unmarked item import shard")
		if sro_pk2.digest(shard.read_bytes()) != prior["shardSha256"]:
			raise ValueError("refusing to replace a locally changed imported shard")
	if not enabled():
		if marker.exists():
			if shard.exists():
				shard.unlink()
			for name in (items.SET_GROUP_TABLE, items.MAGIC_GROUP_TABLE):
				catalogue = safe_target(output / TEXT_ROOT, name)
				if catalogue.exists():
					catalogue.unlink()
			write_atomically(manifest, (native / TEXT_ROOT / "itemdata.txt").read_bytes())
			ui = safe_target(output / TEXT_ROOT, "textuisystem.txt")
			if ui.exists():
				write_atomically(ui, (native / TEXT_ROOT / "textuisystem.txt").read_bytes())
			for table in (GLOW_TABLE, RARE_TABLE):
				restored = safe_target(output / GLOW_ROOT, table)
				if restored.exists():
					write_atomically(restored, (native / GLOW_ROOT / table).read_bytes())
			marker.unlink()
		return {"enabled": False, "added": 0}
	with ExitStack() as stack:
		archives, identities = {}, {}
		for name in FOLDERS:
			handle = stack.enter_context(open(Path(vsro_root) / f"{name}.pk2", "rb"))
			data = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
			index = {normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)}
			archives[name] = (data, index)
			identities[name] = tables.sha256_of(data)
		media, index = archives["Media"]
		# ================
		# read_later
		# ================
		read_later = later_tables.Archive.media(media, index)
		base = native / TEXT_ROOT
		base_paths = {sro_pk2.fold_ascii(path.name): path for path in base.iterdir() if path.is_file()}
		native_hashes = {}
		# ================
		# read_native
		# ================
		def read_native(name):
			raw = base_paths[name].read_bytes()
			native_hashes[name] = sro_pk2.digest(raw)
			return raw
		native_rows = read_item_tables(later_tables.Archive(read_native, base_paths.__contains__, str(base)))
		later_rows = read_item_tables(read_later)
		# A piece this build adds for the first time (the Roc's armour, when
		# SRO_ROC turns on over a kept variant) numbers above every importer
		# that ran after the equipment in an earlier build.
		reserved = published_ids.occupied_objects(output / TEXT_ROOT, (items.OUTPUT_SHARD,))
		# The Roc's set armour joins when the Roc range is built too (#3399
		# step 5c): its pieces drop only from the Roc. Retired identities stay
		# reserved across builds (merge_equipment).
		from content import roc_import
		previous = {**prior.get("retiredIds", {}), **prior.get("idMap", {})}
		equipment, summary = items.merge_equipment(native_rows, later_rows, reserved, previous,
			roc=roc_import.flag_enabled(), pinned=published_ids.published(published_ids.OBJECTS))
		summary["fullSetModelsDropped"] = items.plain_worn_models(equipment)
		set_groups, set_magic, catalogue = items.set_catalogue(
			read_later.rows(items.SET_GROUP_TABLE),
			read_later.rows(items.MAGIC_GROUP_TABLE),
			read_later.rows(items.MAGIC_OPTION_TABLE),
			equipment,
		)
		text_path = safe_target(output / TEXT_ROOT, "textdataname.txt")
		base_text = text_path.read_bytes() if text_path.exists() else read_native("textdataname.txt")
		later_texts = [
			row for name in ("textdata_equip&skill.txt", "textdata_object.txt", "textdata_new.txt")
			for row in read_later.rows(name)
		]
		set_names = {row[items.SET_GROUP_NAME] for row in set_groups if len(row) > items.SET_GROUP_NAME}
		merged_text, missing_descriptions = items.merge_texts(base_text, later_texts, equipment, set_names)
		# The set tooltip's option labels (setgroups' options 389 and 390) live in the interface table.
		ui_path = safe_target(output / TEXT_ROOT, "textuisystem.txt")
		ui_base = ui_path.read_bytes() if ui_path.exists() else read_native("textuisystem.txt")
		ui_text, ui_added = items.merge_ui_texts(ui_base, read_later.rows("textuisystem.txt"), items.SET_UI_SYMBOLS)
		shops = items.shop_dependencies({
			name: read_later.rows(name)
			for name in ("refscrapofpackageitem.txt", "refshopgoods.txt", "refpricepolicyofitem.txt", "shopitemdata.txt")
		}, equipment, {row[items.CODENAME] for row in native_rows}, {
			identity["source"]: code for code, identity in summary["idMap"].items()
		})
		assets = copy_asset_closure(equipment, native, output, archives)
		raw_shard = b"\xff\xfe" + text_tables.table_text(equipment).encode("utf-16-le")
		base_manifest = tables.decode_table(read_native("itemdata.txt")).rstrip("\r\n")
		if items.OUTPUT_SHARD in sro_pk2.fold_ascii(base_manifest):
			raise ValueError("native item manifest already owns the import shard")
		write_atomically(shard, raw_shard)
		write_atomically(
			safe_target(output / TEXT_ROOT, items.SET_GROUP_TABLE),
			b"\xff\xfe" + text_tables.table_text(set_groups).encode("utf-16-le"),
		)
		write_atomically(
			safe_target(output / TEXT_ROOT, items.MAGIC_GROUP_TABLE),
			b"\xff\xfe" + text_tables.table_text(set_magic).encode("utf-16-le"),
		)
		write_atomically(text_path, merged_text)
		write_atomically(ui_path, ui_text)
		# The glow group of each imported piece the v1.150 file does not list (set weapons and shields).
		native_glow = (native / GLOW_ROOT / GLOW_TABLE).read_bytes().decode("latin1")
		later_entry = index.get("resinfo/" + GLOW_TABLE)
		glow_groups = {
			int(line.split()[0]) for line in (native / GLOW_ROOT / GLOW_TIERS).read_text(encoding="latin1").splitlines()
			if line.strip() and not line.strip().startswith("//")
		}
		glow_text, glow_added = items.glow_rows(
			native_glow, sro_pk2.payload(media, later_entry).decode("latin1") if later_entry else "",
			{row[items.CODENAME] for row in equipment}, glow_groups,
		)
		write_atomically(safe_target(output / GLOW_ROOT, GLOW_TABLE), glow_text.encode("latin1"))
		# The seal particle of each imported sealed set weapon and shield.
		rare_entry = index.get("resinfo/" + RARE_TABLE)
		rare_text, rare_added = items.rare_rows(
			(native / GLOW_ROOT / RARE_TABLE).read_bytes().decode("latin1"),
			sro_pk2.payload(media, rare_entry).decode("latin1") if rare_entry else "",
			{row[items.CODENAME] for row in equipment},
		)
		write_atomically(safe_target(output / GLOW_ROOT, RARE_TABLE), rare_text.encode("latin1"))
		write_atomically(manifest, b"\xff\xfe" + (base_manifest + "\r\n" + items.OUTPUT_SHARD + "\r\n").encode("utf-16-le"))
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
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", type=Path, required=True)
	parser.add_argument("--native-extracted", type=Path, default=EXTRACTED_ROOT)
	parser.add_argument("--output-extracted", type=Path, default=checkout_state_path(REPO_ROOT, "cap110-weapons", "extracted"))
	args = parser.parse_args()
	if enabled():
		tables.require_vsro_pin(args.vsro_root, tuple(FOLDERS))
	summary = add_items(args.vsro_root, args.native_extracted, args.output_extracted)
	print(f"Equipment: {summary['added']}; enabled: {summary['enabled']}")
	if summary["enabled"]:
		print(f"Categories: {summary['categories']}")
		print(f"Set items: {summary['setCatalogue']['setItems']}; set groups: {summary['setCatalogue']['groups']}; verified resources: {len(summary['assets'])}")
		print(f"Report: {args.output_extracted / REPORT_NAME}")


if __name__ == "__main__":
	main()
