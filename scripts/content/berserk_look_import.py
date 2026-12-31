"""
===========================================================================

berserk_look_import.py - the suits and auras of the Magic POP Berserk looks

Port-only, not native to v1.150 (SRO_MAGIC_POP_V1696, SRO_BERSERK_LOOKS).
The lose set's three look scrolls (ITEM_ETC_WHAN_LOOK_CHANGE_*) turn a
Berserk character into a panda, a penguin or a white tiger. Each scroll's
model cell names four whole-body resources (Chinese and European, man and
woman), and its parameters name a skilleffect set, the look's aura.

The bodies stand on v1.150's own character skeletons and name the later
bodies' hundreds of animations, which the character already has; walking
that closure would import them all. The suits' own files are the three
hwanlooks folders and nothing else, so those are copied whole. The build
turns them into avatar records (scripts/build/char/berserkLooks.mjs).

===========================================================================
"""
from core import sro_pk2

# The scrolls, a prefix of their codenames.
LOOK_PREFIX = "ITEM_ETC_WHAN_LOOK_CHANGE_"
# Everything the suits own, inside the later Data archive.
LOOK_FOLDERS = ("res/item/hwanlooks/", "prim/mesh/item/hwanlooks/", "prim/mtrl/item/hwanlooks/")
ARCHIVE = "Data"
# The auras: each look's first (_01) and second (_02) Berserk. The later
# table's third belongs to a mode v1.150 does not have.
LOOK_EFFECT_BASES = tuple(f"HWANLOOKS_{look}_{level}"
	for look in ("PANDA", "PENGUIN", "WHITEAUSTRALIA") for level in ("01", "02"))


# ================
# copy_look_suits
#
# Lays the suits' files into the variant when codes holds a look scroll.
# Returns the asset records the caller's marker owns.
# ================
def copy_look_suits(codes, variant, archives):
	if not any(code.startswith(LOOK_PREFIX) for code in codes):
		return []
	data, index = archives[ARCHIVE]
	names = sorted(name for name in index if name.startswith(LOOK_FOLDERS))
	if not names:
		raise ValueError("the later Data archive holds no Berserk look suits")
	records = []
	for name in names:
		raw = sro_pk2.payload(data, index[name])
		variant.write(f"{ARCHIVE}/{name}", raw)
		records.append({"archive": ARCHIVE, "path": name, "source": "later", "sha256": sro_pk2.digest(raw)})
	return records
