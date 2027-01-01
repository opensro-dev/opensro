"""
===========================================================================

styria_blessings_import.py - the Styria Clash blessings' five skills

Port-only, not native. Off unless SRO_STYRIA_CLASH is on, the switch the
arena map (styria_import.py) and the server's match rules already read.

Opening a treasure box in the Clash gives one of five blessings for two
minutes. The later client names them in its server data, but no client's
skill table has a row for them. Without one the player's buff board showed
an empty slot: the icon and the name come from the skill table.

Each row is a native scroll's with the same effect, which also gives the
icon, with its own name, number, duration and values. The server finds the
five by codename (game/action/styria_buffs.go) and installs the same values;
TestStyriaBlessingsAgreeWithTheSkillTable compares the two.

A switch off removes exactly what the marker records. No archive is read.

===========================================================================
"""
import json
from pathlib import Path

from cap110 import cap110_monsters as cap110
from content import alexandria_npcs as characters
from content import later_world_import
from content import variant_tables
from content.reset_scroll_import import text_row
from core import build_env
from core import published_ids
from core.atomic_write import write_atomically

FLAG = "SRO_STYRIA_CLASH"
MARKER = ".opensro-styria-blessings.json"
# styria_import owns skilldata_230000.txt; one importer owns one shard.
SKILL_SHARD = "skilldata_230001.txt"
SKILL_INDEX = "skilldata.txt"
NAME_TABLE = "textdataname.txt"
DURATION_MS = 2 * 60 * 1000

# Skill row columns: number, chain, codename, its Korean note, the chain's
# name, the casting states, the name and tooltip symbols, and the program.
ID, CHAIN, CODENAME, NOTE, CHAIN_NAME = 1, 2, 3, 4, 5
CASTING_STATES = 18
NAME_SYMBOL, TOOLTIP_SYMBOL = 62, 64
PROGRAM = 69


# ================
# tag
#
# A program word: the effect's four letters as the table writes them.
# ================
def tag(letters):
	return int.from_bytes(letters.encode(), "big")


# A native scroll's program opens with the timed buff and its duration.
TIMED_BUFF, DURATION = tag("cbuf"), tag("dura")
BOTH_DAMAGE_KINDS = 15
# Each blessing: (codename, the native scroll it is copied from, name,
# tooltip, effect words), in the server's order.
BLESSINGS = (
	("SKILL_ARENA_JOB_WAR_DAMAGE_BUFF", "SKILL_MALL_DAMAGE_INC_20P_SCROLL_01", "Blessing of Striking",
		"Damage rises by 30%.", (tag("dru"), 30, 30)),
	("SKILL_ARENA_JOB_WAR_ABSORB_BUFF", "SKILL_MALL_DAMAGE_ABS_20P_SCROLL_01", "Blessing of Warding",
		"Damage taken falls by 30%.", (tag("odar"), BOTH_DAMAGE_KINDS, 30)),
	("SKILL_ARENA_JOB_WAR_VITALITY_BUFF", "SKILL_ETC_GNGWC_HP_UP_1000_01", "Blessing of Vitality",
		"HP and MP rise by 1000.", (tag("hpi"), 1000, 0, tag("mpi"), 1000, 0)),
	("SKILL_ARENA_JOB_WAR_ACCURACY_BUFF", "SKILL_ETC_E051123_HIT_SCROLL_01", "Blessing of Accuracy",
		"Attack rate rises by 20%.", (tag("hr"), 0, 20)),
	("SKILL_ARENA_JOB_WAR_PARRY_BUFF", "SKILL_ETC_E051123_EVATION_SCROLL_01", "Blessing of Parrying",
		"Parry rate rises by 20%.", (tag("er"), 0, 20)),
)
CODES = tuple(code for code, *_ in BLESSINGS)
WHERE = " It lasts two minutes and ends when you leave the Styria Clash."


# ================
# blessing_row
#
# The scroll's row as the blessing's. Its casting states go: a blessing runs
# beside the scroll it was copied from. A scroll whose program is not one
# timed buff refuses, or words of the old effect could stay behind.
# ================
def blessing_row(source, code, identity, effect):
	row = list(source)
	if row[PROGRAM:PROGRAM + 2] != [str(TIMED_BUFF), str(DURATION)]:
		raise ValueError(f"{row[CODENAME]} is no timed buff to copy {code} from")
	row[ID] = row[CHAIN] = str(identity)
	row[CODENAME] = code
	row[NOTE] = row[CHAIN_NAME] = code
	row[CASTING_STATES] = "0"
	row[NAME_SYMBOL], row[TOOLTIP_SYMBOL] = name_symbol(code), tooltip_symbol(code)
	program = [TIMED_BUFF, DURATION, DURATION_MS, *effect]
	row[PROGRAM:] = [str(word) for word in program] + ["0"] * (len(row) - PROGRAM - len(program))
	return row


# ================
# name_symbol
# ================
def name_symbol(code):
	return "SN_" + code


# ================
# tooltip_symbol
# ================
def tooltip_symbol(code):
	return "SN_" + code + "_TT_DESC"


# ================
# add_styria_blessings
#
# The variant layer's entry point (variant_later_layers.py).
# ================
def add_styria_blessings(native, out):
	with later_world_import.open_variant("Styria blessings", native, out) as variant:
		marker = Path(variant.root) / MARKER
		prior = cap110.read_json(marker) if marker.exists() else {}
		# A rebuild and the off path both start without this import's texts.
		variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
		if not build_env.switch(FLAG):
			if prior:
				variant_tables.remove_shard(variant, SKILL_INDEX, SKILL_SHARD)
			marker.unlink(missing_ok=True)
			return {"enabled": False}
		return stage_blessings(variant, marker, prior)


# ================
# stage_blessings
# ================
def stage_blessings(variant, marker, prior):
	standing = {row[CODENAME]: row for row in cap110.tree_skills(variant, SKILL_SHARD)}
	missing = [source for _, source, *_ in BLESSINGS if source not in standing]
	if missing:
		raise ValueError(f"the tree has no skill {', '.join(missing)} to copy a blessing from")
	twice = [code for code in CODES if code in standing]
	if twice:
		raise ValueError(f"another import already stages {', '.join(twice)}")
	occupied = {int(row[ID]) for row in standing.values() if row[ID].isdigit()}
	allocated = published_ids.allocate_unheld(published_ids.SKILLS, occupied, list(CODES), prior.get("skills", {}))
	rows, texts = [], []
	for code, source, name, tooltip, effect in BLESSINGS:
		rows.append(blessing_row(standing[source], code, allocated[code], effect))
		texts += [text_row(name_symbol(code), name), text_row(tooltip_symbol(code), tooltip + WHERE)]
	rows.sort(key=lambda row: int(row[ID]))
	variant.write(variant_tables.text_path(SKILL_SHARD), variant_tables.encode_rows(rows))
	variant_tables.list_shard(variant, SKILL_INDEX, SKILL_SHARD)
	names = variant_tables.text_path(NAME_TABLE)
	variant.write(names, characters.append_rows(variant.read(names), texts))
	summary = {"enabled": True, "format": "opensro-styria-blessings-v1", "portOnly": True,
		"skills": {code: allocated[code] for code in CODES}, "texts": [row[1] for row in texts]}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
