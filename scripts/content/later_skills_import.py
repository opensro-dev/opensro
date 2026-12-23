"""
===========================================================================

later_skills_import.py - skill rows an item feature takes from the v1.696 client

PORT-ONLY, NOT NATIVE to v1.150. An item that starts or lends a later
skill (the siege quests' scrolls, the socket stones) needs its rows in the
variant's tables before the item itself. This pass stages them by codename
on later_world_import's stage_kinds, in a skill band the feature owns; that
pass writes a character shard too, which stays empty. The marker keeps the
identities between builds, and the switch off reaps what it records.

===========================================================================
"""
import json
from contextlib import ExitStack

from avatars import mall_avatar_import as avatars
from cap110 import cap110_monsters as cap110
from content import fortress_blessing_import as blessing
from content import later_tables
from content import later_world_import
from content import variant_tables
from core import build_env
from core import pin_file
from core.atomic_write import write_atomically
from vsro import import_vsro_alexandria as tables


# ================
# stage_skills
#
# Stages the rows codes(read) names, read being the later client's Media
# tables. Returns their identities and the text symbols they name, both
# empty with the switch off. A code the client lacks refuses by name.
# ================
def stage_skills(spec, summary_format, variant, v1696_root, codes):
	marker = variant.root / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	if not build_env.switch(spec.flag):
		later_world_import.reap_monsters(spec, variant, prior)
		return {"skills": {}, "symbols": []}
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	with ExitStack() as stack:
		archives, _ = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		read = later_tables.Archive.media(*archives["Media"])
		staged = later_world_import.stage_kinds(spec.label, read, {}, variant, prior,
			spec.character_shard, spec.skill_shard, lambda _code: False, extra_skills=codes(read))
	rows = tables.table_rows(variant.read(variant_tables.text_path(spec.skill_shard)))
	summary = {"format": summary_format, "source": "v1696", **staged}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return {"skills": staged["skills"], "symbols": blessing.skill_symbols(rows)}
