"""
===========================================================================

tomb_escort_cos_import.py - the Qin-Shi capture escorts' character kinds (#5734)

The Baekryoung chain's capture and escort steps raise three follower
kinds the v1.150 character table never carried: capturing a Sarin Yeom
(QNO_TQ_BAEKRYOUNG_4) turns it into its COS kind, and the tomb finale's
two escorts (steps 14 and 16) walk as theirs. A kind the table lacks
cannot be raised, so the capture has nothing to become: the rewards
stood staged (tomb_reward_items_import) while the followers did not.

The pinned VSRO client authors all three in characterdata_25000.txt:

	MOB_QT_TQ_SNAKEMAN_CLON_COS  the captured Sarin Yeom, band 6, level 98
	NPC_CH_QT_FLAMEMASTER_COS    the Flame Master's escort form, band 8, level 100
	NPC_CH_QT_MOONSHADOW_COS     Moonshadow's escort form, band 7, level 100

This import stages them on later_world_import's stage_kinds, like the
treasure guards (tomb_box_import): their character rows converted to
the v1.150 layout in a shard band of their own, the skills they name,
their names and their characterinfo rows. No placement: the quest lane
raises them beside their captor (action/questescort.go).

The staged rows all carry the one wire band the v1.150 companion
grammar has (WIRE_TID4, the captured-quest band the Sarin Yeom's kind
authors natively): a companion's band is read off its own character
row by both ends of the wire, and the later kinds' bands 7 and 8 are
classes that grammar never had, so their rows stage re-banded. The
kinds keep their codenames, levels and models; nothing collects any
of the three as summonables (enterworld's collectSummonable reaches
bands 3/4/5 and item-named rows only).

They ride characterdata_350001.txt / skilldata_350001.txt, the next
band in the tomb family after tomb_box_import's 350000 (one importer
per shard name; test_later_shard_bands pins the bands), behind the
tomb switch (SRO_QINSHI_TOMB, default on) the quests' own rows ride.
Identities allocate above every published row and the marker keeps
them across rebuilds. Off reaps exactly what the marker records
(reap_monsters) and reads no archive.

===========================================================================
"""
import json
import os
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import later_world_import
from core.atomic_write import write_atomically
from core import build_env
from core.shard_switch import QINSHI_TOMB_FLAG

FLAG = QINSHI_TOMB_FLAG
MARKER = ".opensro-tomb-escort-cos.json"
# The tomb family's next band after the treasure guards' 350000: one
# importer owns one shard file in a build, so a layer's off reap never
# unlinks another layer's rows (test_later_shard_bands.py).
CHARACTER_SHARD = "characterdata_350001.txt"
SKILL_SHARD = "skilldata_350001.txt"

# The fourth type cell (characterdata columns 9..12 are the four type
# ids; the word's top bits are the COS band, enterworld's
# characterTidWord), and the level column the conversion keeps.
TID4_COLUMN = 12

# The band every staged row carries: the v1.150 companion grammar's
# one captured-quest class (see the banner). The source pin below
# still reads the later client's own bands; only the staged cell is
# re-authored.
WIRE_TID4 = 6

# The admitted kinds and the (band, level) each must author in the
# pinned client. A row that moved means another client: refuse by
# name rather than stage a different escort.
KINDS = {
	"MOB_QT_TQ_SNAKEMAN_CLON_COS": (6, 98),
	"NPC_CH_QT_FLAMEMASTER_COS": (8, 100),
	"NPC_CH_QT_MOONSHADOW_COS": (7, 100),
}

# The engine's reap reads the shard and marker names from a spec; this
# import has no population of its own (the quest lane raises them).
SPEC = later_world_import.WorldImport(
	label="tomb escort COS",
	flag=FLAG,
	root_env=build_env.VSRO_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=tables.PIN_FILE,
	pin_sentence="The escort kinds are built from the one pinned VSRO client; its archives are never committed.",
	region_label="tomb escort COS",
	population_files=(),
)


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	"""True when SRO_QINSHI_TOMB is on (its registry default) for this build."""
	return build_env.switch(FLAG, env)


# ================
# select_kinds
#
# The admitted rows of the later characterdata, converted to the
# v1.150 layout. A kind absent from the client, or authoring another
# band or level, refuses by name; a kind the tree already carries
# refuses in later_world_import.stage_kinds.
# ================
def select_kinds(later):
	refs = {}
	for code, (band, level) in KINDS.items():
		row = later.get(code)
		if row is None:
			raise ValueError(f"the VSRO client has no escort kind {code}")
		if (int(row[TID4_COLUMN]), int(row[characters.LEVEL_COLUMN])) != (band, level):
			raise ValueError(f"escort kind {code} authors band {row[TID4_COLUMN]} level {row[characters.LEVEL_COLUMN]}, want {band} {level}")
		converted = characters.convert_character(row)
		converted[TID4_COLUMN] = str(WIRE_TID4)
		refs[code] = converted
	return refs


# ================
# add_tomb_escort_cos
#
# The variant layer's entry point (variant_later_layers.py). Off, a
# previous import is reaped from its marker and no archive is read.
# On, the three kinds stage from the pinned VSRO client's Media; on
# without that client refuses before anything is read, since a build
# that silently lacks them leaves the captures nothing to raise.
# vsro_root is the client the variant build names, as roc and the
# fortresses take it (variant_later_layers.layer_arguments): r205's
# release build names it by argument and strips every SRO_ shell
# variable, so a root read from the environment was never there.
# ================
def add_tomb_escort_cos(vsro_root, native, out, env=None):
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		return stage_tomb_escort_cos(vsro_root, variant, env)


# ================
# stage_tomb_escort_cos
# ================
def stage_tomb_escort_cos(vsro_root, variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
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
		refs = select_kinds(later_tables.characters(read))
		staged = later_world_import.stage_kinds("escort kinds", read, refs, variant, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda code: code in refs)
	summary = {
		"enabled": True, "format": "opensro-tomb-escort-cos-v1", "source": "vsro",
		"characters": staged["characters"], "skills": staged["skills"],
		"animationBases": staged["animationBases"], "effectBases": staged["effectBases"],
		"characterInfo": staged["characterInfo"], "nameSymbols": staged["nameSymbols"],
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
	print(json.dumps(add_tomb_escort_cos(args.vsro_root, args.native_root, args.output, env), indent=2))
