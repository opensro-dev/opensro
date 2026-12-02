"""
===========================================================================

tomb_general_skills_import.py - the Ch'in Tomb generals' fourth skill, its swing

Port-only, not native. #2960 gave the Tomb and Snake Generals the fourth
default skill iSRO-R authors, MSKILL_TQ_*_ATTACK07 (a summon), as server
rows 10731..10738 (qinshi_tomb_skilldata.tsv). With SRO_QINSHI_TOMB on the
client's skill table carries them too (qinshiTomb.mjs), but v1.150's
skilleffect.txt has no animation set for them, so a general casting one
would play nothing (#5009). Every other tomb skill's set ships in v1.150.

The later clients author the eight sets, identically: VSRO's
skilleffect.txt and v1.696's skillaniset_1300.txt. Each swings one shot,
ANI_ATTACK3..6 by rank (states 16, 17, 183, 184, all on both generals'
v1.150 models), with no effect stages; rank 4 of the Tomb General adds
hit_4_dust_a.efp, which v1.150's Particles ships. Every other tomb skill's
presentation is in v1.150 (#5009: 238 rows audited against both clients;
the later clients revise two sets, which native keeps). This
layer stages them from the pinned VSRO client through the one skill-effect
owner (cap110_skill_effects), whenever the build names that client, like
the winter event's rows: the sets alone do nothing until a skill row names
them, and the tomb's skill rows stand only with SRO_QINSHI_TOMB on.

The sets keep the later client's Service 1. Retail ships the other tomb
sets at Service 0 for the tomb switch to admit; the owner treats a Service
0 row as absent, so a Service 0 copy would be staged again on every build
and never reaped. Without the client a previous import is reaped from its
marker and nothing is read.

===========================================================================
"""
import json
from pathlib import Path

from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import later_world_import
from core.prepare_client_resources import write_atomically
from core import build_env  # noqa: E402

MARKER = ".opensro-tomb-general-skills.json"
TEXT_ROOT = later_world_import.TEXT_ROOT

# The eight summons #2960 imported (qinshi_tomb_skilldata.tsv 10731..10738):
# skilldata names no animation set (basic "xxx"), so the client's effect
# table finds each by its level codename.
SKILLS = tuple(
	f"MSKILL_TQ_{family}GENERAL{rank}_ATTACK07" for family in ("TOMB", "SNAKE") for rank in range(1, 5)
)


# ================
# reap
#
# The off path: the marker's sets leave the tree, then the marker.
# ================
def reap(text_root, marker, prior):
	if prior.get("animationBases") or prior.get("effectBases"):
		effects.reap_later_effects(text_root, prior)
	if marker.exists():
		marker.unlink()


# ================
# add_tomb_general_skills
#
# The variant layer's entry point (variant_later_layers.py): the VSRO
# client the variant build names, the native tree and the variant's
# output tree. A client that lacks one of the eight sets refuses by name.
# ================
def add_tomb_general_skills(vsro_root, native, out):
	native, output = Path(native).resolve(), Path(out).resolve()
	if native == output or native in output.parents or output in native.parents:
		raise ValueError("tomb general skills overlay must be separate from native extraction")
	text_root = output / TEXT_ROOT
	marker = output / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	if not vsro_root:
		reap(text_root, marker, prior)
		return {"enabled": False, "reason": f"no VSRO client ({build_env.VSRO_ROOT_ENV})"}
	vsro_root = Path(vsro_root)
	tables.require_vsro_pin(vsro_root, ("Media",))
	_, handle, media = tables.open_archive(vsro_root, "Media")
	try:
		read = later_tables.Archive.media(media, tables.archive_index(media))
		later_text = effects.later_skill_effect_text(read)
	finally:
		media.close()
		handle.close()
	authored = effects.native_bases(later_text)
	missing = [skill for skill in SKILLS if skill not in authored]
	if missing:
		raise ValueError(f"the VSRO client authors no animation set for {', '.join(missing)}")
	presentation = effects.stage_later_effects(effects.LaterEffects(
		text_root, later_text, SKILLS, lambda _code: False, (), prior))
	summary = {"enabled": True, "format": "opensro-tomb-general-skills-v1", "source": "vsro", **presentation}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# main
# ================
def main():
	import argparse
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", default=build_env.setting(build_env.VSRO_ROOT_ENV) or None)
	parser.add_argument("--native-extracted", required=True)
	parser.add_argument("--output", required=True)
	args = parser.parse_args()
	print(json.dumps(add_tomb_general_skills(args.vsro_root, args.native_extracted, args.output), indent=2))


if __name__ == "__main__":
	main()
