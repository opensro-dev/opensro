"""
===========================================================================

cap110_quest_monsters.py - the monsters the Blue Berserk chains spawn

Port-only, not native. The Army / Military Test trials, the Piece of Spirit
rituals and the bell summon of the Blue Berserk chains (levels 95 and 100)
spawn eleven monsters from quest logic: they have no nests. The v1.150 tree
holds their models and their animation records, but not their character rows
or their attack skills, which only the later (VSRO) client carries. This tool
imports the eleven character rows and the skills they use (with the chain
links of multi-hit attacks) into shards of their own.

	Camp Commander / Archer / Healer      MOB_QT_CH_SOLDIER_01_1, _01_2, _02_1, _02_2
	Army Officer / Archer / Healer        MOB_QT_EU_SOLDIER_01_1, _01_2, _02_1, _02_2
	Old Ghost (rituals 1_5 and 2_5)       MOB_QT_CH_CHARGHOST_01, _02
	Old Tombstone Ghost (the bell)        MOB_QT_CH_TOMBSTONE_01

The skill assignment is the later client's own, unchanged (the European level
95 officer uses the level 100 officer's attacks, as the later data has it).
They are part of the quest content, so they follow the quest switch:
SRO_CAP110_QUESTS, with the max level at the chains' own band (95 and up,
#5013). Off, the tool removes what a previous on build left, so a reused
variant cannot retain it.

Identities are fresh and kept in the marker so a rebuild never moves a row.
Names and most animation records are native already; only animation records
the native table lacks are merged. Nothing here places a monster or adds a
quest: the quests that spawn them are a later step. No retail table is
committed to Git.

===========================================================================
"""
import argparse
import json
import mmap
from pathlib import Path

from content import alexandria_npcs as characters
from variant import variant_gates
from cap110 import cap110_monsters as monsters
from cap110 import cap110_skill_effects as effects
from cap110 import cap110_rewards as rewards
from vsro import import_vsro_alexandria as tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core import build_env

FLAG = "SRO_CAP110_QUESTS"
# The first chain level these monsters serve (the Army Test opens at 95,
# cap110_quest_tables.py): they import once a character can reach it.
FIRST_CHAIN_LEVEL = 95
MARKER = ".opensro-cap110-quest-monsters.json"
CHARACTER_SHARD = "characterdata_310000.txt"
SKILL_SHARD = "skilldata_310000.txt"
CHARACTER_INDEX = "characterdata.txt"
SKILL_INDEX = "skilldata.txt"
NAME_TABLE = "textdataname.txt"
FORMAT = "opensro-cap110-quest-monsters-v1"
SKILL_COLUMNS = monsters.SKILL_COLUMNS
MONSTERS = (
	"MOB_QT_CH_CHARGHOST_01", "MOB_QT_CH_CHARGHOST_02", "MOB_QT_CH_SOLDIER_01_1", "MOB_QT_CH_SOLDIER_01_2",
	"MOB_QT_CH_SOLDIER_02_1", "MOB_QT_CH_SOLDIER_02_2", "MOB_QT_CH_TOMBSTONE_01",
	"MOB_QT_EU_SOLDIER_01_1", "MOB_QT_EU_SOLDIER_01_2", "MOB_QT_EU_SOLDIER_02_1", "MOB_QT_EU_SOLDIER_02_2",
)


# ================
# enabled
#
# The quest switch and the max level at the chains' own band.
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env) and variant_gates.max_level(env) >= FIRST_CHAIN_LEVEL


# ================
# select_monsters
#
# The later client's rows of the quest monsters, converted to the v1.150
# layout. A monster the native tables already hold keeps its native row; a
# monster the later client lacks, or one it does not offer, refuses by name
# rather than shipping fewer monsters than the quests spawn.
# ================
def select_monsters(later, native_codes, codes=MONSTERS):
	refs = {}
	for code in codes:
		if code in native_codes:
			continue
		row = later.get(code)
		if row is None or row[0] != "1":
			raise ValueError("quest monster is not in the later client: " + code)
		refs[code] = characters.convert_character(row)
	return refs


# ================
# needed_skills
#
# The skill identities the converted monster rows name.
# ================
def needed_skills(refs):
	return {int(skill) for row in refs.values() for skill in row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END] if int(skill)}


# ================
# remove_owned
#
# What a previous on build left: both shards, the skill manifest line and the
# presentation rows this tool added (the marker lists their bases).
# ================
def remove_owned(variant, prior):
	variant_tables.remove_shard(variant, CHARACTER_INDEX, CHARACTER_SHARD)
	variant_tables.remove_shard(variant, SKILL_INDEX, SKILL_SHARD)
	if prior:
		effects.reap_later_effects(variant, prior)


# ================
# add_quest_monsters
# ================
def add_quest_monsters(vsro_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if native == output or native in output.parents or output in native.parents:
		raise ValueError("quest monster overlay must be separate from native extraction")
	marker = output / MARKER
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not enabled():
			if marker.exists():
				remove_owned(variant, prior)
				marker.unlink()
			return {"enabled": False}
		with open(Path(vsro_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
			return stage_quest_monsters(variant, media, marker, prior)


# ================
# staged_skills
#
# The skill rows refs' default skills need, merged above the tree's
# skills, with refs' skill columns remapped onto them in place.
# ================
def staged_skills(variant, read, refs, prior):
	native_skills = monsters.tree_skills(variant, SKILL_SHARD)
	client = {int(row[1]): row for row in read.rows("skilldata.txt") if len(row) > 3 and row[1].isdigit()}
	source = monsters.add_native_client_skills([row for row in client.values() if len(row) == SKILL_COLUMNS],
		needed_skills(refs), native_skills, lambda: client)
	added, skill_map = monsters.merge_skills(native_skills, source, needed_skills(refs), prior.get("skills", {}))
	for row in refs.values():
		row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END] = [str(skill_map[int(skill)]) if int(skill) else "0"
			for skill in row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END]]
	return added


# ================
# stage_quest_monsters
#
# The on path; see add_quest_monsters. media is the later client's open
# Media archive.
# ================
def stage_quest_monsters(variant, media, marker, prior):
	read = later_tables.Archive.media(media, tables.archive_index(media))
	later = later_tables.characters(read)
	characters_native = monsters.tree_characters(variant, CHARACTER_SHARD)
	refs = select_monsters(later, {row[2] for row in characters_native})
	# Items, characters and teleport buildings share one reference space.
	# allocate_characters, as every other object allocator: the published
	# pin keeps a released id with its code. Fresh numbering took the next
	# id above the tree (the released 640061 became 640074) and the
	# variant build refused the moved released id (#4019).
	occupied = rewards.occupied_identities(variant, [], CHARACTER_SHARD)
	allocated = monsters.allocate_characters(occupied, sorted(refs), prior.get("characters", {}))
	for code, row in sorted(refs.items()):
		row[1] = str(allocated[code])
	added = staged_skills(variant, read, refs, prior)
	known_names = {row[1] for row in characters.translation_rows(variant.read(variant_tables.text_path(NAME_TABLE))) if len(row) > 1}
	missing = {row[characters.NAME_KEY_COLUMN] for row in refs.values()} - known_names
	if missing:
		raise ValueError("missing quest monster names: " + ", ".join(sorted(missing)))
	# A union with the previous build: a rebuild finds its own rows already
	# in the text, selects none, and must still remember them for the off
	# path (stage_later_effects keeps the marker's bases).
	presentation = effects.stage_later_effects(effects.LaterEffects(variant, effects.later_skill_effect_text(read),
		{row[3] for row in added}, lambda code: code in refs, refs, prior))
	character_shard = monsters.encode_rows(sorted(refs.values(), key=lambda row: int(row[1])))
	skill_shard = monsters.encode_rows(added)
	variant.write(variant_tables.text_path(CHARACTER_SHARD), character_shard)
	variant.write(variant_tables.text_path(SKILL_SHARD), skill_shard)
	variant_tables.list_shard(variant, CHARACTER_INDEX, CHARACTER_SHARD)
	variant_tables.list_shard(variant, SKILL_INDEX, SKILL_SHARD)
	summary = {"enabled": True, "format": FORMAT, "portOnly": True,
		"characters": {code: int(row[1]) for code, row in sorted(refs.items())},
		"alreadyNative": sorted(set(MONSTERS) - set(refs)),
		"skills": {row[3]: int(row[1]) for row in added},
		**presentation,
		"characterShardSha256": sro_pk2.digest(character_shard),
		"skillShardSha256": sro_pk2.digest(skill_shard),
		"laterArchiveHash": tables.sha256_of(media)}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode("utf-8"))
	return summary


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", required=True)
	parser.add_argument("--native-root", required=True)
	parser.add_argument("--output", required=True)
	args = parser.parse_args()
	# Off, add_quest_monsters only removes its owned outputs and reads no archive.
	if enabled():
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	print(json.dumps(add_quest_monsters(args.vsro_root, args.native_root, args.output), indent=2))
