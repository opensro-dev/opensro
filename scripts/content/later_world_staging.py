"""
===========================================================================

later_world_staging.py - the later-world imports' monster staging.

stage_kinds and its helpers, split from later_world_import (the
shared engine) on their own responsibility: turning converted later
kinds into a character shard of their own - identities allocated
beside every other shard, their skills merged and renumbered, their
names and effects staged. The region merge, the population admission
and the reap stay with the engine; every importer stages kinds
through here (the engine re-exports the names).

===========================================================================
"""
from content import alexandria_npcs as characters
from content.alexandria_map_tables import later_text_row
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from content import later_tables
from core import published_ids
from core import shard_switch
from core import skilldata_enc as skill_tables

# The indexes and the name table a staging writes to.
CHARACTER_INDEX = "characterdata.txt"
SKILL_INDEX = "skilldata.txt"
NAME_TABLE = "textdataname.txt"
from content import variant_tables


# ================
# later_object_text
#
# The later client's name table as one text: v1.696's shard index
# followed, a VSRO flat table read as itself (the shard owner,
# later_tables.Archive.text).
# ================
def later_object_text(read):
	return read.text("textdata_object.txt")



# ================
# fill_layer_english
#
# Give a staged name row the English its layer authors (english maps
# symbol to text) where the later client left the English cell a
# placeholder; a shipped translation stays. The row is the layer's, so
# its text is too, and the layer's off path reaps both: an entry in the
# retail completion catalog (englishCompletions/) would outlive the
# layer and fail every build without it (#4466).
# ================
def fill_layer_english(texts, english):
	for row in texts:
		if row[1] in english and characters.is_placeholder_text(row[characters.TEXT_ENGLISH_COLUMN]):
			row[characters.TEXT_ENGLISH_COLUMN] = english[row[1]]


# ================
# allocation_codes
#
# The order characters allocate in: the codes in first, in that order,
# then the rest as given. A caller's priority list keeps the ids an
# earlier family had before a second family joined its import, on a
# clean tree and on a rebuild alike.
# ================
def allocation_codes(codes, first=()):
	codes = list(codes)
	present = set(codes)
	lead = list(dict.fromkeys(code for code in first if code in present))
	return lead + [code for code in codes if code not in set(lead)]


# ================
# stage_kinds
#
# Stage converted later kinds into the variant: allocate their
# identities beside every other shard, merge the skills they name into
# the import's skill shard, write the character and skill shards and
# the skill manifest, add their names, and merge their skill effects
# and characterinfo rows. A staged skill's summon references close the
# same way its chain links do: the summoned kind is staged with the
# summoner (or renumbered onto the standing kind it names), so no
# staged summon is left naming a later-client identity. refs maps
# codename to its converted row and
# is renumbered in place; info_owned picks the characterinfo rows the
# import claims beyond the kinds it stages (every staged kind's row is
# admitted, claimed or not, #5136); allocation_order names codes that allocate before the
# rest (allocation_codes); extra_skills names skills to stage that no
# kind's skill columns reach, and authored_skills are whole skill rows the
# import writes itself (port-only content no client carries), staged the
# same way under identities above the later client's. unnamed names kinds
# the later client authors with a name symbol it gives no text row (Muhan's
# change forms, all SN_MOB_MUHAN_SOLO_A_75 in v1.696): they are staged
# without one, as the client ships them; every other name without a row refuses, by
# symbol. english maps a name symbol to the English the layer authors
# for it (fill_layer_english). A kind the tree already holds (native,
# or an earlier layer's) refuses by name: one codename stands in one
# row, so an import places such a kind on its own row instead of
# staging it (hunting2). read is the later client's later_tables.Archive:
# the client's skills are read the way the client reads them
# (skilldata_enc.client_skill_rows), its encrypted set when it ships
# one, else the plain manifest. extra_effect_bases names animation sets
# a staged kind plays as an ambient effect, which its skill columns never
# reach (the summon flowers' EFFECT_AM_STRUCTURE_ rows). Returns the
# summary keys every later-world marker records, so the reap finds
# exactly what this build owned.
# ================
def stage_kinds(label, read, refs, variant, prior, character_shard, skill_shard, info_owned, extra_skills=(),
		unnamed=frozenset(), english=None, allocation_order=(), extra_effect_bases=(), authored_skills=()):
	native_chars = cap110.tree_characters(variant, character_shard)
	standing = sorted(set(refs) & {r[2] for r in native_chars if len(r) > 2})
	if standing:
		raise ValueError(f"{label} kinds {standing}: each already stands in the character tables")
	occupied = published_ids.occupied_objects(variant, (character_shard,))
	native_skills = cap110.tree_skills(variant, skill_shard)
	client_skills = [r for r in skill_tables.client_skill_rows(read) if len(r) > 3 and r[1].isdigit()]
	# Skills no staged kind names in its skill columns (a Muhan change
	# form's BUFF01, cast by its NPC) are staged by codename.
	extra = {r[3]: int(r[1]) for r in client_skills if r[3] in set(extra_skills)}
	if set(extra_skills) - set(extra):
		raise ValueError(f"{label} skills absent from the later client: {sorted(set(extra_skills) - set(extra))}")
	authored = []
	if authored_skills:
		later_skill_codes = {r[3] for r in client_skills}
		clashing = sorted(r[3] for r in authored_skills if r[3] in later_skill_codes)
		if clashing:
			raise ValueError(f"{label} authored skills the later client already has: {clashing}")
		top = max(int(r[1]) for r in client_skills)
		authored = [[row[0], str(top + i + 1), *row[2:]] for i, row in enumerate(authored_skills)]
		client_skills = client_skills + authored
	# A staged skill's summon references name later-client characters.
	# Grow refs until every summon a staged skill carries resolves: a
	# kind the tree already holds is renumbered to its tree identity
	# below, any other is staged with the kinds that summoned it, with
	# its own skills (and their summons) joining the same closure. A
	# reference no later character carries refuses: joined by codename,
	# never by the later client's identity.
	#
	# The server appends characters of its own to the tree's (the
	# Qin-Shi tomb's overlay, shard_switch.server_characters): a summoned
	# kind among them stands on the server's row and is renumbered onto
	# it, as hunting2 places such a kind. Staged here instead, the ten
	# tomb snakes the Rigid Black Snake summons stood twice, and the
	# roster bake and the server's tomb family both refused the tree
	# (#5153).
	later_chars = later_tables.characters(read)
	later_char_codes = {int(r[1]): code for code, r in later_chars.items() if len(r) > 1 and r[1].isdigit()}
	standing_chars = native_chars + shard_switch.server_characters()
	native_char_ids = {r[2]: int(r[1]) for r in standing_chars if len(r) > 2 and r[1].isdigit()}
	native_skill_codes = {r[3] for r in native_skills if r[0] == "1"}
	while True:
		needed = {int(s) for r in refs.values() for s in r[89:99] if int(s)}
		needed |= set(extra.values()) | {int(row[1]) for row in authored}
		selected = cap110.skill_closure(client_skills, needed, native_skill_codes)
		grown = False
		for row in selected.values():
			if row[3] in native_skill_codes:
				continue
			for cell in cap110.skill_summon_ref_cells(row):
				summoned = int(row[cell])
				if not summoned:
					continue
				code = later_char_codes.get(summoned)
				if code is None:
					raise ValueError(f"{label} skill {row[3]} summons character {summoned}, "
						"which the later client does not carry")
				if code in refs or code in native_char_ids:
					continue
				refs[code] = characters.convert_character(later_chars[code])
				grown = True
		if not grown:
			break
	allocated = cap110.allocate_characters(occupied,
		allocation_codes(sorted(refs), allocation_order), prior.get("characters", {}))
	for code, row in refs.items():
		row[1] = str(allocated[code])
	added, skill_map = cap110.merge_skills(native_skills, client_skills, needed, prior.get("skills", {}))
	# merge_skills copies the summon references raw; renumber them like
	# every other identity it rewrites, onto the staged or standing
	# kind each names.
	tree_char_ids = {**native_char_ids, **allocated}
	for row in added:
		for cell in cap110.skill_summon_ref_cells(row):
			summoned = int(row[cell])
			if not summoned:
				continue
			code = later_char_codes.get(summoned)
			if code is None or code not in tree_char_ids:
				raise ValueError(f"{label} skill {row[3]} summons character {summoned}, "
					"which no staged or standing kind carries")
			row[cell] = str(tree_char_ids[code])
	for row in refs.values():
		row[89:99] = [str(skill_map[int(s)]) if int(s) else "0" for s in row[89:99]]
	# Sorted by identity: the codename set has no stable order, and a
	# rebuild should write the same bytes.
	variant.write(variant_tables.text_path(character_shard), cap110.encode_rows(sorted(refs.values(), key=lambda row: int(row[1]))))
	variant.write(variant_tables.text_path(skill_shard), cap110.encode_rows(added))
	variant_tables.list_shard(variant, CHARACTER_INDEX, character_shard)
	variant_tables.list_shard(variant, SKILL_INDEX, skill_shard)
	base_text = variant.read(variant_tables.text_path(NAME_TABLE))
	known = {r[1] for r in characters.translation_rows(base_text) if len(r) > 1}
	wanted = {r[5] for r in refs.values()} - known
	object_raw = b"\xff\xfe" + later_object_text(read).encode("utf-16-le")
	texts = [[r[0], r[1], r[2], "", "", r[5], r[4], r[7], r[8], r[9], ""] for r in
		(later_text_row(row) for row in characters.translation_rows(object_raw)) if len(r) >= 10 and r[1] in wanted]
	fill_layer_english(texts, english or {})
	required = {r[5] for code, r in refs.items() if code not in unnamed} - known
	missing = required - {r[1] for r in texts}
	if missing:
		raise ValueError(f"missing {label} monster names: {sorted(missing)}")
	# Name rows a previous build owned leave with the species that
	# named them: the marker's list is the previous build's owned set.
	stale_names = set(prior.get("nameSymbols", [])) - {r[5] for r in refs.values()}
	if stale_names:
		base_text = cap110.encode_rows(cap110.drop_symboled_rows(characters.translation_rows(base_text), stale_names))
	variant.write(variant_tables.text_path(NAME_TABLE), characters.append_rows(base_text, texts))
	# Same rule for the characterinfo rows: a species no longer
	# referenced loses its row, one still referenced keeps it.
	presentation = effects.stage_later_effects(effects.LaterEffects(variant, effects.later_skill_effect_text(read),
		{r[3] for r in added} | set(extra_effect_bases), info_owned, refs, prior))
	return {
		"characters": {c: int(r[1]) for c, r in refs.items()}, "skills": {r[3]: int(r[1]) for r in added},
		**presentation,
		# Owned names follow characters.owned_name_symbols (#3762).
		"nameSymbols": characters.owned_name_symbols(texts, prior.get("nameSymbols", []),
			{r[5] for r in refs.values()}),
	}


#============================================================================
