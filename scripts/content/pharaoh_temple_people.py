"""
===========================================================================

pharaoh_temple_people.py - the Egypt temple guild agents (#5994)

Port-only, not native. The v1.188 server stands three guild agents in
the Temple region (0x8010): the trader/hunter agent (NPC_SD_GUILD_AGENT2,
Kapado), the thief agent (NPC_SD_GUILD_AGENT, Mohaira) and the job union
agent (NPC_SD_GUILD_AGENT3, Mansuana). They offer the Egypt temple
repeatable quests and end the field intro talks
(pharaoh_temple_quest_tables.py) and stand on the v1.696 npcpos
positions inside the Temple, which the v1.150 tables lack.

This layer stages them from the pinned v1.696 client on the same temple
switch (SRO_PHARAOH_TEMPLE) as the monsters: the three character rows
with their names, npcchat talk rows and the three stands. The v1.696
Data pass is already covered by the variant base (the VSRO data files
the native tree lacks, including npc/sd/sd_guild_agent*.bsr). Off, the
previous build's rows, names, chat, stands and shards leave. Their
speech text is merged with the quest strings by the temple quest table
import (the agents' _BS/_QS lines are quest text).

One importer owns one shard: characterdata_270001.txt and its empty
skilldata_270001.txt stand beside the temple's monster shard 270000.

===========================================================================
"""
import json

from content import alexandria_npcs as characters
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import later_npc_kinds
from content import later_world_import
from content import arabia_quest_tables as arabia
from content import variant_tables
from core import build_env
from core import pin_file
from core.atomic_write import write_atomically
from core.sro_paths import V1696_ARCHIVE_PINS

FLAG = "SRO_PHARAOH_TEMPLE"
MARKER = ".opensro-pharaoh-temple-people.json"
FORMAT = "opensro-pharaoh-temple-people-v1"
CHARACTER_SHARD = "characterdata_270001.txt"
SKILL_SHARD = "skilldata_270001.txt"
NPCPOS_TABLE = "npcpos.txt"
KINDS = ("NPC_SD_GUILD_AGENT", "NPC_SD_GUILD_AGENT2", "NPC_SD_GUILD_AGENT3")

SPEC = later_world_import.WorldImport(
	label="Pharaoh Temple guild agents",
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=V1696_ARCHIVE_PINS,
	pin_sentence="The guild agents come from the one pinned v1.696 client; its archives are never committed.",
	region_label="Pharaoh Temple guild agents",
	population_files=(),
)


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# stand_rows
#
# The later client's npcpos rows of the staged agents, renumbered onto
# the tree's identities.
# ================
def stand_rows(later_rows, later_ids, staged):
	rows = []
	for row in later_rows:
		if len(row) < 5:
			continue
		code = later_ids.get(row[0])
		if code not in staged:
			continue
		rows.append([str(staged[code]), *row[1:5]])
	return rows


# ================
# remove_owned
#
# The stands this layer laid in npcpos; the kinds, names, chat, shards
# and marker are reap_monsters'.
# ================
def remove_owned(variant, prior):
	stands = prior.get("stands")
	game_path = variant_tables.text_path(NPCPOS_TABLE)
	if stands and variant.laid_file(game_path) is not None:
		variant.write(game_path, arabia.drop_rows(variant.read(game_path), 0,
			{row[0] for row in stands}, prior.get("standsEnded", True)))


# ================
# add_pharaoh_temple_people
#
# The variant layer's entry point (variant_later_layers.py). Without
# the v1.696 client or with the switch off, a previous import is
# removed and no archive is read.
# ================
def add_pharaoh_temple_people(native, out, env=None):
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		return stage_pharaoh_temple_people(variant, env)


# ================
# stage_pharaoh_temple_people
# ================
def stage_pharaoh_temple_people(variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	remove_owned(variant, prior)
	if not flag_enabled(env):
		later_world_import.reap_monsters(SPEC, variant, prior)
		return {"enabled": False}
	root = later_world_import.client_root(None, SPEC.root_env, env)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	staged = later_npc_kinds.stage_npc_kinds(SPEC, variant, root, KINDS, prior)
	with later_tables.Archive.open(root) as read:
		later = later_tables.characters(read)
		later_ids = {row[characters.ID_COLUMN]: code for code, row in later.items() if code in KINDS}
		stands = stand_rows(read.rows(NPCPOS_TABLE), later_ids, staged["characters"])
	npcpos_path = variant_tables.text_path(NPCPOS_TABLE)
	npcpos = variant.read(npcpos_path)
	stands_ended = tables.decode_table(npcpos).endswith("\n")
	variant.write(npcpos_path, characters.append_rows(npcpos, stands))
	summary = {
		"enabled": True, "format": FORMAT, "source": "v1696",
		**staged, "stands": stands, "standsEnded": stands_ended,
	}
	write_atomically(marker, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	return summary
