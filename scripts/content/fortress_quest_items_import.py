"""
===========================================================================

fortress_quest_items_import.py - the siege quests' five scrolls (#4979)

PORT-ONLY, NOT NATIVE to v1.150: the later server pays five scrolls for
guard and player kills in a fortress war. Off unless SRO_FORTRESS_QUESTS is
on, the switch the server reads too (game/world/fortress/quests.go, which
holds the steps).

v1.150 has neither the scrolls nor the skills they use. Both stage from the
pinned v1.696 client, whose ten rows equal the v1.188 client's but for
their identities and skill groups. The skills go first
(later_skills_import.py), in a band of their own. The scrolls follow on the
shared later-items pass and bring the skills' texts along. Each pass keeps its own
marker, and off reaps exactly what the markers record.

===========================================================================
"""
from content import later_items_import
from content import later_skills_import
from content import later_world_import
from core import build_env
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
		skills = later_skills_import.stage_skills(SKILL_SPEC, "opensro-fortress-quest-skills-v1",
			variant, v1696_root, lambda _read: SKILLS)
	staged = later_items_import.add_items(ITEM_SPEC, native, output, v1696_root, extra_texts=skills["symbols"])
	return {**staged, "skills": skills["skills"]}
