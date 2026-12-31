"""
===========================================================================

pet_archive_resources.py - stage the pinned archive's pet models and effects

A file already held by the build tree takes precedence.

===========================================================================
"""

from core import sro_pk2


# ================
# lay_archive_resources
#
# The archive's Data and Particles join the variant at their pk2 paths,
# so the model builder reads one tree for every source. Particles too: a
# pet's BSR names its own effect programs (the Circus Bear's stand1, the
# summer ghost's pick), and the asset build refuses a model whose
# runtime-reachable EFP closure is incomplete. A file the tree already
# holds is kept.
# ================
def lay_archive_resources(variant, archives):
	for kind in ("Data", "Particles"):
		if kind not in archives:
			continue
		blob, index = archives[kind]
		for key in sorted(index):
			lay_archive_file(variant, f"{kind}/{index[key].path}", blob, index[key])


# ================
# lay_archive_file
# ================
def lay_archive_file(variant, game_path, blob, entry):
	if not variant.exists(game_path):
		variant.write(game_path, sro_pk2.payload(blob, entry))
