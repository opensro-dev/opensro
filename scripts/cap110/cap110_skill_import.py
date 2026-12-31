"""
===========================================================================

cap110_skill_import.py - stage and verify the optional skill tier

Port-only, not native. Off unless SRO_CAP110_SKILLS is 1/on/true. Called by
the Alexandria builder after the equipment import. The CLI builds an isolated
overlay for review; it never enables the running stack. Native files win, and
atomic replacement breaks hard links instead of writing through them. No
retail tables are committed to Git.

===========================================================================
"""
import argparse
from contextlib import ExitStack
import json
import mmap
from pathlib import Path

from content import alexandria_npcs as text_tables
from cap110 import cap110_skill_effects as skill_effects
from cap110 import cap110_skills as skills
from cap110 import warlock_passive
from cap110 import cap110_skill_database as database_skills
from cap110 import cap110_monsters as monsters
from vsro import import_vsro_alexandria as tables
from variant import variant_gates
from core import published_ids
from core import skilldata_enc as skill_tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import GAME_ARCHIVE_ROOT, REPO_ROOT, checkout_state_path, trees_overlap
from core import build_env

# One of three switches that must agree (#1746): this one publishes the
# client tier, SRO_CAP110_SKILL_DATABASE adds the 101-110 database tier,
# and the server's max level admits the levels. The gameworld warns
# at startup when the published table outruns the cap.
FLAG = "SRO_CAP110_SKILLS"
REPORT_NAME = ".opensro-cap110-skills.json"
EFFECT_REPORT_NAME = ".opensro-cap110-skill-effects.json"
NAME_INDEX = "textdataname.txt"
SKILL_INDEX = "skilldata.txt"
SKILL_EFFECT_TABLE = "skilleffect.txt"


# ================
# enabled
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# add_skills
#
# The marker owns the added tier and the shared Warlock rank overlay.
# Off restores the original three ranks and removes the added tier.
# ================
def add_skills(vsro_root, native, output, database_export=None):
	native, output = native.resolve(), output.resolve()
	if trees_overlap(native, output):
		raise ValueError("skill output must be separate from the native extraction")
	marker = output / REPORT_NAME
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		variant_tables.refuse_changed_shard(variant, skills.OUTPUT_SHARD, marker, prior.get("shardSha256"))
		active = enabled()
		if active or warlock_passive.DIGEST in prior:
			variant_tables.refuse_changed_shard(variant, warlock_passive.SHARD, marker, prior.get(warlock_passive.DIGEST))
		if not active:
			remove_skills(variant, marker, prior)
			return {"enabled": False, "added": 0}
		return stage_skills(variant, vsro_root, (marker, prior), database_export)


# ================
# remove_skills
#
# The off path: the name texts the marker owns (less the native ones),
# the shard, the native skill index back, and the marker.
# ================
def remove_skills(variant, marker, prior):
	if not marker.exists():
		return
	owned = set(prior.get("textSymbolsAdded", prior.get("nameSymbolsAdded", [])))
	names = variant_tables.text_path(NAME_INDEX)
	if owned and variant.laid_file(names) is not None:
		original = {r[1] for r in text_tables.translation_rows(variant.native.read(names)) if len(r) > 1}
		strip_owned_names(variant, names, owned - original)
	if variant.laid_file(variant_tables.text_path(skills.OUTPUT_SHARD)) is not None:
		variant.remove(variant_tables.text_path(skills.OUTPUT_SHARD))
	overlay = variant_tables.text_path(warlock_passive.SHARD)
	if warlock_passive.DIGEST in prior and variant.laid_file(overlay) is not None:
		variant.remove(overlay)
	variant_tables.unlist_shard(variant, SKILL_INDEX, skills.OUTPUT_SHARD)
	marker.unlink()


# ================
# strip_owned_names
# ================
def strip_owned_names(variant, names, owned):
	rows = text_tables.translation_rows(variant.read(names))
	if any(len(r) > 1 and r[1] in owned for r in rows):
		rows = [r for r in rows if len(r) < 2 or r[1] not in owned]
		variant.write(names, variant_tables.UTF16_MARK + text_tables.table_text(rows).encode("utf-16-le"))


# ================
# later_name_texts
#
# The later client's name rows for wanted_text, in the native layout,
# from the tables its textdataname.txt index lists (VSRO: equip&skill,
# object, new), never every file that happens to share their prefix.
# Found symbols leave wanted_text.
# ================
def later_name_texts(read_later, wanted_text):
	new_text = []
	for row in read_later.rows(NAME_INDEX, text_tables.translation_rows) if wanted_text else []:
		if len(row) >= 10 and row[1] in wanted_text and not text_tables.is_placeholder_text(row[8]):
			new_text.append([row[0], row[1], row[2], "", "", row[5], row[4], row[7], row[8], row[9], ""])
			wanted_text.remove(row[1])
	return new_text


# ================
# tree_skill_ids
#
# The skill ids every other shard of the tree holds: the pets' (the step
# before this one) and the previous build's later layers. The tier read
# only the native and later clients, so it numbered 202 chain links onto
# the pet skills' ids (12-17, rel-758af8655).
# ================
def tree_skill_ids(variant):
	return {int(row[1]) for row in monsters.tree_skills(variant, skills.OUTPUT_SHARD) if row[1].isdigit()}


# ================
# lay_tier_shard
#
# Writes the tier's shard and lists it in the tree's skill index, keeping
# every other line. Rewriting the index from the native one dropped the
# pet shards the step before had listed, so no later reader (the monsters'
# allocator, the server, the client) saw the pet skills, and the monsters
# took their ids (12-17, rel-758af8655).
# ================
def lay_tier_shard(variant, read_native, raw_shard):
	base_manifest = tables.decode_table(read_native(SKILL_INDEX))
	if skills.OUTPUT_SHARD in sro_pk2.fold_ascii(base_manifest):
		raise ValueError("native skill manifest already owns the import shard")
	variant.write(variant_tables.text_path(skills.OUTPUT_SHARD), raw_shard)
	variant_tables.list_shard(variant, SKILL_INDEX, skills.OUTPUT_SHARD)


# ================
# stage_skills
#
# The on path; see add_skills. marked is (marker, prior).
# ================
def stage_skills(variant, vsro_root, marked, database_export):
	marker, prior = marked
	with ExitStack() as stack:
		handle = stack.enter_context(open(Path(vsro_root) / "Media.pk2", "rb"))
		media = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
		index = {sro_pk2.fold_ascii(entry.path): entry for entry in sro_pk2.read_directory(media)}
		identity = tables.sha256_of(media)
		native_hashes = {}
		native, read_native = variant_tables.native_tables(variant, native_hashes)
		read_later = later_tables.Archive.media(media, index)
		# Both sides read the way their client does: the later client's
		# encrypted skilldataenc set (skilldata_enc.py), whose plain twin is
		# an older copy that lacks skills (#3374); the native client has
		# only the plain manifest.
		native_rows = skill_tables.client_skill_rows(native)
		later_rows = skill_tables.client_skill_rows(read_later)
		overlay = warlock_passive.upgrade(read_native(warlock_passive.SHARD), later_rows)
		database_path = database_export or build_env.setting(database_skills.DATABASE_ENV) or None
		database_rows, database_hash = database_skills.load_database_rows(database_path) if database_path else ([], None)
		# The client tier reaches mastery 110; a lower max level stops at it.
		mastery_cap = min(skills.IMPORT_MASTERY_CAP, variant_gates.max_level())
		added, summary = database_skills.merge_database_tier(native_rows, later_rows, database_rows, prior,
			pinned=published_ids.published(published_ids.SKILLS), mastery_cap=mastery_cap,
			reserved_ids=tree_skill_ids(variant))
		if database_hash:
			summary["databaseSnapshotSha256"] = database_hash
		names = variant_tables.text_path(NAME_INDEX)
		base_text = variant.read(names) if variant.laid_file(names) is not None else read_native(NAME_INDEX)
		known_text = {r[1] for r in text_tables.translation_rows(base_text) if len(r) > 8 and not text_tables.is_placeholder_text(r[8])}
		wanted_names = {r[62] for r in added if r[62] not in ("", "xxx")} - known_text
		wanted_text = {r[column] for r in added for column in (62, 64, 65) if r[column] not in ("", "xxx")} - known_text
		new_text = later_name_texts(read_later, wanted_text)
		if wanted_names & wanted_text:
			raise ValueError(f"missing imported skill names: {sorted(wanted_names & wanted_text)}")
		summary["textSymbolsAdded"] = sorted(set(prior.get("textSymbolsAdded", prior.get("nameSymbolsAdded", []))) | {r[1] for r in new_text})
		summary["missingDescriptionSymbols"] = sorted(wanted_text)
		if new_text:
			variant.write(names, text_tables.append_rows(base_text, new_text))
		raw_shard = variant_tables.UTF16_MARK + text_tables.table_text(added).encode("utf-16-le")
		lay_tier_shard(variant, read_native, raw_shard)
		variant.write(variant_tables.text_path(warlock_passive.SHARD), overlay)
		summary[warlock_passive.DIGEST] = sro_pk2.digest(overlay)
		summary.update({
			"enabled": True, "format": "opensro-cap110-skills-v1", "portOnly": True,
			"laterArchiveHashes": {"Media": identity}, "shardSha256": sro_pk2.digest(raw_shard),
			"nativeSkillHashes": native_hashes, "limits": skills.report_limits()
		})
		write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode("utf-8"))
		return summary


# ================
# decode_skill_effect
#
# The native skill-effect source is UTF-16 with a BOM or a single-byte
# codepage; the production parser uses the same two-form detection.
# ================
def decode_skill_effect(raw):
	if raw[:2] in (b"\xff\xfe", b"\xfe\xff") or (len(raw) >= 4 and raw[1] == 0 and raw[3] == 0):
		return raw.decode("utf-16", errors="replace").lstrip("\ufeff"), True
	return raw.decode("latin1"), False


# ================
# encode_skill_effect
#
# decode_skill_effect's inverse: the form the table was read in.
# ================
def encode_skill_effect(text, utf16):
	return variant_tables.UTF16_MARK + text.encode("utf-16-le") if utf16 else text.encode("latin1")


# ================
# add_skill_effects
#
# Merge the later client's animation sets for the imported ranks into the
# variant's skilleffect.txt. Other overlays retain ownership of their sections;
# off removes only the imported animation records named by our marker.
# ================
def add_skill_effects(vsro_root, native, output):
	native, output = native.resolve(), output.resolve()
	marker = output / EFFECT_REPORT_NAME
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not enabled():
			remove_skill_effects(variant, marker, prior)
			return {"enabled": False, "inserted": 0}
		if variant.laid_file(variant_tables.text_path(skills.OUTPUT_SHARD)) is None:
			return {"enabled": True, "inserted": 0, "skipped": "no imported skill shard"}
		return stage_skill_effects(variant, vsro_root, marker)


# ================
# remove_skill_effects
# ================
def remove_skill_effects(variant, marker, prior):
	target = variant_tables.text_path(SKILL_EFFECT_TABLE)
	if variant.laid_file(target) is None or not prior:
		return
	text, utf16 = decode_skill_effect(variant.read(target))
	merged = skill_effects.remove_presentation(text, set(prior["bases"]), set(prior.get("effectBases", [])))
	variant.write(target, encode_skill_effect(merged, utf16))
	marker.unlink()


# ================
# stage_skill_effects
#
# The on path; see add_skill_effects.
# ================
def stage_skill_effects(variant, vsro_root, marker):
	target = variant_tables.text_path(SKILL_EFFECT_TABLE)
	native_text, _native_utf16 = decode_skill_effect(variant.native.read(target))
	target_raw = variant.read(target)
	target_text, utf16 = decode_skill_effect(target_raw)
	imported_bases = {
		row[5].strip() for row in tables.table_rows(variant.read(variant_tables.text_path(skills.OUTPUT_SHARD)))
		if row[0] == "1" and row[5].strip() not in ("", "xxx")
	}
	wanted = imported_bases - skill_effects.native_bases(native_text)
	with ExitStack() as stack:
		handle = stack.enter_context(open(Path(vsro_root) / "Media.pk2", "rb"))
		media = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
		index = {sro_pk2.fold_ascii(entry.path): entry for entry in sro_pk2.read_directory(media)}
		later_text = skill_effects.later_skill_effect_text(later_tables.Archive.media(media, index))
	selected = skill_effects.select_later_rows(later_text, wanted)
	unplayable = skill_effects.player_skill_faults(selected, skill_effects.client_effect_text(variant.native, native_text))
	if unplayable:
		raise ValueError(f"later skills the v1.150 client cannot play: {unplayable}")
	# The stages of a base the tree presents natively stay native; the
	# marker names only the stages this pass inserts, for the off path.
	effect_bases = ({base for base, _line in selected.get(skill_effects.EFFECT_SET_SECTION, [])}
		- skill_effects.native_bases(native_text) - skill_effects.effect_set_keys(native_text))
	merged, inserted = skill_effects.merge_skill_effect_text(target_text, selected)
	encoded = encode_skill_effect(merged, utf16)
	if encoded != target_raw:
		variant.write(target, encoded)
	owned_bases = sorted({base for rows in selected.values() for base, _line in rows})
	write_atomically(marker, (json.dumps({"bases": owned_bases, "effectBases": sorted(effect_bases)}, indent=2) + "\n").encode("utf-8"))
	return {
		"enabled": True, "inserted": inserted, "importedBases": len(imported_bases),
		"missingBasesNeedingLaterRows": len(wanted),
	}


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", type=Path, required=True)
	parser.add_argument("--native-root", type=Path, default=GAME_ARCHIVE_ROOT)
	parser.add_argument("--output-extracted", type=Path, default=checkout_state_path(REPO_ROOT, "cap110-skills", "extracted"))
	parser.add_argument("--database-export", type=Path, help="owner-supplied _RefSkill JSON snapshot")
	args = parser.parse_args()
	if enabled():
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	summary = add_skills(args.vsro_root, args.native_root, args.output_extracted, args.database_export)
	print(f"Skills: {summary['added']}; enabled: {summary['enabled']}")
	if summary["enabled"]:
		print(f"Trainable: {summary['learnableRanks']}; chain-sub: {summary['chainSubRanks']}; "
			f"new groups: {len(summary['newGroupIds'])}")
		print(f"Report: {args.output_extracted / REPORT_NAME}")
