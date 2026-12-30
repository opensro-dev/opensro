"""
===========================================================================

event_speed_scroll_import.py - the event Moving Speed Scroll adds its speed

Port-only, not native. The Moving Speed Scroll (ITEM_ETC_E051123_SPEED_UP_
SCROLL) is a gift of the winter, Halloween and CTF tables. v1.150 gives it
+50% for an hour as an ordinary speed buff: hste, and casting state 6 in
column 18, which every speed scroll, speed potion and walking skill shares.
A second one is refused while the first runs, and of two that do run only
the first counts (statuseffect/movement.go). Every character here holds a
+100% scroll that is never used up (enterworld/starterkit.go), so the gift
could not be used beside it, and was worth less instead of it.

The scroll takes the shipped additive speed word instead (hst3, which the
fortress commander's buff and the Devil's Spirit skills carry): it
multiplies whatever ordinary speed buff runs. It also takes a casting state
of its own, which no other row uses: it runs beside the others in any
order, and a second one is refused with the message the others give.

The value: +25% on the free scroll's +100% is +150% in all, a run speed of
125 against 100 with the free scroll alone and 150 for the common riding
animals, so a mount stays the faster way to travel. The shipped hst3 buffs
give 10 to 20%.

The skill row and the item's English description change together, in the
variant's copies of the two tables; every other record keeps its bytes. A
record that reads neither as shipped nor as changed refuses.

===========================================================================
"""
from content import later_world_import
from content import variant_tables

SKILL_SHARD = "skilldata_5000.txt"
NAME_TABLE = "textdataname.txt"
SCROLL_SKILL = "SKILL_ETC_E051123_SPEED_UP_SCROLL_01"
SCROLL_DESCRIPTION = "SN_ITEM_ETC_E051123_SPEED_UP_SCROLL_TT_DESC"
# Parameter words of a skill row: an ordinary speed buff, of which one
# counts at a time, and the additive one.
ORDINARY_SPEED = int.from_bytes(b"hste", "big")
ADDITIVE_SPEED = int.from_bytes(b"hst3", "big")
SHIPPED_PERCENT = 50
SCROLL_PERCENT = 25
# The casting state every ordinary speed buff holds, and the scroll's own.
SPEED_STATE = 6
SCROLL_STATE = 255
# Skill row columns: the casting states, the speed word and its value.
SKILL_STATES, SKILL_SPEED_WORD, SKILL_SPEED_PERCENT = 18, 72, 73
TEXT_ENGLISH = 8
# What the scroll gives in all beside the +100% scroll everyone holds.
PERCENT_WITH_FREE_SCROLL = 150
SHIPPED_TEXT = (
	"<sml2>Moving speed will be fast right after opening the scroll.<br><br><br><br>"
	'<strong><font color="255,236,219,156">Moving speed 50% increase, Available time 1 hour</font></strong></sml2>'
)
SCROLL_TEXT = (
	"<sml2>Moving speed rises right after opening the scroll, on top of any other moving speed effect. "
	f"Together with the Beginner's Moving Speed Scroll it is {PERCENT_WITH_FREE_SCROLL}% faster.<br><br><br><br>"
	f'<strong><font color="255,236,219,156">Moving speed {SCROLL_PERCENT}% increase on top, Available time 1 hour</font></strong></sml2>'
)
UTF16 = "utf-16-le"
RECORD_END = "\r\n"
# Per table and record: the columns that change, each as shipped and as changed.
CHANGES = (
	(SKILL_SHARD, SCROLL_SKILL, {
		SKILL_STATES: (str(SPEED_STATE), str(SCROLL_STATE)),
		SKILL_SPEED_WORD: (str(ORDINARY_SPEED), str(ADDITIVE_SPEED)),
		SKILL_SPEED_PERCENT: (str(SHIPPED_PERCENT), str(SCROLL_PERCENT)),
	}),
	(NAME_TABLE, SCROLL_DESCRIPTION, {TEXT_ENGLISH: (SHIPPED_TEXT, SCROLL_TEXT)}),
)


# ================
# changed_record
#
# The table's bytes with the columns changed in the one record key names. A
# record already changed leaves the table as it is, so a rebuilt variant
# writes the same bytes.
# ================
def changed_record(raw, key, columns):
	text = raw.removeprefix(variant_tables.UTF16_MARK).decode(UTF16)
	cell = f"{variant_tables.CELL}{key}{variant_tables.CELL}"
	if text.count(cell) != 1:
		raise ValueError(f"{key} is in {text.count(cell)} records, want one")
	at = text.index(cell)
	start = text.rfind(RECORD_END, 0, at) + len(RECORD_END) if RECORD_END in text[:at] else 0
	end = text.find(RECORD_END, at)
	end = len(text) if end < 0 else end
	cells = text[start:end].split(variant_tables.CELL)
	standing = [cells[column] for column in columns]
	if standing == [changed for _, changed in columns.values()]:
		return raw
	if standing != [shipped for shipped, _ in columns.values()]:
		raise ValueError(f"{key} does not read as shipped")
	for column, (_, changed) in columns.items():
		cells[column] = changed
	return variant_tables.UTF16_MARK + (text[:start] + variant_tables.CELL.join(cells) + text[end:]).encode(UTF16)


# ================
# add_event_speed_scroll
#
# The variant layer's entry point (variant_later_layers.py). It reads no
# later client and has no switch: the scroll's own event tables decide
# whether anyone is given one.
# ================
def add_event_speed_scroll(native, out):
	with later_world_import.open_variant("event speed scroll", native, out) as variant:
		for table, key, columns in CHANGES:
			path = variant_tables.text_path(table)
			variant.write(path, changed_record(variant.read(path), key, columns))
	return {"enabled": True, "skill": SCROLL_SKILL, "percent": SCROLL_PERCENT}
