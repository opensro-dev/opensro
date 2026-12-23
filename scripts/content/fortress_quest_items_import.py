"""
===========================================================================

fortress_quest_items_import.py - the siege quests' five scrolls (#4979)

PORT-ONLY, NOT NATIVE to v1.150: the later server pays five scrolls for
guard and player kills in a fortress war. Off unless SRO_FORTRESS_QUESTS is
on, the switch the server reads too (game/world/fortress/quests.go, which
holds the steps).

v1.150 has neither the scrolls nor the skills they use. Both stage from the
pinned v1.696 client, whose ten rows equal the v1.188 client's but for
their identities and skill groups. The skills go first, on
later_world_import's stage_kinds in a band of their own; that pass writes a
character shard too, which stays empty. The scrolls follow on the shared
later-items pass and bring the skills' texts along. Each pass keeps its own
marker, and off reaps exactly what the markers record.

===========================================================================
"""
import json
from contextlib import ExitStack

from avatars import mall_avatar_import as avatars
from cap110 import cap110_monsters as cap110
from content import fortress_blessing_import as blessing
from content import later_items_import
from content import later_tables
from content import later_world_import
from content import variant_tables
from core import build_env
from core import pin_file
from core.atomic_write import write_atomically
from vsro import import_vsro_alexandria as tables

FLAG = "SRO_FORTRESS_QUESTS"
ITEM_MARKER = ".opensro-fortress-quest-items.json"
SKILL_MARKER = ".opensro-fortress-quest-skills.json"
CHARACTER_SHARD = "characterdata_420000.txt"
SKILL_SHARD = "skilldata_420000.txt"
ITEM_SHARD = "itemdata_420000.txt"
LABEL = "siege quest"

# TID 3/3/13/1: a scroll that starts the skill its row names.
SCROLL_TYPE = ["3", "3", "13", "1"]
ITEMS = tuple((code, SCROLL_TYPE) for code in (
	"ITEM_ETC_SIEGE_DAMAGE_UP",
	"ITEM_ETC_SIEGE_DEFENSE_UP",
	"ITEM_ETC_SIEGE_SPEED_UP",
	"ITEM_ETC_SIEGE_EVATION_SCROLL",
	"ITEM_ETC_SIEGE_HIT_SCROLL",
))
SKILLS = (
	"SKILL_SIEGE_QUEST_DMG_UP_01",
	"SKILL_SIEGE_QUEST_DMG_ABS_01",
	"SKILL_SIEGE_QUEST_SPEEDUP_01",
	"SKILL_SIEGE_QUEST_EVATION_01",
	"SKILL_SIEGE_QUEST_HIT_01",
)

ITEM_SPEC = later_items_import.ItemsImport(
	label=LABEL,
	flag=FLAG,
	marker=ITEM_MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-fortress-quest-items-v1",
	limits=("Only the siege quests pay these scrolls: nothing drops or sells them.",),
)
SKILL_SPEC = later_world_import.WorldImport(
	label=LABEL,
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=SKILL_MARKER,
	pin_file=tables.PIN_FILE,
	pin_sentence="The siege quests are built from the one pinned v1.696 client; its archives are never committed.",
	region_label=LABEL,
	population_files=(),
)


# ================
# add_fortress_quest_items
#
# The variant layer's entry point (variant_later_layers.py).
# ================
def add_fortress_quest_items(native, output, v1696_root=None):
	with later_world_import.open_variant(LABEL, native, output) as variant:
		skills = stage_skills(variant, v1696_root)
	staged = later_items_import.add_items(ITEM_SPEC, native, output, v1696_root, extra_texts=skills["symbols"])
	return {**staged, "skills": skills["skills"]}


# ================
# stage_skills
#
# The five skill rows and the text symbols they name. A rebuild starts
# without the last build's rows.
# ================
def stage_skills(variant, v1696_root):
	marker = variant.root / SKILL_MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	if not build_env.switch(FLAG):
		later_world_import.reap_monsters(SKILL_SPEC, variant, prior)
		return {"skills": {}, "symbols": []}
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	with ExitStack() as stack:
		archives, _ = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		read = later_tables.Archive.media(*archives["Media"])
		staged = later_world_import.stage_kinds(LABEL, read, {}, variant, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda _code: False, extra_skills=SKILLS)
	rows = tables.table_rows(variant.read(variant_tables.text_path(SKILL_SHARD)))
	summary = {"format": "opensro-fortress-quest-skills-v1", "source": "v1696", **staged}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return {"skills": staged["skills"], "symbols": blessing.skill_symbols(rows)}
