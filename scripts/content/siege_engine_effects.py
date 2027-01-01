"""
===========================================================================

siege_engine_effects.py - what the catapult and the ram look and sound like (v1.696, #4982)

Port-only, not native. Off unless SRO_FORTRESS_SIEGE_ENGINES is on.

v1.150 ships both engines' models and attack skills, but neither engine in
skilleffect.txt: an attack would have no swing, no flying stone and no
impact, and the engine no sounds. The later client has the rows. The one
skill-effect owner (cap110_skill_effects) stages them here, and the
presentation pass (later_presentation) then brings the files they name and
their sound rules.

===========================================================================
"""
import json
from contextlib import ExitStack

from avatars import mall_avatar_import as avatars
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from content import later_tables
from content import later_world_import
from content import siege_engine_recipes
from core import build_env
from core import pin_file
from core.atomic_write import write_atomically

MARKER = ".opensro-siege-engine-effects.json"

CHARACTERS = ("COS_T_FORTRESS_CATAPULT", "COS_T_FORTRESS_BATTERING_RAM")
SKILLS = tuple(f"CSKILL_{code}_ATTACK01" for code in CHARACTERS)


# ================
# reap
# ================
def reap(variant, marker):
	if not marker.exists():
		return
	effects.reap_later_effects(variant, cap110.read_json(marker))
	marker.unlink()


# ================
# later_effect_text
# ================
def later_effect_text(v1696_root):
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	with ExitStack() as stack:
		archives, _ = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		return effects.later_skill_effect_text(later_tables.Archive.media(*archives["Media"]))


# ================
# add_siege_engine_effects
#
# The variant layer's entry point (variant_later_layers.py). A later client
# without one of the two attacks refuses by name.
# ================
def add_siege_engine_effects(native, output, v1696_root=None):
	with later_world_import.open_variant("siege engine effects", native, output) as variant:
		marker = variant.root / MARKER
		reap(variant, marker)
		if not siege_engine_recipes.enabled():
			return {"enabled": False}
		text = later_effect_text(v1696_root)
		missing = sorted(set(SKILLS) - effects.native_bases(text))
		if missing:
			raise ValueError(f"the later client has no animation set for {', '.join(missing)}")
		stage = effects.LaterEffects(variant, text, SKILLS, lambda _code: False, CHARACTERS, {})
		summary = {"enabled": True, **effects.stage_later_effects(stage)}
		write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
		return summary
