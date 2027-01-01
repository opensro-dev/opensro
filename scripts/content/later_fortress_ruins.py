r"""
===========================================================================

later_fortress_ruins.py - how a later fortress's structures look when damaged

atstructeffect.txt gives each fortress structure its models by damage
(standing, damaged, destroyed), the sound of each and the fires that burn on
it. v1.150 lists Jangan's structures and the Bandits'; Hotan's are in v1.188
alone. A structure without a block keeps its whole model at 0 hit points, so
a broken gate looked shut while everybody walked through it.

A block opens with "#TARGET <codename>" and runs to the next one. v1.696
writes the codename in front of every row instead; both come out in the
shipped form.

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
from content import variant_tables

RUIN_TABLE = "atstructeffect.txt"
ENCODING = "utf-16-le"
LINE_END = "\r\n"
TARGET = "#TARGET"
MODEL = "#BSR"
EFFECT = "#EFFECT"
COMMANDS = (MODEL, "#SOUND", EFFECT)
# Where a model or effect row keeps its path.
PATH_COLUMN = 2
# The archive each kind of path is in.
ARCHIVES = {MODEL: "Data", EFFECT: "Particles"}


# ================
# blocks
#
# {codename: its rows, a list of cells each}, of either client's layout.
# ================
def blocks(text):
	found, current = {}, None
	for line in text.lstrip("\ufeff").split(LINE_END):
		cells = [cell.strip() for cell in line.split("\t")]
		if cells[0] == TARGET:
			current = cells[1]
			continue
		if len(cells) > 1 and cells[1] in COMMANDS:
			current, cells = cells[0], cells[1:]
		if current and cells[0] in COMMANDS:
			found.setdefault(current, []).append(cells)
	return found


# ================
# without
#
# The table's text less the blocks of codes, every other byte as it was.
# ================
def without(text, codes):
	kept, owned = [], False
	for line in text.split(LINE_END):
		cells = line.split("\t")
		if cells[0] == TARGET:
			owned = cells[1].strip() in codes
		if not owned or not line:
			kept.append(line)
	return LINE_END.join(kept)


# ================
# seeds
#
# The models and effects a list of rows draws, for the resource walk.
# ================
def seeds(rows):
	return {(ARCHIVES[row[0]], row[PATH_COLUMN]) for row in rows if row[0] in ARCHIVES}


# ================
# stage_ruins
#
# The source's blocks for the structures this import brings (codes) that the
# shipped table lacks. Returns the files they draw; none for a source
# without the table.
# ================
def stage_ruins(variant, read, codes):
	remove_ruins(variant, codes)
	if not read.has(RUIN_TABLE):
		return set()
	game_path = variant_tables.text_path(RUIN_TABLE)
	text = variant.read(game_path).decode(ENCODING)
	source, shipped = blocks(read.text(RUIN_TABLE)), blocks(text)
	added = {code: source[code] for code in sorted(codes) if code in source and code not in shipped}
	lines = [line for code, rows in added.items() for line in ("\t".join((TARGET, code)), *map("\t".join, rows))]
	if lines:
		variant.write(game_path, (text + LINE_END.join(lines) + LINE_END).encode(ENCODING))
	return {seed for rows in added.values() for seed in seeds(rows)}


# ================
# remove_ruins
#
# The off path: the blocks of the structures this import brought, but the
# ones v1.150 lists itself.
# ================
def remove_ruins(variant, codes):
	game_path = variant_tables.text_path(RUIN_TABLE)
	if not codes or variant.laid_file(game_path) is None:
		return
	native = blocks(variant.native.read(game_path).decode(ENCODING))
	text = variant.read(game_path).decode(ENCODING)
	variant.write(game_path, without(text, set(codes) - set(native)).encode(ENCODING))
