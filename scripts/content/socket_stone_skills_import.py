"""
===========================================================================

socket_stone_skills_import.py - the socket stones' granted skills (v1.696, #3911).

Port-only, not native. The granted-skill half of the socket alchemy
item slice: it stages the passive skill rows the 54 socket stones'
params name (socket_stone_items_import.py), behind the same switch,
SRO_SOCKET_ALCHEMY, in this import's own skill shard. The server slice
grants them; until then nothing reads them.

The later client authors 248 socket skills
(SKILL_ITEM_ETC_SOCKET_STONE_<kind>_<grade>_0N, skilldata ids
31202..36167, read from the pinned v1.696 Media.pk2 on 2026-12-04),
but only 178 are granted by a stone the later client ships; the rest
(grades H-J, the EXP/KD/KDD/MPHEAL kinds) have no stone and stay out.
Every granted skill exists in the later skilldata - a stone granting
one it lacks refuses. The skills are flat passives: one group per kind
(19 kinds), the tier as the row's level, no chain-next and no
prerequisite on any row; a pinned client that changes that shape
refuses rather than staging a ladder the grant model cannot hold.

Staged rows are their later rows verbatim but two cells: the identity,
which published_ids allocates in the skill space above every skill row
of the tree and the marker keeps, and the group, which is allocated
fresh per kind above every group of the tree (the later client's group
numbers are its own; cap110_skills gives a genuinely new group a
collision-free id the same way) and the marker keeps per kind. The
icons the rows name are the stones' own .ddj files, staged by the item
import under the same switch, so this import copies no assets.

Names: a skill's tooltip keys sit at the cells cap110_skill_import
reads for an imported skill (name 62, descriptions 64 and 65). The
name key is the stone's own SN_ITEM_ETC_SOCKET_STONE_* key, which the
item import merges; this import merges the description keys beside it.
A name no later text table carries refuses, the shared pass's rule;
a missing description is reported, never invented.

===========================================================================
"""
import json
import mmap
from contextlib import ExitStack
from pathlib import Path

from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skills as skills
from vsro import import_vsro_alexandria as tables
from content import alexandria_npcs as text_tables
from content.alexandria_map_tables import native_text_row
from content import later_items_import
from content import later_tables
from content import later_world_import
from content import socket_stone_items_import
from content import variant_tables
from avatars import mall_avatar_import as avatars
from core import build_env
from core import game_tree
from core import pin_file
from core import published_ids
from core import skilldata_enc as skill_tables
from core import sro_pk2
from core.atomic_write import write_atomically
from core.sro_paths import trees_overlap

# The switch the socket alchemy slices read (socket_stone_items_import.py
# owns the item half; both layers stage or neither does).
FLAG = "SRO_SOCKET_ALCHEMY"
MARKER = ".opensro-socket-stone-skills.json"
# The socket band's skill shard, beside the item shard of the same band:
# no other importer writes this file.
SKILL_SHARD = "skilldata_370000.txt"
SKILL_MANIFEST = "skilldata.txt"
NAME_TABLE = "textdataname.txt"
# The codename prefix every granted skill carries; the stones' params
# name them, the later skilldata defines them.
SKILL_PREFIX = "SKILL_ITEM_ETC_SOCKET_STONE_"
# The cells of a skill row its tooltip keys sit at: the name, then the
# two description keys (cap110_skill_import reads the same three).
NAME_CELL = 62
DESCRIPTION_CELLS = (64, 65)
# A key cell holding one of these names no text.
ABSENT_KEYS = ("", "xxx")

LIMITS = (
	"The socket stones' granted skills (#3911): passive rows nothing grants yet; the server "
	"socket rules grant them from the stones' params when they land. No skill book, cast or "
	"effect set reads them in this slice.",
	"The skills' name and tooltip keys (SN_ITEM_ETC_SOCKET_STONE_*) resolve in no later Media "
	"text table, so an on-build against a tree lacking them stops at the name refusal rather "
	"than staging a nameless skill; the names' source is the items slice's open question.",
)


# ================
# kind_of
#
# The kind a granted skill belongs to: SKILL_..._STONE_<kind>_<grade>_0N
# less its prefix, grade and tier. One kind takes one staged group.
# ================
def kind_of(code):
	return code[len(SKILL_PREFIX):].rsplit("_", 2)[0]


# ================
# stone_grants
#
# The skill codenames one stone row's params grant: the SKILL_ labels
# among its (value, label) param pairs.
# ================
def stone_grants(row):
	return [row[column + 1] for column in range(items.PARAM_FIRST, len(row) - 1, 2)
		if row[column + 1].startswith(SKILL_PREFIX)]


# ================
# granted_skills
#
# skill codename -> the stone that grants it, from the later item rows:
# each of the family's stones (the item import's list) contributes the
# SKILL_ params it carries. A stone the later client lacks refuses.
# ================
def granted_skills(item_rows):
	by_code = {row[items.CODENAME]: row for row in item_rows
		if len(row) > items.CODENAME and row[items.SERVICE] == "1"}
	grants = {}
	for code, _kind in socket_stone_items_import.STONES:
		row = by_code.get(code)
		if row is None:
			raise ValueError(f"the later client has no socket stone row {code}")
		for label in stone_grants(row):
			grants.setdefault(label, code)
	if not grants:
		raise ValueError("the socket stones grant no skills")
	return grants


# ================
# select_skills
#
# The granted skills' later rows, in later-id order. A granted skill
# the later skilldata lacks refuses: the stone would grant a skill the
# tree cannot define. The flat-passive shape the grant model holds (no
# chain, no prerequisite) is pinned; anything else refuses.
# ================
def select_skills(later_rows, grants):
	by_code = {}
	for row in later_rows:
		if len(row) > skills.CODENAME and row[skills.SERVICE] == "1":
			by_code.setdefault(row[skills.CODENAME], row)
	selected = []
	for code in sorted(grants, key=lambda code: int(by_code[code][skills.IDENTITY]) if code in by_code else 0):
		row = by_code.get(code)
		if row is None:
			raise ValueError(f"socket stone {grants[code]} grants {code}, which the later client has no skill row for")
		if len(row) != skills.SKILL_COLUMNS:
			raise ValueError(f"socket skill row {code} must have {skills.SKILL_COLUMNS} columns")
		if row[skills.CHAIN_NEXT] not in ("0", "") or any(row[c] not in ("0", "") for c in skills.PREREQ_IDS):
			raise ValueError(f"socket skill row {code} is chained or gated; the grant model holds flat passives only")
		selected.append(row)
	return selected


# ================
# allocate_groups
#
# One fresh group id per kind, above every group the tree's skill rows
# hold; the marker's groups stand where free. A marker group the tree
# now gives another family refuses: renumbering silently would merge
# two families' rows under one group.
# ================
def allocate_groups(kinds, occupied, prior):
	retained = {kind: int(group) for kind, group in prior.items() if kind in kinds}
	if len(set(retained.values())) != len(retained) or set(retained.values()) & occupied:
		raise ValueError("socket skill groups collide with the tree's skill groups")
	used = set(occupied) | set(retained.values())
	fresh = max(used, default=0) + 1
	groups = {}
	for kind in kinds:
		if kind in retained:
			groups[kind] = retained[kind]
			continue
		groups[kind] = fresh
		fresh += 1
	return groups


# ================
# merge_skill_texts
#
# The variant's name table with the staged skills' name and description
# texts the table lacks, in the later client's English. A name key no
# later text carries refuses (the rule the item import lives under);
# missing descriptions are reported, never invented. Returns the table
# bytes, the symbols added and the descriptions missing.
# ================
def merge_skill_texts(base_raw, later_rows, staged):
	known = {row[1] for row in tables.table_rows(base_raw) if len(row) > 1}
	names = {row[NAME_CELL] for row in staged if row[NAME_CELL] not in ABSENT_KEYS}
	descriptions = {row[c] for row in staged for c in DESCRIPTION_CELLS if row[c] not in ABSENT_KEYS}
	needed = names | descriptions
	translations = {}
	for row in later_rows:
		if len(row) < 2 or row[1] not in needed:
			continue
		if len(row) < 10:
			raise ValueError(f"short translation row: {row[1]}")
		converted = native_text_row(row)
		if row[1] in translations and translations[row[1]] != converted:
			raise ValueError(f"conflicting translation: {row[1]}")
		translations[row[1]] = converted
	missing_names = names - known - translations.keys()
	if missing_names:
		raise ValueError(f"missing socket skill names: {sorted(missing_names)}")
	added = sorted(translations.keys() - known)
	merged = text_tables.append_rows(base_raw, [translations[key] for key in added])
	return merged, added, sorted(descriptions - known - translations.keys())


# ================
# staged_row
#
# A later skill row under its staged identity and its kind's group;
# every other cell is the later author's.
# ================
def staged_row(row, identity, group):
	converted = list(row)
	converted[skills.IDENTITY] = str(identity)
	converted[skills.GROUP] = str(group)
	return converted


# ================
# remove_import
#
# The off path: the texts this import merged, its shard and manifest
# line, and the marker.
# ================
def remove_import(variant, prior, marker):
	variant_tables.strip_texts(variant, NAME_TABLE, set(prior.get("texts", [])))
	variant_tables.remove_shard(variant, SKILL_MANIFEST, SKILL_SHARD)
	marker.unlink(missing_ok=True)


# ================
# add_socket_stone_skills
#
# The skill pass the variant builder runs after the stones: stage the
# granted skills in their shard under marker-kept identities and
# groups, or (switch off) reap a previous import. Port-only, not
# native.
# ================
def add_socket_stone_skills(native, output, v1696_root=None):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("socket stone skill output must be separate from native extraction")
	marker = output / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not build_env.switch(FLAG):
			remove_import(variant, prior, marker)
			return {"enabled": False}
		return stage_skills(variant, v1696_root, marker, prior)


# ================
# stage_skills
#
# The on path; see add_socket_stone_skills.
# ================
def stage_skills(variant, v1696_root, marker, prior):
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	# A rebuild starts from the name table without this import's texts.
	variant_tables.strip_texts(variant, NAME_TABLE, set(prior.get("texts", [])))
	with ExitStack() as stack:
		handle = stack.enter_context(open(root / "Media.pk2", "rb"))
		media = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
		index = {sro_pk2.fold_ascii(entry.path): entry for entry in sro_pk2.read_directory(media)}
		identity = tables.sha256_of(media)
		read_later = later_tables.Archive.media(media, index)
		grants = granted_skills(shared.read_item_tables(read_later))
		rows = select_skills(skill_tables.client_skill_rows(read_later), grants)
		standing = later_tables.Archive.game(variant).rows(SKILL_MANIFEST, excluding=(SKILL_SHARD,))
		occupied_ids = {int(row[skills.IDENTITY]) for row in standing if len(row) > skills.IDENTITY}
		occupied_groups = {int(row[skills.GROUP]) for row in standing if len(row) > skills.GROUP}
		codes = [row[skills.CODENAME] for row in rows]
		allocated = published_ids.allocate(published_ids.SKILLS, occupied_ids, codes, prior.get("skills", {}))
		groups = allocate_groups(dict.fromkeys(kind_of(code) for code in codes), occupied_groups, prior.get("groups", {}))
		staged = [staged_row(row, allocated[row[skills.CODENAME]], groups[kind_of(row[skills.CODENAME])]) for row in rows]
		later_texts = [row for name in later_items_import.LATER_TEXT_TABLES for row in avatars.later_text_rows(read_later, name)]
		merged_names, added_texts, missing_descriptions = merge_skill_texts(
			variant.read(variant_tables.text_path(NAME_TABLE)), later_texts, staged)
	staged.sort(key=lambda row: int(row[skills.IDENTITY]))
	variant.write(variant_tables.text_path(SKILL_SHARD), variant_tables.encode_rows(staged))
	variant.write(variant_tables.text_path(NAME_TABLE), merged_names)
	variant_tables.list_shard_last(variant, SKILL_MANIFEST, SKILL_SHARD)
	summary = {
		"enabled": True, "format": "opensro-socket-stone-skills-v1", "portOnly": True, "source": "v1696",
		"laterArchiveHashes": {"Media": identity},
		"skills": {row[skills.CODENAME]: int(row[skills.IDENTITY]) for row in staged},
		"groups": groups, "texts": added_texts, "missingDescriptions": missing_descriptions,
		"limits": list(LIMITS),
	}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
