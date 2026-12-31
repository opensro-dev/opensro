"""
===========================================================================

fortress_blessing_import.py - the fortress blessings' six skills (#4980)

PORT-ONLY, NOT NATIVE to v1.150: the later server's fortress manager sells
the holding guild and its union a timed buff. v1.150 has neither the
action nor the skills, and v1.696 dropped the skills again, so the pinned
VSRO client is their one source. Off unless SRO_FORTRESS_BLESS is on, the
switch the server reads too (game/world/fortress/blessing.go, which holds
the prices).

This import stages the six skill rows on later_world_import's stage_kinds
in a shard band of their own, their animation sets, and their names and
tooltip texts. It stages no character: the character shard exists only
because the engine writes the two together. The marker keeps the skills'
identities across rebuilds; off reaps exactly what the marker records and
reads no archive.

===========================================================================
"""
import json
import os
from pathlib import Path

from avatars.later_texts import later_text_rows
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from content import later_tables
from content import later_world_import
from content import variant_tables
from core import build_env
from core.atomic_write import write_atomically
from vsro import import_vsro_alexandria as tables

FLAG = "SRO_FORTRESS_BLESS"
MARKER = ".opensro-fortress-blessing.json"
CHARACTER_SHARD = "characterdata_410000.txt"
SKILL_SHARD = "skilldata_410000.txt"
NAME_TABLE = "textdataname.txt"
# The VSRO table that names equipment and skills.
LATER_NAME_TABLE = "textdata_equip&skill.txt"

SKILLS = (
	"SKILL_FORT_BUFF_PHYSICAL_DMG_UP_01",
	"SKILL_FORT_BUFF_MAGIC_DMG_UP_01",
	"SKILL_FORT_BUFF_DMG_ABS_01",
	"SKILL_FORT_BUFF_SPEEDUP_01",
	"SKILL_FORT_BUFF_EVATION_01",
	"SKILL_FORT_BUFF_HIT_01",
)

# skilldata's name and tooltip symbols: 62 is UI_SkillName, 64 and 65 the
# tooltip and its study text.
SKILL_TEXT_COLUMNS = (62, 64, 65)
NO_TEXT = "xxx"

# The data row gives 11, as the Korean, Chinese and Japanese names say. The
# English and six other names say 17, so they are corrected to what a player
# pays for.
SHIPPED_ABSORPTION = "17"
ACTUAL_ABSORPTION = "11"
ABSORPTION_SYMBOL = "SN_SKILL_FORT_BUFF_DMG_ABS_01"

SPEC = later_world_import.WorldImport(
	label="fortress blessing",
	flag=FLAG,
	root_env=build_env.VSRO_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=tables.PIN_FILE,
	pin_sentence="The blessings are built from the one pinned VSRO client; its archives are never committed.",
	region_label="fortress blessing",
	population_files=(),
)


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	"""True when SRO_FORTRESS_BLESS is on for this build."""
	return build_env.switch(FLAG, env)


# ================
# skill_symbols
#
# The text symbols the staged rows name.
# ================
def skill_symbols(rows):
	return sorted({row[column] for row in rows for column in SKILL_TEXT_COLUMNS} - {NO_TEXT, ""})


# ================
# corrected_text
# ================
def corrected_text(row):
	if ABSORPTION_SYMBOL not in row:
		return row
	return [cell.replace(SHIPPED_ABSORPTION, ACTUAL_ABSORPTION) for cell in row]


# ================
# stage_texts
#
# Adds the later client's text for each symbol the tree lacks; returns the
# added symbols. A symbol with no later text refuses by name: the talk row
# and the buff icon would otherwise show the raw symbol.
# ================
def stage_texts(variant, read, symbols):
	path = variant_tables.text_path(NAME_TABLE)
	base = variant.read(path)
	known = {row[1] for row in tables.table_rows(base) if len(row) > 1}
	later = [corrected_text(row) for row in later_text_rows(read, LATER_NAME_TABLE)]
	merged, _ = items.merge_texts(base, later, [], extra=symbols)
	named = {row[1] for row in tables.table_rows(merged) if len(row) > 1}
	missing = sorted(set(symbols) - named)
	if missing:
		raise ValueError(f"the VSRO client has no text for {', '.join(missing)}")
	variant.write(path, merged)
	return sorted(named - known)


# ================
# add_fortress_blessing
#
# The variant layer's entry point (variant_later_layers.py). On without the
# VSRO client refuses before anything is read.
# ================
def add_fortress_blessing(vsro_root, native, out, env=None):
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		return stage_fortress_blessing(vsro_root, variant, env)


# ================
# stage_fortress_blessing
# ================
def stage_fortress_blessing(vsro_root, variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	# A rebuild and the off path both start without this import's texts.
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	if not flag_enabled(env):
		later_world_import.reap_monsters(SPEC, variant, prior)
		return {"enabled": False}
	if not vsro_root:
		raise SystemExit(f"{FLAG} is on: pass the VSRO client folder or set {build_env.VSRO_ROOT_ENV}.")
	vsro_root = Path(vsro_root)
	tables.require_vsro_pin(vsro_root, ("Media",))
	_, handle, media = tables.open_archive(vsro_root, "Media")
	with handle, media:
		read = later_tables.Archive.media(media, tables.archive_index(media))
		staged = later_world_import.stage_kinds(SPEC.label, read, {}, variant, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda _code: False, extra_skills=SKILLS)
		rows = tables.table_rows(variant.read(variant_tables.text_path(SKILL_SHARD)))
		texts = stage_texts(variant, read, skill_symbols(rows))
	summary = {
		"enabled": True, "format": "opensro-fortress-blessing-v1", "source": "vsro",
		"characters": staged["characters"], "skills": staged["skills"],
		"animationBases": staged["animationBases"], "effectBases": staged["effectBases"],
		"characterInfo": staged["characterInfo"], "nameSymbols": staged["nameSymbols"], "texts": texts,
	}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# main
# ================
def main():
	import argparse
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", default=build_env.setting(build_env.VSRO_ROOT_ENV) or None)
	parser.add_argument("--native-root", required=True)
	parser.add_argument("--output", required=True)
	args = parser.parse_args()
	env = {**os.environ, FLAG: "on"}
	print(json.dumps(add_fortress_blessing(args.vsro_root, args.native_root, args.output, env), indent=2))
