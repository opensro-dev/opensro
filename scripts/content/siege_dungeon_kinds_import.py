"""
===========================================================================

siege_dungeon_kinds_import.py - the Cave of Discipline's monsters and exit

PORT-ONLY, NOT NATIVE. Off unless SRO_SIEGE_DUNGEON is "1", "on" or
"true", the switch the cave's map (siege_dungeon_import.py) and the
server read. The cave's nests name twelve ordinary kinds v1.150 never had
(MOB_EVE_STRONG_*) and one NPC, the way out
(NPC_SIEGE_DUNGEON_TELEPORT). Without their rows the server refuses the
population at boot.

From the pinned v1.696 client, the one the map comes from, this stages
the thirteen character rows in the v1.150 layout, their skills, names and
characterinfo rows (later_world_import.stage_kinds), and the model files
the tree still lacks. The cave's generals (MOB_FW_*) are v1.150's own
rows and stay as they are.

No placement: the server owns the nests
(apps/server/internal/game/world/monster/siege_dungeon.go) and the exit's
stand (world/simulation/siege_dungeon_exit.go). A test keeps KINDS equal
to the kinds the server's file names. Off reaps exactly what the marker
records and reads no archive.

===========================================================================
"""
import json
from contextlib import ExitStack

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_monsters as cap110
from content import alexandria_npcs as characters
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
KINDS = (*MONSTERS, EXIT_NPC)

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
		_, refs = later_npc_kinds.select_npc_kinds(LABEL, KINDS, (), later_tables.characters(read))
		modeled = [row for row in refs.values() if row[characters.MODEL_COLUMN] != NO_MODEL]
		assets = shared.copy_resource_closure(shared.character_model_seeds(modeled, characters.MODEL_COLUMN),
			variant, archives, posture=shared.WALK_EVERYTHING)
		staged = later_world_import.stage_kinds(LABEL, read, refs, variant, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda code: code in refs)
	variant_tables.remove_dropped_assets(variant, prior.get("assets", []), assets)
	summary = {"enabled": True, "format": FORMAT, "source": "v1696", "archiveHashes": hashes, **staged, "assets": assets}
	write_atomically(marker, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	return summary
