"""
===========================================================================

daily_manager_import.py - the v1.696 Daily Quest Managers, talk only (#6137)

Port-only, later-native (v1.696). Staged whenever the pinned v1.696
client root (SRO_V1696_ROOT) is set, whatever SRO_DAILY_QUEST_MANAGERS
says: the switch decides at boot whether the server stands them
(simulation.LoadNpcWorldRoster), so flipping it never changes the
bundle a world is bound to (the #4925 rule).

The v1.696 client authors one Daily Quest Manager per town
(NPC_*_DAYMISSION, characterdata 40771-40778, one NpcChat row each);
the v1.150 tables carry none of them. This layer is their first slice:
the managers stand in town and talk. Their daily quests (QSP_DAILY_*,
QSP_DAILY_LAMP_*) are not ported. Hadad (NPC_AR_DAYMISSION, Baghdad) is
not staged: the pinned Data archive lacks his model
(res/npc/npc/arabia_townsoldier.bsr) and the later npcpos places him
nowhere, so the seven others are this layer's kinds.

From the pinned v1.696 archives it stages:

	kinds     the seven character rows, converted to the v1.150 layout,
	          with their names and characterinfo rows
	          (later_world_import.stage_kinds), in this layer's band
	chat      their NpcChat rows (later_world_import.merge_layer_chat):
	          the server grants a kind with npcchat speech its talk row
	          (simulation.ResolveNpcServices), so the client opens the
	          greeting with End conversation
	greeting  the chat rows' speech (SN_NPC_*_DAYMISSION_BS / _QS) into
	          textquest.txt, the table the v1.150 client reads speech
	          from, in the later client's English, without the sentences
	          that offer its own dailies (UNPORTED_OFFER)
	models    every Data file the kinds' .bsr closures name
	stands    the client's own npcpos rows, renumbered to the tree's
	          identities. Five managers have one (Jangan, Donwhang,
	          Hotan, Constantinople, Samarkand); Agron (Alexandria) and
	          Duro (Jupiter) have none, so they are staged and stand
	          nowhere (#6137 keeps them open).

Then, after its own marker, the managers' daily quests (port-only, custom,
#6167): daily_quest_tables.py stages them from the server's daily-quest
table, with a marker of its own, and removes them on the no-root path.

The stands carry no heading column; the server's facing for them is
npc_headings_daily.go's. Without the client root the layer removes
exactly what the marker records and reads no archive.

===========================================================================
"""
import json
from contextlib import ExitStack

from content import alexandria_npcs as characters
from cap110 import cap110_blue_berserk as blue
from cap110 import cap110_item_import as shared
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
from content import arabia_quest_tables as arabia
from content import later_tables
from content import later_world_import
from content import later_npc_kinds
from content import daily_quest_tables
from avatars import later_texts
from avatars import mall_avatar_import as avatars
from content import variant_tables
from core.atomic_write import write_atomically
from core import build_env
from core import pin_file

FLAG = "SRO_DAILY_QUEST_MANAGERS"
MARKER = ".opensro-daily-managers.json"
FORMAT = "opensro-daily-managers-v1"
# The 400000 band, after the Alchemy box's 390000: one importer owns
# one shard file (test_later_shard_bands.py).
CHARACTER_SHARD = "characterdata_400000.txt"
SKILL_SHARD = "skilldata_400000.txt"

# The managers this layer stages, by the v1.696 codenames (characterdata
# 40771-40777). NPC_AR_DAYMISSION (40778) is left out: see the header.
KINDS = (
	"NPC_CH_DAYMISSION",
	"NPC_WC_DAYMISSION",
	"NPC_EU_DAYMISSION",
	"NPC_CA_DAYMISSION",
	"NPC_KT_DAYMISSION",
	"NPC_SD_DAYMISSION",
	"NPC_JUPITER_DAYMISSION",
)

# The tables this layer writes rows into, beside its own shards.
NPCPOS_TABLE = "npcpos.txt"
CHAT_TABLE = "npcchat.txt"
TEXT_FILE = "textquest.txt"
# The later client's speech tables (three files in v1.696, one
# textquest.txt in v1.150), as tomb_quest_tables.py merges them. Their
# v1.696 rows carry a text id after the service cell; later_texts gives
# them back in the VSRO layout blue.fill_text reads.
TEXT_SOURCES = ("textquest_queststring.txt", "textquest_speech&name.txt", "textquest_otherstring.txt")
# npcchat: codename, base speech, quest speech (after the service
# column 0).
CHAT_CODE_COLUMN = 1
CHAT_SPEECH_COLUMNS = (2, 3)
NO_SPEECH = "xxx"
# Where the later greeting starts to offer the client's own dailies:
# skill points for levels 1-70, the Genie's Lamp from 71. Neither is
# ported, so the greeting ends before it.
UNPORTED_OFFER = " Level 1-70 players can take the regular Daily Quests"
# npcpos: object id, region, x, y, z.
NPCPOS_COLUMNS = 5

# The engine's reap reads the shard and marker names from a spec. The
# managers have no population: their stands are npcpos rows.
SPEC = later_world_import.WorldImport(
	label="Daily Quest Managers",
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=pin_file.V1696.pin_file,
	pin_sentence="The managers are built from the one pinned v1.696 client; its archives are never committed.",
	region_label="Daily Quest Managers",
	population_files=(),
)


# ================
# speech_symbols
#
# The speech keys the kinds' chat rows name, in chat order. "xxx" names
# none.
# ================
def speech_symbols(chat_rows, codes):
	symbols = []
	for row in chat_rows:
		if len(row) <= max(CHAT_SPEECH_COLUMNS) or row[CHAT_CODE_COLUMN] not in codes:
			continue
		for column in CHAT_SPEECH_COLUMNS:
			if row[column] != NO_SPEECH and row[column] not in symbols:
				symbols.append(row[column])
	return tuple(symbols)


# ================
# without_unported_offer
#
# One speech row, each language cell cut before the offer of the later
# client's own dailies.
# ================
def without_unported_offer(row):
	return [cell.split(UNPORTED_OFFER)[0] for cell in row]


# ================
# merge_speech
#
# The tree's textquest with the managers' speech, less the offer of quests
# this layer does not port: absent keys appended,
# a blank native row replaced by the later client's (blue.fill_text, the
# tomb quests' merge). Returns the table and what to restore on reap.
# ================
def merge_speech(raw, later_texts, symbols):
	by_key = {row[characters.TEXT_KEY_COLUMN]: without_unported_offer(row) for rows in later_texts for row in rows
		if len(row) > characters.TEXT_ENGLISH_COLUMN + 1}
	missing = sorted(set(symbols) - set(by_key))
	if missing:
		raise ValueError(f"the v1.696 client has no speech text for {missing}")
	return blue.fill_text(raw, by_key, symbols)


# ================
# stand_rows
#
# The later npcpos rows of the staged kinds, renumbered onto the tree's
# identities (staged: codename -> tree id; later_ids: later id ->
# codename). A kind the later table never places stands nowhere.
# ================
def stand_rows(later_rows, later_ids, staged):
	rows = []
	for row in later_rows:
		if len(row) < NPCPOS_COLUMNS:
			continue
		code = later_ids.get(row[0])
		if code not in staged:
			continue
		rows.append([str(staged[code]), *row[1:NPCPOS_COLUMNS]])
	return rows


# ================
# remove_speech
#
# The speech a previous build merged: appended lines leave, replaced
# lines come back. speech is that build's marker record, or None.
# ================
def remove_speech(variant, speech):
	game_path = variant_tables.text_path(TEXT_FILE)
	if speech and variant.laid_file(game_path) is not None:
		variant.write(game_path, blue.restore_text(variant.read(game_path), set(speech["appended"]), speech["replaced"]))


# ================
# remove_owned
#
# The rows this layer laid in shared tables: its stands and its speech.
# The kinds, names, chat rows, shards and marker are reap_monsters'; the
# model files are the caller's (all of them off, the dropped ones on).
# ================
def remove_owned(variant, prior):
	stands = prior.get("stands")
	game_path = variant_tables.text_path(NPCPOS_TABLE)
	if stands and variant.laid_file(game_path) is not None:
		variant.write(game_path, arabia.drop_rows(variant.read(game_path), 0,
			{row[0] for row in stands}, prior["standsEnded"]))
	remove_speech(variant, prior.get("speech"))


# ================
# add_daily_managers
#
# The variant layer's entry point (variant_later_layers.py). Without the
# v1.696 client a previous import is removed and no archive is read; with
# it the managers are staged whatever the switch says (#4925).
# ================
def add_daily_managers(native, out, env=None):
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		return stage_daily_managers(variant, env)


# ================
# stage_daily_managers
#
# Every build first removes what the previous one owned, so a rebuild
# restages from the tables the earlier layers left. No client root
# stops there.
# On, every read and refusal comes before the first write: a refused
# build leaves no row the marker does not record.
# ================
def stage_daily_managers(variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	remove_owned(variant, prior)
	root = build_env.setting(build_env.V1696_ROOT_ENV, env)
	if not root:
		variant_tables.remove_later_assets(variant, prior.get("assets", []))
		later_world_import.reap_monsters(SPEC, variant, prior)
		daily_quest_tables.remove_daily_quests(variant)
		return {"enabled": False, "reason": f"{build_env.V1696_ROOT_ENV} is not set"}
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	with ExitStack() as stack:
		archives, hashes = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		media, index = archives["Media"]
		read = later_tables.Archive.media(media, index)
		later = later_tables.characters(read)
		_, refs = later_npc_kinds.select_npc_kinds(SPEC.label, KINDS, (), later)
		symbols = speech_symbols(read.rows(CHAT_TABLE), set(refs))
		later_speech = [later_texts.later_text_rows(read, name) for name in TEXT_SOURCES]
		text_path = variant_tables.text_path(TEXT_FILE)
		text, appended, replaced = merge_speech(variant.read(text_path), later_speech, symbols)
		later_ids = {row[characters.ID_COLUMN]: code for code, row in later.items() if code in refs}
		later_stands = read.rows(NPCPOS_TABLE)
		assets = shared.copy_resource_closure(
			shared.character_model_seeds(refs.values(), characters.MODEL_COLUMN),
			variant, archives, posture=shared.WALK_EVERYTHING)
		staged = later_world_import.stage_kinds(SPEC.label, read, refs, variant, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda code: code in refs)
		chat = later_world_import.merge_layer_chat(read, variant, set(refs), prior.get("chatCodes", []))
	stands = stand_rows(later_stands, later_ids, staged["characters"])
	variant_tables.remove_dropped_assets(variant, prior.get("assets", []), assets)
	variant.write(text_path, text)
	npcpos_path = variant_tables.text_path(NPCPOS_TABLE)
	npcpos = variant.read(npcpos_path)
	stands_ended = tables.decode_table(npcpos).endswith("\n")
	variant.write(npcpos_path, characters.append_rows(npcpos, stands))
	summary = {
		"enabled": True, "format": FORMAT, "source": "v1696", "archiveHashes": hashes,
		**staged, "chatCodes": chat,
		"speech": {"appended": appended, "replaced": replaced},
		"stands": stands, "standsEnded": stands_ended,
		"unplaced": sorted(set(refs) - {code for code, identity in staged["characters"].items()
			if str(identity) in {row[0] for row in stands}}),
		"assets": assets,
	}
	write_atomically(marker, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	# The managers' daily quests (port-only, custom, #6167) stage with them,
	# after the managers' marker: a refused daily leaves the managers whole.
	summary["dailyQuests"] = daily_quest_tables.add_daily_quests(variant)["quests"]
	return summary
