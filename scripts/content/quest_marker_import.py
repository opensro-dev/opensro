"""
===========================================================================

quest_marker_import.py - the v1.696 coloured quest marker art

Port-only, later-native (v1.696). The v1.696 client draws its NPC quest
markers with coloured resources the v1.150 tree lacks: the "?" models
res/etc/quest_mark_{y,b,g,r}.bsr and the "!" models
res/etc/ex_mark_{y,b,g,r}.bsr (yellow, blue, grey, red), each naming one
npc/*.efp program over neutral grey textures (skilleffectset_5000.txt
rows 4983-4988). The browser client's Experimental "Quest marker
colours" option draws them; off, it keeps the native v1.150 scrolls.

Staged whenever the pinned v1.696 client root (SRO_V1696_ROOT) is set:
the option is a client preference, so the bundle carries the art either
way (the #4925 rule). The layer only seeds the eight models into the
shared resource closure walk, which lays each file the tree lacks with
its effect programs and textures; the marker records what it laid.
Without the root the layer removes exactly what the marker records and
reads no archive. The derived colours (purple, orange) are not files:
the asset build recolours these programs (questMarkerArt.mjs).

===========================================================================
"""
import json
from contextlib import ExitStack

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_monsters as cap110
from content import later_world_import
from content import variant_tables
from core import build_env
from core import pin_file
from core.atomic_write import write_atomically

LABEL = "quest markers"
MARKER = ".opensro-quest-markers.json"
FORMAT = "opensro-quest-markers-v1"
# The v1.696 marker models: "?" (quest_mark) and "!" (ex_mark) in the
# four authored colours, yellow, blue, grey and red.
MARKER_MODELS = tuple(f"res/etc/{glyph}_{colour}.bsr" for glyph in ("quest_mark", "ex_mark") for colour in "ybgr")


# ================
# add_quest_markers
#
# The variant layer's entry point (variant_later_layers.py).
# ================
def add_quest_markers(native, out, env=None):
	with later_world_import.open_variant(LABEL, native, out) as variant:
		return stage_quest_markers(variant, env)


# ================
# stage_quest_markers
#
# Without the client root the recorded files and the marker go. With
# it the closure walk lays the models' files, a file the previous build
# laid and this one no longer names goes, and the marker records the
# walk.
# ================
def stage_quest_markers(variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	root = build_env.setting(build_env.V1696_ROOT_ENV, env)
	if not root:
		variant_tables.remove_later_assets(variant, prior.get("assets", []))
		marker.unlink(missing_ok=True)
		return {"enabled": False, "reason": f"{build_env.V1696_ROOT_ENV} is not set"}
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	with ExitStack() as stack:
		archives, hashes = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		assets = shared.copy_resource_closure({("Data", model) for model in MARKER_MODELS}, variant, archives,
			posture=shared.WALK_EVERYTHING)
	variant_tables.remove_dropped_assets(variant, prior.get("assets", []), assets)
	summary = {"enabled": True, "format": FORMAT, "source": "v1696", "archiveHashes": hashes, "assets": assets}
	write_atomically(marker, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	return summary
