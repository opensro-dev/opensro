"""
===========================================================================

variant_later_layers.py - the later sources' optional world layers, in order

Port-only, not native. The Alexandria variant build stacks a run of
independently optional layers on top of its own stage: each reads a
later source (the v1.696 client, the ISRO-R nest extraction), has its
own switch, and on its off path reaps what a previous on build of a
reused variant root left behind. Each layer owns its import module;
this module owns only their order, the variant manifest key each one's
summary lands under and the variant step each runs as, so a new layer
is one row here, not another block in the builder.

The order is load-bearing: the Sky Temple's identity space and the
catalogue merges come first, and every later layer merges after them.

===========================================================================
"""
from content import alchemy_box_items_import
from content import arabia_import
from content import awaken_stones_import
from content import battle_arena_import
from content import battle_arena_items_import
from content import colosseum_import
from content import constantinople_import
from content import craft_recipes_import
from content import daily_manager_import
from content import event_speed_scroll_import
from content import export_world_import
from content import gears_stone_import
from content import god_import
from content import hunting2_import
from content import job_equipment_import
from content import jupiter_import
from content import later_gear_import
from content import later_mall_items
from content import magic_cube_import
from content import magic_pop_import
from content import muhan_import
from content import pharaoh_temple_import
from content import pharaoh_temple_people
from content import quest_marker_import
from content import reset_scroll_import
from content import rigid_import
from content import siege_dungeon_import
from content import siege_dungeon_kinds_import
from content import siege_engine_effects
from content import skytemple_import
from content import socket_stone_items_import
from content import styria_blessings_import
from content import styria_import
from content import styria_items_import
from content import switch_scroll_import
from content import temple_entry_import
from content import temple_quest_items_import
from content import temple_talisman_import
from content import temple_trigger_import
from content import tomb_box_import
from content import tomb_general_skills_import
from content import fortress_blessing_import
from content import fortress_quest_items_import
from content import tomb_escort_cos_import
from content import winter_event_import

# (variant manifest key, layer entry point taking (native, out)), in
# build order.
LATER_LAYERS = (
	# The Sky Temple fields: their own switch and source, after the
	# populations whose identity space they share.
	("skyTemple", skytemple_import.add_skytemple),
	# The Arabia continent: after the Sky Temple fields whose identity
	# and catalogue merges it follows.
	("arabia", arabia_import.add_arabia),
	("jupiter", jupiter_import.add_jupiter),
	# The Forgotten World's talismans (#4898) ride SRO_CAP110_TEMPLE and
	# stage before the GOD layer, whose rewards join reads the installed
	# items: without them their four drop groups keep no member.
	("templeTalismans", temple_talisman_import.add_temple_talismans),
	# The GOD temple worlds ride SRO_CAP110_TEMPLE (with its cap-110
	# pairing), on the later-world engine Jupiter shares.
	("god", god_import.add_god),
	("templeEntry", temple_entry_import.add_temple_entry),
	# The Forgotten World's in-world triggers, gates and notices (#4889):
	# the same SRO_FORGOTTEN_WORLD_ENTRY switch, after the entry content
	# it dresses.
	("templeTriggers", temple_trigger_import.add_temple_triggers),
	# The Forgotten World quests' 47 items (#4933): the same switch,
	# staged before the quests that collect and deliver them.
	("templeQuestItems", temple_quest_items_import.add_temple_quest_items),
	("muhan", muhan_import.add_muhan),
	("hunting2", hunting2_import.add_hunting2),
	# The Styria Clash arena map (#3272): its own switch, on the
	# later-world engine; the match rules are #3648.
	("styria", styria_import.add_styria),
	# The Styria Clash reward items (#4375): the same switch stages
	# the four v1.696 rows the match reward grants, in their own
	# item shard beside the arena.
	("styriaItems", styria_items_import.add_styria_items),
	# The Clash's five blessings: the same switch gives each a skill
	# row copied from a native scroll, for its icon and name.
	("styriaBlessings", styria_blessings_import.add_styria_blessings),
	# The Survival Arena's Colosseum (#3931): the arena's own switch,
	# the map alone on the same engine path as the Styria Clash.
	("colosseum", colosseum_import.add_colosseum),
	# The Battle Arena maps (#3910): their own switch, the Score, Flag
	# and Occupy ground alone on the same engine path as the Styria
	# Clash; the match rules are #3910's later slices.
	("battleArena", battle_arena_import.add_battle_arena),
	# The Battle Arena coin (#3910): the same switch stages the one
	# v1.696 item the arena pays and its store charges, in its own item
	# shard beside the maps.
	("battleArenaItems", battle_arena_items_import.add_battle_arena_items),
	# The socket stones and their two tools (#3911), on the switch the
	# server's socket rules read; their skills are a later slice.
	("socketStones", socket_stone_items_import.add_socket_stone_items),
	# The hunters' and thieves' own gear and the Shining Stones it is made
	# of (#4575): SRO_JOB_EQUIPMENT, off by default.
	("jobEquipment", job_equipment_import.add_job_equipment),
	# The recipes that craft the lower socket stones (SRO_CRAFTING) and the
	# job equipment (SRO_JOB_EQUIPMENT), after the items they make (#4575),
	# and the siege engines' summon scrolls (SRO_FORTRESS_SIEGE_ENGINES).
	("craftRecipes", craft_recipes_import.add_craft_recipes),
	# Their swing, projectile and sounds, on the same switch.
	("siegeEngineEffects", siege_engine_effects.add_siege_engine_effects),
	# The 12th degree gear Awaken Stones make (#4574):
	# SRO_MAX_ITEM_DEGREE=12, off by default.
	("laterGear", later_gear_import.add_later_gear),
	# The Awaken Stones and the gear upgrades they make (#4574):
	# SRO_AWAKEN_STONES, after the later gear both pieces come from.
	("awakenStones", awaken_stones_import.add_awaken_stones),
	# The Alchemy box's Advanced Destroyer Rondo and captions (#3915):
	# SRO_ALCHEMY_BOX stages the one v1.696 rondo row beside the socket
	# stones' item layers.
	("alchemyBoxItems", alchemy_box_items_import.add_alchemy_box_items),
	# The Constantinople fortress: its own switch and source (the v1.696
	# client), on the merge machinery the Sky Temple shares.
	("constantinople", constantinople_import.add_constantinople),
	# The export-world areas ride SRO_EXPORT_WORLD on the pinned
	# content archive (#3329): last of the world layers, so their
	# reserved identity band (250000) allocates after every other
	# later population's.
	("exportWorld", export_world_import.add_export_world),
	# The Pharaoh Temple's monsters ride the temple's own switch
	# (SRO_PHARAOH_TEMPLE), in its dungeons build_alexandria_variant
	# stages: no region merge, its own identity band (270000). The
	# dungeons' own summary is the manifest's "pharaohTemple".
	("pharaohTempleMonsters", pharaoh_temple_import.add_pharaoh_temple_monsters),
	# The temple's three guild agents (#5994): the same switch, from the
	# pinned v1.696 client; their stands sit in the Temple region.
	("pharaohTemplePeople", pharaoh_temple_people.add_pharaoh_temple_people),
	# The gears magic stones ride the mall's own switch
	# (SRO_MALL_CATEGORIES): keep their item shard so bought stones
	# stay valid, even though the mall no longer lists them.
	("gearsStones", gears_stone_import.add_stones),
	# The mall Magic Cubes (port-only, #3906): SRO_MAGIC_CUBE stages the
	# sixteen v1.696 rows in their own shard (190003).
	("magicCubes", magic_cube_import.add_magic_cubes),
	# The Ch'in Tomb treasure boxes' guards (#4810): SRO_TOMB_TREASURE_BOXES
	# (the server's own switch) stages the two kinds the open event
	# summons, from the pinned VSRO client, in their own band (350000),
	# no placement.
	("tombBoxes", tomb_box_import.add_tomb_boxes),
	# The Ch'in Tomb generals' fourth skill (#2960) has no animation set in
	# v1.150: its eight sets stage from the pinned VSRO client whenever the
	# build names it (#5009); the tomb switch decides at boot what casts.
	("tombGeneralSkills", tomb_general_skills_import.add_tomb_general_skills),
	# No tomb reward-items layer: Baekryoung step 17's two rings are
	# ordinary degree-10 accessories the cap110 items step already
	# stages in itemdata_110000.txt, and one codename has one owner.
	# A second stager here refused every build (#6011).
	# The Qin-Shi capture escorts' kinds (#5998): SRO_QINSHI_TOMB stages
	# the three follower kinds the Baekryoung capture and escort steps
	# raise, from the pinned VSRO client, in the next tomb band
	# (350001), no placement.
	("tombEscortCos", tomb_escort_cos_import.add_tomb_escort_cos),
	# The fortress blessings' six skills (#4980): SRO_FORTRESS_BLESS (the
	# server's own switch) stages them from the pinned VSRO client in
	# their own band (410000), no character and no placement.
	("fortressBlessing", fortress_blessing_import.add_fortress_blessing),
	# The siege quests' five scrolls and their skills (#4979):
	# SRO_FORTRESS_QUESTS (the server's own switch) stages them from the
	# pinned v1.696 client in their own band (420000).
	("fortressQuestItems", fortress_quest_items_import.add_fortress_quest_items),
	# The Item Mall reset scrolls (port-only): each its own switch
	# (SRO_STAT_RESET_SCROLL, SRO_SKILL_RESET_SCROLL) stages its v1.696
	# item in its own shard (300000).
	("resetScrolls", reset_scroll_import.add_reset_scrolls),
	# The Cave of Discipline's map (#6794): SRO_SIEGE_DUNGEON (the
	# server's own switch) stages the region 0x8011 ground and its
	# AINavData from the v1.696 client, with the blocks' resources; the
	# dungeoninfo row joins while the DOF stands in the tree.
	("siegeDungeon", siege_dungeon_import.add_siege_dungeon),
	# Its twelve ordinary monsters and its exit NPC (#7187), behind the same
	# switch, in their own band (450000). No placement: the server owns the
	# nests and the exit's stand.
	("siegeDungeonKinds", siege_dungeon_kinds_import.add_siege_dungeon_kinds),
	# The Item Mall switch scrolls ride their own flags (SRO_WEAPON_,
	# SRO_ARMOR_ and SRO_ACCESSORY_SWITCH_SCROLL): each on stages its
	# item beside the mall listing the server authors.
	("switchScrolls", switch_scroll_import.add_switch_scrolls),
	# The winter event's monsters: later-native rows, staged
	# whenever the later client root is there (#4925);
	# SRO_CHRISTMAS_EVENT decides at boot what spawns, in their
	# own identity band, no placement.
	("winterEvent", winter_event_import.add_winter_monsters),
	# The event Moving Speed Scroll (port-only): one shipped skill row and
	# its description change in place, so the gift adds to the free scroll.
	("eventSpeedScroll", event_speed_scroll_import.add_event_speed_scroll),
	# The Rigid L2 summon scrolls (#3785): later-native content with
	# no switch of their own - on whenever the later client root is
	# there, like the sources every layer above reads; band 320000,
	# no placement.
	("rigidScrolls", rigid_import.add_rigid),
	# The v1.696 Daily Quest Managers (port-only, later-native, #6137):
	# staged whenever the later client root is there - seven
	# NPC_*_DAYMISSION kinds in their own band (400000) with their chat,
	# speech and models, and the five stands the client's npcpos places;
	# SRO_DAILY_QUEST_MANAGERS decides only at boot whether they stand.
	("dailyManagers", daily_manager_import.add_daily_managers),
	# The v1.696 coloured quest marker art (port-only, later-native): the
	# eight "?" and "!" models with their programs, staged whenever the
	# later client root is there; the Experimental "Quest marker colours"
	# option decides in the browser whether they draw.
	("questMarkers", quest_marker_import.add_quest_markers),
	# The v1.696 Magic POP pool (later-native, the port's default;
	# SRO_MAGIC_POP_V1696 off restores v1.150's): its prize gear in its
	# own shard (190004) and the three gacha tables the server reads.
	# Before the later mall items, after every other item layer.
	("magicPop", magic_pop_import.add_magic_pop),
	# The v1.696 Item Mall items the later goods sell (#4240 part 3):
	# later-native, no switch, on whenever the v1.696 client root is
	# named; last of the layers, so the later mall goods step that
	# follows in the builder sees their rows.
	("laterMallItems", later_mall_items.add_later_mall_items),
)


# The layers that read the pinned VSRO client take the root the variant
# build names first, as the steps outside this table do (roc, the
# fortresses); the rest read the native tree and their own later client.
VSRO_LAYERS = frozenset({"tombBoxes", "tombGeneralSkills", "tombEscortCos", "fortressBlessing", "templeEntry", "templeTriggers"})


# ================
# layer_arguments
#
# What the variant build registers a layer's step with.
# ================
def layer_arguments(key, vsro_root, native, out):
	return (vsro_root, native, out) if key in VSRO_LAYERS else (native, out)


# ================
# step_name
#
# The variant step a layer runs as (build_alexandria_variant registers
# one step per layer, in this order, #4337). A layer that is off returns
# its own off summary (and has reaped a previous on build), so the
# manifest always names every layer.
# ================
def step_name(key):
	return "later-" + key
