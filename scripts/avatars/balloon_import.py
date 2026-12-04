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

===========================================================================
"""
from cap110 import cap110_items as items
from cap110 import cap110_skills as skills
from content import alexandria_npcs as text_tables
from content import later_tables
from content import variant_tables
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
