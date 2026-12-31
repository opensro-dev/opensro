"""
===========================================================================

fellow_loadout.py - project later equipment and skill items onto v1.150

Preserve the authored role and level columns, skills and gear parameters.

===========================================================================
"""
from cap110 import cap110_items as items
from content import pet_rows

FLAG = "SRO_FELLOW_LOADOUT"
GEAR = ("3", "1", "15")
BOOK = ("3", "3", "15", "31")
ROLE_SKILLS = ("P2SKILL_ASS_", "P2SKILL_PRO_", "P2SKILL_ENC_", "P2SKILL_SOCKET_", "P2SKILL_SPECIAL_")
TYPE = slice(items.TYPE_FIRST, items.TYPE_FOURTH + 1)


def loadout_items(rows):
	"""Stage regular and later Mall gear, and role skill items."""
	for row in rows:
		if len(row) <= items.SUMMONED_CHARACTER or row[items.SERVICE] != "1":
			continue
		code = row[items.CODENAME]
		if pet_rows.is_premium_scroll(code):
			continue
		kind = tuple(row[TYPE])
		if kind[:2] == ("3", "5") and kind[2] in ("1", "2", "3", "4", "5", "6", "7") and kind[3] == "0" and "_PET2_EQUIP_" in code:
			out = list(row)
			out[TYPE] = [*GEAR, kind[2]]
			yield out
		elif kind == ("3", "3", "16", "1") and row[items.SUMMONED_CHARACTER].startswith(ROLE_SKILLS[:3]):
			out = list(row)
			out[TYPE] = list(BOOK)
			yield out


def copy_starter_gear(out, source):
	"""Put the five starter names beyond the native growth scroll's params."""
	for slot in range(5):
		out[145 + 2 * slot] = source[121 + 2 * slot]
