"""
===========================================================================

later_npc_kinds.py - a map layer's named NPC kinds from the later client

Port-only, not native. A map-only later layer (the Styria Clash arena,
the Battle Arena maps) needs a few NPC kinds of its own: officers who
stand in town, objects that stand in its worlds. The v1.150 tables carry
none of them, and the client draws an object only from a characterdata
row it holds (it binds the spawn's RefObjID to the row and loads the
row's .bsr), so a server that only synthesized them by identity would
spawn objects no client can draw.

This module stages the named kinds into the layer's reserved character
shard through the later-world engine (later_world_import.stage_kinds):
identities allocated beside every other shard, names, skills and skill
effects merged, and the kinds' npcchat rows added. A kind whose codename
the tree already holds (the VSRO import's NPC_BATTLE_ARENA_MANAGER, or
an earlier layer's row) is not staged again: one codename stands in one
row, and the server resolves every arena identity by codename. The
models ride the layer's Data pass, which copies every v1.696 Data file
the native tree lacks.

A layer may also name skills no kind's skill columns reach (the Battle
Arena's flag carrier buff, cast by the arena's rule): they stage by
codename into the layer's skill shard (stage_kinds' extra_skills). The
engine stages a skill's presentation under its codename; a named skill
whose rows the later client keys by its basic code instead (the
carrier buff's SKILL_BATTLE_ARENA_FLAG_GET) has its rows staged under
that base too (stage_named_skill_effects), through the same
cap110_skill_effects pass, so the engine's reap removes them.

The marker records what this build owned (characters, names, chat
codes, effect bases), so the layer's off reap removes exactly that.

===========================================================================
"""
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import later_world_import

# skilldata: codename, and the basic code a skill's presentation rows
# may be keyed by instead (the client joins col[5], else the exact
# codename; "xxx" names none).
SKILL_CODE_COLUMN = 3
SKILL_BASE_COLUMN = 5
NO_BASE = "xxx"


# ================
# standing_codenames
#
# Every codename the tree's character shards hold, the layer's own
# shard excepted (its rows are this build's to restage).
# ================
def standing_codenames(text_root, own_shard):
	return {row[2] for row in cap110.tree_characters(text_root, own_shard) if len(row) > 2}


# ================
# select_npc_kinds
#
# Which codenames to stage: every one the tree does not already hold
# (standing), converted from the later client's row; the standing ones
# are listed, not staged. A wanted codename the later client lacks
# refuses by name.
# ================
def select_npc_kinds(label, codenames, standing_codes, later):
	standing = sorted(set(codenames) & set(standing_codes))
	wanted = sorted(set(codenames) - set(standing))
	missing = [code for code in wanted if code not in later]
	if missing:
		raise ValueError(f"{label} NPC kinds absent from the v1.696 client: {missing}")
	return standing, {code: characters.convert_character(later[code]) for code in wanted}


# ================
# named_skill_bases
#
# The basic codes the named skills among skill_rows (the layer's skill
# shard) key their presentation by.
# ================
def named_skill_bases(skill_rows, extra_skills):
	named = set(extra_skills)
	return {row[SKILL_BASE_COLUMN] for row in skill_rows
		if len(row) > SKILL_BASE_COLUMN and row[SKILL_CODE_COLUMN] in named} - {"", NO_BASE}


# ================
# stage_named_skill_effects
#
# The presentation of bases, the named skills' basic codes: stage_kinds
# stages each skill's rows under its codename only, and the carrier
# buff's rows stand under its basic code. staged is stage_kinds' summary,
# read as the previous marker so the fields stay unions of both passes;
# refs keeps the kinds' characterinfo rows owned. Returns the merged
# presentation fields.
# ================
def stage_named_skill_effects(read, text_root, bases, refs, staged):
	if not bases:
		return {}
	presentation = effects.stage_later_effects(effects.LaterEffects(text_root, effects.later_skill_effect_text(read),
		bases, lambda code: False, refs, staged))
	unplayable = {**staged.get("unplayableSkills", {}), **presentation.get("unplayableSkills", {})}
	return {**presentation, **({"unplayableSkills": unplayable} if unplayable else {})}


# ================
# stage_npc_kinds
#
# Stage codenames from the pinned v1.696 Media archive into spec's
# character shard and return the marker keys the reap reads. A codename
# absent from the later client refuses by name; one the tree already
# holds is listed as standing and left on its row. extra_skills names
# skills to stage by codename (stage_kinds), with their presentation
# (stage_named_skill_effects); one the later client lacks refuses by
# name.
# ================
def stage_npc_kinds(spec, out, v1696_root, codenames, prior, extra_skills=()):
	text_root = Path(out) / later_world_import.TEXT_ROOT
	held = standing_codenames(text_root, spec.character_shard)
	with later_tables.Archive.open(v1696_root) as read:
		standing, refs = select_npc_kinds(spec.label, codenames, held, later_tables.characters(read))
		staged = later_world_import.stage_kinds(spec.label, read, refs, text_root, prior,
			spec.character_shard, spec.skill_shard, lambda code: code in refs, extra_skills=extra_skills)
		bases = named_skill_bases(tables.table_rows((text_root / spec.skill_shard).read_bytes()), extra_skills)
		presentation = stage_named_skill_effects(read, text_root, bases, refs, staged)
		chat = later_world_import.merge_layer_chat(read, text_root, set(refs), prior.get("chatCodes", []))
	return {**staged, **presentation, "standingKinds": standing, "chatCodes": chat}
