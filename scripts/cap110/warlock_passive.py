"""Use the later Warlock passive at every rank when importing its fourth rank."""
from cap110 import cap110_skills as skills

SHARD = "skilldata_10000.txt"
DIGEST = "warlockShardSha256"
SHARED = frozenset(f"SKILL_EU_WARLOCK_MINDP_MAINTAIN_A_{rank:02d}" for rank in (1, 2, 3))
WEAPON = 50
PROGRAM = 69
DURATION_END = PROGRAM + 4
GAIN = DURATION_END + 1
END = GAIN + 4
ROD = "10"
SET_DURATION = ["1936028790", "1146373202"]  # setv DTDR
BERSERK = "1752656242"  # hwir
REQUIRE_ROD = ["1919250793", "6", ROD]  # reqi


# ================
# shared_rows
# Only active, unambiguous rows can supply a replacement.
# ================
def shared_rows(rows):
	selected = {}
	for row in rows:
		if len(row) <= skills.CODENAME or row[skills.CODENAME] not in SHARED or row[skills.SERVICE] != "1":
			continue
		code = row[skills.CODENAME]
		if len(row) != skills.SKILL_COLUMNS or code in selected:
			raise ValueError(f"invalid or duplicate Warlock rank {code}")
		selected[code] = row
	if selected.keys() != SHARED:
		raise ValueError(f"missing Warlock ranks {sorted(SHARED - selected.keys())}")
	return selected


# ================
# upgrade_rank
# Copy only the rod condition and gain. Preserve identity, costs and DTDR.
# ================
def upgrade_rank(row, later):
	duration = row[PROGRAM:DURATION_END]
	if duration[:2] != SET_DURATION or duration != later[PROGRAM:DURATION_END] or set(row[DURATION_END:]) != {"0"}:
		raise ValueError("unexpected native Warlock duration program")
	if later[WEAPON] != ROD or later[DURATION_END] != BERSERK or int(later[GAIN]) <= 0:
		raise ValueError("missing later Warlock Berserk rate")
	if later[GAIN + 1:END] != REQUIRE_ROD or set(later[END:]) != {"0"}:
		raise ValueError("unexpected later Warlock equipment program")
	row[WEAPON] = ROD
	row[DURATION_END:END] = later[DURATION_END:END]


# ================
# upgrade
# Preserve original line endings, BOM and all unrelated records byte for byte.
# ================
def upgrade(raw, later_rows):
	lines = raw.decode("utf-16").splitlines(keepends=True)
	rows = [line.rstrip("\r\n").split("\t") for line in lines]
	native = shared_rows(rows)
	later = shared_rows(later_rows)
	for code, row in native.items():
		upgrade_rank(row, later[code])
	for index, row in enumerate(rows):
		if len(row) > skills.CODENAME and native.get(row[skills.CODENAME]) is row:
			line = lines[index]
			lines[index] = "\t".join(row) + line[len(line.rstrip("\r\n")):]
	return ("\ufeff" + "".join(lines)).encode("utf-16-le")
