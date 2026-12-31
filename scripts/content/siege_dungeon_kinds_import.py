"""
===========================================================================

siege_dungeon_kinds_import.py - the Cave of Discipline's monsters and exit

PORT-ONLY, NOT NATIVE. Off unless SRO_SIEGE_DUNGEON is "1", "on" or
"true", the switch the cave's map (siege_dungeon_import.py) and the
server read. The cave's nests name twelve ordinary kinds v1.150 never had
(MOB_EVE_STRONG_*), ten generals and one NPC, the way out
(NPC_SIEGE_DUNGEON_TELEPORT). Without their rows the server refuses the
population at boot.

v1.150 has the generals' codenames (MOB_FW_*) for other monsters, its
fortress tablets' guards. One codename stands in one row, so the later
rows are staged under the cave's own name (MOB_SIEGE_DUNGEON_*) and the
fortress keeps its guards.

From the pinned v1.696 client, the one the map comes from, this stages
the twenty-three character rows in the v1.150 layout, their skills, names and
characterinfo rows (later_world_import.stage_kinds), the exit's
greeting, and the model files the tree still lacks.

No placement: the server owns the nests
(apps/server/internal/game/world/monster/siege_dungeon.go) and the exit's
stand (world/simulation/siege_dungeon_exit.go). A test keeps KINDS equal
to the kinds the server's file names. Off reaps exactly what the marker
records and reads no archive.

===========================================================================
"""
import json
from contextlib import ExitStack

from avatars import later_texts
from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_monsters as cap110
from content import alexandria_npcs as characters
from content import daily_manager_import as managers
from content import later_tables
from content import later_npc_kinds
from content import later_world_import
from content import siege_dungeon_import as cave
from content import variant_tables
from core import build_env
from core import pin_file
from core.atomic_write import write_atomically

LABEL = "Cave of Discipline kinds"
MARKER = ".opensro-siege-dungeon-kinds.json"
FORMAT = "opensro-siege-dungeon-kinds-v1"
# This layer's own band (test_later_shard_bands).
CHARACTER_SHARD = "characterdata_450000.txt"
SKILL_SHARD = "skilldata_450000.txt"
# The model cell of a kind that wears its base kind's model.
NO_MODEL = "xxx"

MONSTERS = (
	"MOB_EVE_STRONG_DH_BLINDMON_CLON",
	"MOB_EVE_STRONG_KK_YETI_CLON",
	"MOB_EVE_STRONG_RM_ANTELOPE_CLON",
	"MOB_EVE_STRONG_RM_WINGTRIBESPEAR",
	"MOB_EVE_STRONG_SD_KEISAS",
	"MOB_EVE_STRONG_SD_MUMMY_RAGE",
	"MOB_EVE_STRONG_SD_SAND_HYENA",
	"MOB_EVE_STRONG_SD_TELBASTA",
	"MOB_EVE_STRONG_TQ_ROYALSOLDIER_CLON2",
	"MOB_EVE_STRONG_TQ_SNAKEMAN_CLON2",
	"MOB_EVE_STRONG_TQ_SNAKESLAVE_CLON2",
	"MOB_EVE_STRONG_TQ_TOMBSOLDIER_CLON2",
)
EXIT_NPC = "NPC_SIEGE_DUNGEON_TELEPORT"
# The exit's greeting. The client shows it over the exit row itself
# (foundation/gameplay/party-recall.ts), so the later client's talk row
# (npcchat) stays out: with one the server grants a conversation, which
# opens in place of the menu. That row names a quest line too (_PS), which
# v1.696 has no text for.
EXIT_SPEECH = "SN_NPC_SIEGE_DUNGEON_TELEPORT_BS"
# The generals by kind and level, under the later client's prefix and ours.
SOURCE_GENERAL_PREFIX = "MOB_FW_"
GENERAL_PREFIX = "MOB_SIEGE_DUNGEON_"
GENERALS = tuple(GENERAL_PREFIX + name for name in (
	"BATTLEGOLEM_070", "BATTLEGOLEM_075",
	"HYEONGCHEON_090", "HYEONGCHEON_095",
	"MUJIGI_060", "MUJIGI_065", "MUJIGI_100", "MUJIGI_105",
	"TAESE_080", "TAESE_085",
))
KINDS = (*MONSTERS, EXIT_NPC, *GENERALS)

# The engine's reap reads the shard and marker names from a spec.
SPEC = later_world_import.WorldImport(
	label=LABEL,
	flag=cave.FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=pin_file.V1696.pin_file,
	pin_sentence="The cave's kinds are built from one pinned v1.696 client; its archives are never committed.",
	region_label="Cave of Discipline",
	population_files=(),
)


# ================
# source_code
#
# The codename a kind of ours has in the later client.
# ================
def source_code(code):
	return code.replace(GENERAL_PREFIX, SOURCE_GENERAL_PREFIX)


# ================
# cave_refs
#
# The kinds' converted rows under our codenames. A general's sounds and
# hit effects come from its family's row (MOB_FW_<kind>_001), which column 4
# names and v1.150 has.
# ================
def cave_refs(later):
	_, refs = later_npc_kinds.select_npc_kinds(LABEL, [source_code(code) for code in KINDS], (), later)
	rows = {code: refs[source_code(code)] for code in KINDS}
	for code, row in rows.items():
		row[characters.CODENAME_COLUMN] = code
	return rows


# ================
# add_siege_dungeon_kinds
#
# The variant layer's entry point (variant_later_layers.py).
# ================
def add_siege_dungeon_kinds(native, out, env=None):
	with later_world_import.open_variant(LABEL, native, out) as variant:
		return stage_siege_dungeon_kinds(variant, env)


# ================
# stage_siege_dungeon_kinds
# ================
def stage_siege_dungeon_kinds(variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	managers.remove_speech(variant, prior.get("speech"))
	if not cave.siege_dungeon_enabled(env):
		variant_tables.remove_later_assets(variant, prior.get("assets", []))
		later_world_import.reap_monsters(SPEC, variant, prior)
		return {"enabled": False}
	root = build_env.v1696_input_root(env)
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	with ExitStack() as stack:
		archives, hashes = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		media, index = archives["Media"]
		read = later_tables.Archive.media(media, index)
		refs = cave_refs(later_tables.characters(read))
		modeled = [row for row in refs.values() if row[characters.MODEL_COLUMN] != NO_MODEL]
		speech = [later_texts.later_text_rows(read, name) for name in managers.TEXT_SOURCES]
		text_path = variant_tables.text_path(managers.TEXT_FILE)
		text, appended, replaced = managers.merge_speech(variant.read(text_path), speech, (EXIT_SPEECH,))
		assets = shared.copy_resource_closure(shared.character_model_seeds(modeled, characters.MODEL_COLUMN),
			variant, archives, posture=shared.WALK_EVERYTHING)
		staged = later_world_import.stage_kinds(LABEL, read, refs, variant, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda code: code in refs)
	variant.write(text_path, text)
	variant_tables.remove_dropped_assets(variant, prior.get("assets", []), assets)
	summary = {"enabled": True, "format": FORMAT, "source": "v1696", "archiveHashes": hashes, **staged,
		"speech": {"appended": appended, "replaced": replaced}, "assets": assets}
	write_atomically(marker, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	return summary
