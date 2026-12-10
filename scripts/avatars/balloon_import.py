"""
===========================================================================

balloon_import.py - the mall balloons' own half of the avatar import (#4668)

Port-only, not native. The balloon items ride the avatar import's
selection, mall listing and tab carrying (mall_avatar_import.py); what
is theirs alone lives here: the balloon item type and family resources,
and the buff skill each balloon links, imported into its own skill
shard. A balloon row authors no worn model: the client dresses the
family pair (res/item/etc/mall_balloon_l_<family>.bsr and _r_) by
codename, so the import writes the right-hand resource into the model
column and checks both halves exist.

Wave 1 "Earn, Don't Buy" (slice 12, decision 13; port-only, custom):
with the shard switch SRO_BALLOON_BUFF_OFF on, the server takes the
balloons' buff away, and the build rewrites their text to match
(cosmetic_texts): the name drops its buff in brackets ("Roc Balloon
(Damage Increase)" reads "Roc Balloon") and the tooltip says the balloon
is cosmetic instead of naming its buff, its 30 minutes and which buffs
it stacks with. Off (the default) keeps the later client's text.

===========================================================================
"""
import re

from cap110 import cap110_items as items
from cap110 import cap110_skills as skills
from content import alexandria_npcs as text_tables
from content import later_tables
from content import variant_tables
from core import build_env
from core import skilldata_enc as skill_tables
from core import sro_pk2
from vsro import import_vsro_alexandria as tables

BALLOON_PREFIX = "ITEM_MALL_BALLOON_"
BALLOON_TYPES = ["3", "3", "13"]
# A balloon's family is the codename token after the A/B grade token
# (ITEM_MALL_BALLOON_A_EDENP_DMG_UP); the worn resources name it lowered.
BALLOON_FAMILY_TOKEN = 4
BALLOON_MODEL = "item\\etc\\mall_balloon_r_{family}.bsr"
BALLOON_MODEL_LEFT = "item\\etc\\mall_balloon_l_{family}.bsr"
BALLOON_RESOURCE = "res/item/etc/mall_balloon_{side}_{family}.bsr"
BALLOON_TAB = "MALL_AVATAR_BALLOON"
BALLOON_LABEL = "UIIT_STT_SILKMALL_BALLOON"
BALLOON_SKILL_SHARD = "skilldata_100000.txt"
SKILL_INDEX = "skilldata.txt"
# A skill row's name and description text keys (the cap-110 skill import
# reads the same three cells of the native skill layout).
SKILL_NAME_KEY = 62
SKILL_DESCRIPTION_KEYS = (64, 65)
# The shard switch that makes the balloons cosmetic (the server's
# action/ballooneffect.go), and the text it rewrites: the balloon rows'
# name symbols, the tooltip key suffix, the name's bracketed buff, the
# tooltip's shape clause it keeps, and the cosmetic tooltip.
BUFF_OFF_FLAG = "SRO_BALLOON_BUFF_OFF"
BALLOON_TEXT_PREFIX = "SN_" + BALLOON_PREFIX
TOOLTIP_SUFFIX = "_TT_DESC"
NAME_BUFF = re.compile(r" \([^()]*\)$")
TOOLTIP_SHAPE = re.compile(r"This balloon, shaped like [^,.<]+")
COSMETIC_TOOLTIP = "<sml2>{shape}, floats beside you while worn. It is cosmetic and grants no buff.</sml2>"
# A text row's key and first text cell (the VSRO textdata layout).
TEXT_KEY = 1
TEXT_FIRST = 2
TEXT_ENGLISH = text_tables.TEXT_ENGLISH_COLUMN
TEXT_CELL_SEPARATOR = "\t"
TEXT_RECORD_END = "\r\n"
UTF16_LE_MARK = b"\xff\xfe"


# ================
# is_balloon
#
# A service-enabled row of the balloon item type with the mall codename.
# ================
def is_balloon(row):
	return (
		row[items.SERVICE] == later_tables.SERVICE_ON
		and row[items.TYPE_FIRST:items.TYPE_THIRD + 1] == BALLOON_TYPES
		and row[items.CODENAME].startswith(BALLOON_PREFIX)
	)


# ================
# balloon_family
#
# The monster family a balloon dresses, from its codename.
# ================
def balloon_family(code):
	return code.split("_")[BALLOON_FAMILY_TOKEN].lower()


# ================
# balloon_missing
#
# The worn-model half of a balloon's resource check: both halves of the
# family pair must stand in the later client's Data archive, as the
# avatar import's resource_check asks of a model's presence.
# ================
def balloon_missing(row, has):
	family = balloon_family(row[items.CODENAME])
	for side in ("l", "r"):
		if not has("Data", BALLOON_RESOURCE.format(side=side, family=family)):
			return ["model"]
	return []


# ================
# balloon_left_rows
#
# Copies of the balloon rows naming the left-hand resource, so the asset
# closure lays both halves of the pair the client dresses.
# ================
def balloon_left_rows(balloons):
	left = []
	for row in balloons:
		copy = list(row)
		copy[items.MODEL] = BALLOON_MODEL_LEFT.format(family=balloon_family(row[items.CODENAME]))
		left.append(copy)
	return left


# ================
# variant_skill_identities
#
# The skill identities already standing in the variant beyond the native
# tables (a laid import shard, the cap-110 skills when they ran first).
# ================
def variant_skill_identities(variant):
	index_path = variant_tables.text_path(SKILL_INDEX)
	found = set()
	for name in tables.decode_table(variant.read(index_path)).split():
		if name == BALLOON_SKILL_SHARD:
			continue
		shard_path = variant_tables.text_path(name)
		if variant.laid_file(shard_path) is None:
			continue
		found |= {int(row[skills.IDENTITY]) for row in tables.table_rows(variant.read(shard_path)) if len(row) > skills.IDENTITY}
	return found


# ================
# list_balloon_skill_shard
#
# Names the balloon skill shard in the variant's skill index, once.
# ================
def list_balloon_skill_shard(variant):
	index_path = variant_tables.text_path(SKILL_INDEX)
	base = tables.decode_table(variant.read(index_path)).rstrip("\r\n")
	if BALLOON_SKILL_SHARD in sro_pk2.fold_ascii(base):
		return
	variant.write(index_path, variant_tables.UTF16_MARK + (base + "\r\n" + BALLOON_SKILL_SHARD + "\r\n").encode("utf-16-le"))


# ================
# import_balloon_skills
#
# The buff skill each chosen balloon links, in its own shard: identities
# retained from the marker, else the later client's when free, else fresh
# above every standing skill (make_fresh hands them out). A balloon whose
# skill or skill name text is absent stops the build rather than
# importing half a balloon. Returns the summary and the skill text rows
# the item merge did not already lay.
# ================
def import_balloon_skills(variant, read_later, balloons, later_texts, merged_text, previous, make_fresh):
	codes = sorted({row[items.PARAM_DESCRIPTION] for row in balloons} - {"", items.UNUSED})
	if not codes:
		remove_balloon_skills(variant)
		return {"added": 0, "idMap": {}}, []
	later = {row[skills.CODENAME]: row for row in skill_tables.client_skill_rows(read_later) if len(row) > skills.CODENAME}
	native = skill_tables.client_skill_rows(later_tables.Archive.game(variant.native))
	taken = {int(row[skills.IDENTITY]) for row in native if len(row) > skills.IDENTITY} | variant_skill_identities(variant)
	retained = {
		code: int(entry["target"]) if isinstance(entry, dict) else int(entry)
		for code, entry in (previous or {}).get("idMap", {}).items()
	}
	targets = {}
	for code in codes:
		if retained.get(code) is not None and retained[code] not in taken:
			targets[code] = retained[code]
			taken.add(retained[code])
	for code in codes:
		if code not in later:
			raise ValueError(f"balloon skill absent from the later client: {code}")
		source_id = int(later[code][skills.IDENTITY])
		if code not in targets and source_id not in taken:
			targets[code] = source_id
			taken.add(source_id)
	fresh = None
	for code in codes:
		if code not in targets:
			fresh = make_fresh(fresh, taken)
			targets[code] = fresh
			taken.add(fresh)
	added = []
	for code in codes:
		row = later[code]
		if len(row) < skills.SKILL_COLUMNS:
			raise ValueError(f"balloon skill row is short: {code}")
		converted = list(row)
		converted[skills.IDENTITY] = str(targets[code])
		added.append(converted)
	raw_shard = variant_tables.UTF16_MARK + text_tables.table_text(added).encode("utf-16-le")
	variant.write(variant_tables.text_path(BALLOON_SKILL_SHARD), raw_shard)
	list_balloon_skill_shard(variant)
	wanted = {row[SKILL_NAME_KEY] for row in added} | {row[key] for row in added for key in SKILL_DESCRIPTION_KEYS}
	wanted -= {"", items.UNUSED}
	present = {row[1] for row in tables.table_rows(merged_text) if len(row) > 1}
	by_key = {row[1]: row for row in later_texts if len(row) > 1}
	missing_names = sorted({row[SKILL_NAME_KEY] for row in added} - present - set(by_key))
	if missing_names:
		raise ValueError(f"balloon skill name texts absent: {missing_names}")
	text_rows = [by_key[key] for key in sorted(wanted - present) if key in by_key]
	summary = {
		"added": len(added), "shard": BALLOON_SKILL_SHARD, "shardSha256": sro_pk2.digest(raw_shard),
		"idMap": {code: {"source": int(later[code][skills.IDENTITY]), "target": targets[code]} for code in codes},
	}
	return summary, text_rows


# ================
# remove_balloon_skills
#
# The off path's half of the balloon skills: shard and index line go.
# ================
def remove_balloon_skills(variant):
	variant_tables.remove_shard(variant, SKILL_INDEX, BALLOON_SKILL_SHARD)


# ================
# cosmetic_text
#
# One balloon text cell as the cosmetic balloon reads: a name without its
# bracketed buff, a tooltip with only the shape clause. A tooltip that
# names no shape keeps its text: there is nothing to say in its place.
# ================
def cosmetic_text(key, english):
	if not key.endswith(TOOLTIP_SUFFIX):
		return NAME_BUFF.sub("", english)
	shape = TOOLTIP_SHAPE.search(english)
	if shape is None:
		return english
	return COSMETIC_TOOLTIP.format(shape=shape.group(0))


# ================
# cosmetic_record
#
# One text record with every cell that held the English text rewritten
# (a later row copies its English into absent translations); records of
# other keys pass through unchanged.
# ================
def cosmetic_record(record):
	cells = record.split(TEXT_CELL_SEPARATOR)
	if len(cells) <= TEXT_ENGLISH or not cells[TEXT_KEY].startswith(BALLOON_TEXT_PREFIX):
		return record
	english = cells[TEXT_ENGLISH]
	cosmetic = cosmetic_text(cells[TEXT_KEY], english)
	cells[TEXT_FIRST:] = [cosmetic if cell == english else cell for cell in cells[TEXT_FIRST:]]
	return TEXT_CELL_SEPARATOR.join(cells)


# ================
# cosmetic_texts
#
# The merged name table with the balloon rows rewritten while
# SRO_BALLOON_BUFF_OFF is on; off returns the table's bytes untouched.
# ================
def cosmetic_texts(raw, env=None):
	if not build_env.switch(BUFF_OFF_FLAG, env):
		return raw
	rewritten = [cosmetic_record(record) for record in tables.records(tables.decode_table(raw))]
	return UTF16_LE_MARK + (TEXT_RECORD_END.join(rewritten) + TEXT_RECORD_END).encode("utf-16-le")
